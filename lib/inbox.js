// Inbox: replies from residents by text message (SMS) and email, shown to admins with a reply box.
//  - Texts: the SMS Gateway phone app sends each received text to /hooks/sms/<private token> right away.
//  - Emails: the barangay Gmail relay script (version 2+) lists replies; checked every few minutes.
const crypto = require('crypto');
const db = require('../db');
const u = require('./util');
const sms = require('./sms');
const mailer = require('./mailer');

const privateSetting = async (key) => ((await db.one('SELECT value FROM settings WHERE key=$1', [key])) || {}).value || '';
const saveSetting = (key, value) => db.q('INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=$2', [key, value]);

async function hookToken() {
  let t = await privateSetting('_sms_hook_token');
  if (!t) { t = crypto.randomBytes(16).toString('hex'); await saveSetting('_sms_hook_token', t); }
  return t;
}

// Everyone (not archived) who has this number / email on their record.
async function peopleWith(channel, contact) {
  if (!contact) return [];
  if (channel === 'sms') {
    const digits = String(contact).replace(/\D/g, '').slice(-10);
    if (digits.length < 10) return [];
    return db.q(`SELECT id, first_name, middle_name, last_name, suffix FROM residents WHERE status <> 'archived'
      AND right(regexp_replace(coalesce(phone,''), '[^0-9]', '', 'g'), 10) = $1 ORDER BY id`, [digits]);
  }
  return db.q("SELECT id, first_name, middle_name, last_name, suffix FROM residents WHERE status <> 'archived' AND lower(trim(email)) = lower(trim($1)) ORDER BY id", [contact]);
}
const sharedLabel = (people) => `Shared number: ${people.map((p) => u.fullName(p)).join(' / ')}`.slice(0, 200);

// Who wrote. One resident with this number: that person. Several (a shared family number): the person the
// barangay last texted / emailed at this number, if known; otherwise "Shared number: A / B" (no guessing).
async function matchResident(channel, contact) {
  const people = await peopleWith(channel, contact);
  if (people.length <= 1) return people[0] || null;
  const last = await db.one("SELECT resident_id FROM inbox_messages WHERE channel=$1 AND contact=$2 AND direction='out' AND resident_id = ANY($3::int[]) ORDER BY id DESC LIMIT 1",
    [channel, contact, people.map((p) => p.id)]);
  const p = last && people.find((x) => x.id === last.resident_id);
  return p || { id: null, shared: true, label: sharedLabel(people) };
}

// Saves one message (incoming or our reply). Incoming ones are new until an admin opens them.
async function save({ channel, direction = 'in', contact, contactName = null, subject = null, body, externalId = null, threadRef = null, at = null, userId = null, source = null, senderId = null }) {
  if (externalId && await db.one('SELECT id FROM inbox_messages WHERE external_id=$1', [externalId])) return null;
  const resident = direction === 'in' ? await matchResident(channel, contact) : null;
  return db.ins('inbox_messages', {
    channel, direction, contact, contact_name: contactName || (resident ? (resident.shared ? resident.label : u.fullName(resident)) : null),
    resident_id: resident && !resident.shared ? resident.id : null, subject, body: String(body || '').slice(0, 20000),
    external_id: externalId, thread_ref: threadRef, created_at: at ? new Date(at) : new Date(),
    read_at: direction === 'out' ? new Date() : null, sent_by: userId, source, sender_id: senderId || null,
  });
}

// Records messages the barangay sent (newsletter, reminders, notices, replies...) in each person's
// conversation, so the Inbox shows the full exchange. One lookup of residents for the whole batch.
async function recordOutgoing(channel, contacts, { body, subject = null, source = null, userId = null, senderId = null, residentId = null } = {}) {
  const list = [...new Set((contacts || []).filter(Boolean))];
  if (!list.length) return;
  // Everyone with each number / address (a number can be shared, e.g. by a family).
  const byContact = new Map();
  const add = (k, r) => { if (!k) return; if (!byContact.has(k)) byContact.set(k, []); byContact.get(k).push(r); };
  if (channel === 'sms') {
    for (const r of await db.q("SELECT id, first_name, middle_name, last_name, suffix, phone FROM residents WHERE phone IS NOT NULL AND phone <> '' AND status <> 'archived' ORDER BY id")) add(sms.normalize(r.phone), r);
  } else {
    for (const r of await db.q("SELECT id, first_name, middle_name, last_name, suffix, lower(trim(email)) AS em FROM residents WHERE email LIKE '%_@_%' AND status <> 'archived' ORDER BY id")) add(r.em, r);
  }
  const meant = residentId && list.length === 1 ? await db.one('SELECT id, first_name, middle_name, last_name, suffix FROM residents WHERE id=$1', [residentId]) : null;
  for (const c of list) {
    const key = channel === 'sms' ? c : String(c).trim().toLowerCase();
    const people = byContact.get(key) || [];
    // The person it was sent to when known; one owner of the number; otherwise "Shared number: ...".
    const r = meant || (people.length === 1 ? people[0] : null);
    await db.ins('inbox_messages', {
      channel, direction: 'out', contact: key, contact_name: r ? u.fullName(r) : (people.length > 1 ? sharedLabel(people) : null), resident_id: r ? r.id : null,
      subject, body: String(body || '').slice(0, 20000), source, read_at: new Date(), sent_by: userId, sender_id: senderId || null,
    });
  }
}

const unreadCount = async () => ((await db.one("SELECT count(*)::int n FROM inbox_messages WHERE direction='in' AND read_at IS NULL")) || {}).n || 0;

// One row per person (channel + contact), newest first.
async function conversations(channel = null, repliesOnly = false, account = null) {
  // Like a phone's messaging app: one row per person, the latest conversation on top.
  return db.q(`SELECT channel, contact, max(created_at) AS last_at, max(id) AS last_id,
      bool_or(direction='in') AS has_reply,
      (array_agg(direction ORDER BY id DESC))[1] AS last_dir,
      (array_agg(source ORDER BY id DESC))[1] AS last_source,
      count(*) FILTER (WHERE direction='in' AND read_at IS NULL)::int AS unread,
      (array_agg(body ORDER BY id DESC))[1] AS last_body,
      (array_agg(contact_name ORDER BY id DESC) FILTER (WHERE contact_name IS NOT NULL))[1] AS name,
      (array_agg(resident_id ORDER BY id DESC) FILTER (WHERE resident_id IS NOT NULL))[1] AS resident_id,
      (array_agg(subject ORDER BY id DESC) FILTER (WHERE subject IS NOT NULL))[1] AS subject,
      (array_agg(coalesce(sender_id, 0) ORDER BY id DESC))[1] AS account
    FROM inbox_messages WHERE ($1::text IS NULL OR channel=$1) GROUP BY channel, contact
    HAVING ($2::boolean = false OR bool_or(direction='in'))
      AND ($3::int IS NULL OR bool_or(coalesce(sender_id, 0) = $3::int))
    ORDER BY max(id) DESC LIMIT 500`, [channel, !!repliesOnly, account === null || account === undefined ? null : Number(account)]);
}

// For the live badge and Inbox refresh: unread count per channel and the newest message id.
async function status() {
  const row = await db.one(`SELECT
      count(*) FILTER (WHERE direction='in' AND read_at IS NULL AND channel='sms')::int AS sms,
      count(*) FILTER (WHERE direction='in' AND read_at IS NULL AND channel='email')::int AS email,
      coalesce(max(id), 0)::int AS latest
    FROM inbox_messages`);
  return { unread: (row.sms || 0) + (row.email || 0), sms: row.sms || 0, email: row.email || 0, latest: row.latest || 0 };
}

// Unread email replies per Gmail account: { 0: n (barangay Gmail), <id>: n }.
async function unreadByAccount() {
  const rows = await db.q("SELECT coalesce(sender_id, 0) AS acct, count(*)::int n FROM inbox_messages WHERE channel='email' AND direction='in' AND read_at IS NULL GROUP BY 1");
  return Object.fromEntries(rows.map((r) => [r.acct, r.n]));
}

async function thread(channel, contact) {
    // Texts: the order they were sent and received here (a phone clock can be wrong). Emails: Gmail's own times.
  return db.q(`SELECT m.*, us.username FROM inbox_messages m LEFT JOIN users us ON us.id=m.sent_by WHERE channel=$1 AND contact=$2 ORDER BY ${channel === 'email' ? 'created_at, id' : 'id'}`, [channel, contact]);
}
const markRead = (channel, contact) => db.q("UPDATE inbox_messages SET read_at=now() WHERE channel=$1 AND contact=$2 AND read_at IS NULL", [channel, contact]);
const markAllRead = (channel = null) => db.q("UPDATE inbox_messages SET read_at=now() WHERE direction='in' AND read_at IS NULL AND ($1::text IS NULL OR channel=$1)", [channel]);
async function markUnread(channel, contact) {
  const lastIn = await db.one("SELECT id FROM inbox_messages WHERE channel=$1 AND contact=$2 AND direction='in' ORDER BY id DESC LIMIT 1", [channel, contact]);
  if (lastIn) await db.q("UPDATE inbox_messages SET read_at=NULL WHERE id=$1", [lastIn.id]);
}

// Incoming text from the phone app (webhook). Returns true when stored.
async function receiveSms(body) {
  if (!body || body.event !== 'sms:received' || !body.payload) return false;
  const p = body.payload;
  const contact = sms.normalize(p.sender) || String(p.sender || '').slice(0, 40);
  if (!contact || !p.message) return false;
  await save({ channel: 'sms', contact, body: p.message, externalId: 'sms:' + (body.id || p.messageId || crypto.createHash('sha1').update(contact + p.message + p.receivedAt).digest('hex')) });
  return true;
}

// Tell the phone app to send received texts here (needs the public https address of the website).
async function registerSmsWebhook(baseUrl) {
  const cfg = await sms.config();
  if (!cfg) return { ok: false, error: 'Text messages are not connected.' };
  if (!/^https:\/\//.test(baseUrl)) return { ok: false, error: 'Receiving texts works on the live website (https), not on a test computer.' };
  const url = `${baseUrl.replace(/\/+$/, '')}/hooks/sms/${await hookToken()}`;
  const auth = 'Basic ' + Buffer.from(`${cfg.user}:${cfg.pass}`).toString('base64');
  const call = async (method, path, b) => {
    const r = await fetch(cfg.url + path, { method, headers: { Authorization: auth, 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined, signal: AbortSignal.timeout(20000) });
    const t = await r.text();
    if (!r.ok) throw new Error(`${r.status} ${t.slice(0, 120)}`);
    try { return t ? JSON.parse(t) : {}; } catch (e) { return {}; }
  };
  try {
    const list = await call('GET', '/3rdparty/v1/webhooks');
    const mine = (Array.isArray(list) ? list : []).filter((w) => w.event === 'sms:received' && String(w.url || '').includes('/hooks/sms/'));
    if (!mine.some((w) => w.url === url)) {
      for (const w of mine) if (w.id) await call('DELETE', '/3rdparty/v1/webhooks/' + encodeURIComponent(w.id)).catch(() => {});
      await call('POST', '/3rdparty/v1/webhooks', { url, event: 'sms:received' });
    }
    await saveSetting('sms_replies_on', '1');
    return { ok: true };
  } catch (err) {
    return { ok: false, error: sms.explain(err) };
  }
}

// Email replies through the Gmail relay (script version 2 or newer can read the inbox).
async function relayVersion(cfg) {
  try { return Number((await mailer.relay(cfg, { action: 'quota' })).version) || 1; } catch (e) { return 0; }
}
let polling = false;
// Reads new replies from the main barangay Gmail and every sitio Gmail.
async function pollEmail() {
  if (polling) return { ok: false };
  polling = true;
  try {
    const main = await mailer.config();
    const accounts = [];
    if (main && main.provider === 'gmail') accounts.push({ cfg: main, id: 0, since: Number(await privateSetting('_email_inbox_since')) || 0 });
    for (const s of await require('./senders').list()) {
      const cfg = await require('./senders').cfgOf(s);
      if (cfg) accounts.push({ cfg, id: s.id, since: Number(s.inbox_since) || 0 });
    }
    if (!accounts.length) return { ok: false, error: 'The barangay Gmail is not connected.' };
    let added = 0;
    const errors = [];
    for (const acc of accounts) {
      try {
        if ((await relayVersion(acc.cfg)) < 2) { errors.push(`Update the Gmail script of ${acc.cfg.senderEmail || 'the barangay Gmail'} to read replies (Settings > Connections > Email).`); continue; }
        const since = acc.since || (Date.now() - 7 * 86400000);
        const out = await mailer.relay(acc.cfg, { action: 'inbox', since, days: 14 });
        let newest = since;
        for (const m of out.messages || []) {
          const addr = (String(m.from || '').match(/<([^>]+)>/) || [null, m.from])[1];
          const name = String(m.from || '').replace(/<[^>]+>/, '').replace(/"/g, '').trim();
          const row = await save({ channel: 'email', contact: String(addr || '').trim().toLowerCase(), contactName: name && name !== addr ? name : null, subject: m.subject, body: m.body, externalId: 'email:' + (acc.id ? acc.id + ':' : '') + m.id, threadRef: m.threadId, at: m.date, senderId: acc.id || null });
          if (row) added++;
          newest = Math.max(newest, new Date(m.date).getTime() || 0);
        }
        if (acc.id) await db.q('UPDATE email_senders SET inbox_since=$1 WHERE id=$2', [String(newest), acc.id]);
        else await saveSetting('_email_inbox_since', String(newest));
      } catch (err) {
        errors.push(mailer.explain(err));
      }
    }
    return errors.length && !added ? { ok: false, error: errors[0] } : { ok: true, added };
  } finally {
    polling = false;
  }
}
async function reply({ channel, contact, text, userId }) {
  const body = String(text || '').trim();
  if (!body) throw new u.UserError('Write the reply first.');
  if (channel === 'sms') {
    const r = await sms.queue({ text: body, recipients: [contact], kind: 'inbox reply', userId });
    if (r.error && !r.sent) throw new u.UserError(r.error);
    return; // recorded in the conversation when handed to the phone
  }
  // Answer from the Gmail account the person wrote to (a sitio Gmail or the main one).
  const last = await db.one("SELECT thread_ref, subject, sender_id FROM inbox_messages WHERE channel='email' AND contact=$1 AND direction='in' ORDER BY created_at DESC LIMIT 1", [contact]);
  const lastOut = last ? null : await db.one("SELECT sender_id FROM inbox_messages WHERE channel='email' AND contact=$1 ORDER BY id DESC LIMIT 1", [contact]);
  const cfg = await require('./senders').cfgById((last || lastOut || {}).sender_id || 0);
  if (!cfg) throw new u.UserError('Email is not connected (Settings > Connections).');
  const settings = await u.getSettings();
  const html = `<div style="font-family:Arial,sans-serif;white-space:pre-line;">${u.esc(body)}</div><p>Barangay ${u.esc(settings.barangay || '')}</p>`;
  if (cfg.provider === 'gmail' && last && last.thread_ref && (await relayVersion(cfg)) >= 2) {
    await mailer.relay(cfg, { action: 'reply', threadId: last.thread_ref, text: body, html, name: cfg.senderName });
  } else {
    const subject = last && last.subject ? (/^re:/i.test(last.subject) ? last.subject : 'Re: ' + last.subject) : `Message from Barangay ${settings.barangay || ''}`;
    await mailer.send(cfg, { to: [contact], subject, text: body, html, noRecord: true });
  }
  await save({ channel, direction: 'out', contact, subject: last ? last.subject : null, body, userId, source: 'inbox reply', senderId: cfg.senderId || null });
}

// Email replies are checked every 30 seconds (texts arrive instantly through the phone app).
function start() {
  setInterval(() => { pollEmail().catch(() => {}); }, 30 * 1000);
}

module.exports = { peopleWith, hookToken, save, recordOutgoing, status, unreadCount, conversations, unreadByAccount, thread, markRead, markAllRead, markUnread, receiveSms, registerSmsWebhook, pollEmail, reply, start, matchResident };
