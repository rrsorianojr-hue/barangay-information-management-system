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

// Who wrote: the resident with this number / email, if any.
async function matchResident(channel, contact) {
  if (!contact) return null;
  if (channel === 'sms') {
    const rows = await db.q("SELECT id, first_name, middle_name, last_name, suffix, phone FROM residents WHERE phone IS NOT NULL AND phone <> '' AND status <> 'archived'");
    return rows.find((r) => sms.normalize(r.phone) === contact) || null;
  }
  return db.one("SELECT id, first_name, middle_name, last_name, suffix FROM residents WHERE lower(trim(email)) = lower($1) LIMIT 1", [contact]);
}

// Saves one message (incoming or our reply). Incoming ones are new until an admin opens them.
async function save({ channel, direction = 'in', contact, contactName = null, subject = null, body, externalId = null, threadRef = null, at = null, userId = null, source = null }) {
  if (externalId && await db.one('SELECT id FROM inbox_messages WHERE external_id=$1', [externalId])) return null;
  const resident = direction === 'in' ? await matchResident(channel, contact) : null;
  return db.ins('inbox_messages', {
    channel, direction, contact, contact_name: contactName || (resident ? u.fullName(resident) : null),
    resident_id: resident ? resident.id : null, subject, body: String(body || '').slice(0, 20000),
    external_id: externalId, thread_ref: threadRef, created_at: at ? new Date(at) : new Date(),
    read_at: direction === 'out' ? new Date() : null, sent_by: userId, source,
  });
}

// Records messages the barangay sent (newsletter, reminders, notices, replies...) in each person's
// conversation, so the Inbox shows the full exchange. One lookup of residents for the whole batch.
async function recordOutgoing(channel, contacts, { body, subject = null, source = null, userId = null } = {}) {
  const list = [...new Set((contacts || []).filter(Boolean))];
  if (!list.length) return;
  const byContact = new Map();
  if (channel === 'sms') {
    for (const r of await db.q("SELECT id, first_name, middle_name, last_name, suffix, phone FROM residents WHERE phone IS NOT NULL AND phone <> '' AND status <> 'archived'")) {
      const n = sms.normalize(r.phone);
      if (n && !byContact.has(n)) byContact.set(n, r);
    }
  } else {
    for (const r of await db.q("SELECT id, first_name, middle_name, last_name, suffix, lower(trim(email)) AS em FROM residents WHERE email LIKE '%_@_%' AND status <> 'archived'")) {
      if (!byContact.has(r.em)) byContact.set(r.em, r);
    }
  }
  for (const c of list) {
    const key = channel === 'sms' ? c : String(c).trim().toLowerCase();
    const r = byContact.get(key);
    await db.ins('inbox_messages', {
      channel, direction: 'out', contact: key, contact_name: r ? u.fullName(r) : null, resident_id: r ? r.id : null,
      subject, body: String(body || '').slice(0, 20000), source, read_at: new Date(), sent_by: userId,
    });
  }
}

const unreadCount = async () => ((await db.one("SELECT count(*)::int n FROM inbox_messages WHERE direction='in' AND read_at IS NULL")) || {}).n || 0;

// One row per person (channel + contact), newest first.
async function conversations(channel = null, repliesOnly = false) {
  return db.q(`SELECT channel, contact, max(created_at) AS last_at,
      bool_or(direction='in') AS has_reply,
      (array_agg(direction ORDER BY created_at DESC))[1] AS last_dir,
      (array_agg(source ORDER BY created_at DESC))[1] AS last_source,
      count(*) FILTER (WHERE direction='in' AND read_at IS NULL)::int AS unread,
      (array_agg(body ORDER BY created_at DESC))[1] AS last_body,
      (array_agg(contact_name ORDER BY created_at DESC) FILTER (WHERE contact_name IS NOT NULL))[1] AS name,
      (array_agg(resident_id ORDER BY created_at DESC) FILTER (WHERE resident_id IS NOT NULL))[1] AS resident_id,
      (array_agg(subject ORDER BY created_at DESC) FILTER (WHERE subject IS NOT NULL))[1] AS subject
    FROM inbox_messages WHERE ($1::text IS NULL OR channel=$1) GROUP BY channel, contact
    HAVING ($2::boolean = false OR bool_or(direction='in'))
    ORDER BY max(created_at) DESC LIMIT 500`, [channel, !!repliesOnly]);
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

// Every message (sent and received) in the order it happened: oldest first, latest at the bottom.
async function timeline(channel, repliesOnly = false, limit = 300) {
  const rows = await db.q(`SELECT m.id, m.channel, m.direction, m.contact, m.subject, m.body, m.source, m.created_at, m.read_at, us.username,
      coalesce(m.contact_name, (SELECT x.contact_name FROM inbox_messages x WHERE x.channel=m.channel AND x.contact=m.contact AND x.contact_name IS NOT NULL ORDER BY x.id DESC LIMIT 1)) AS name
    FROM inbox_messages m LEFT JOIN users us ON us.id = m.sent_by
    WHERE m.channel = $1
      AND (NOT $2 OR EXISTS (SELECT 1 FROM inbox_messages y WHERE y.channel=m.channel AND y.contact=m.contact AND y.direction='in'))
    ORDER BY m.created_at DESC, m.id DESC LIMIT $3`, [channel, !!repliesOnly, limit]);
  return rows.reverse();
}

async function thread(channel, contact) {
  return db.q('SELECT m.*, us.username FROM inbox_messages m LEFT JOIN users us ON us.id=m.sent_by WHERE channel=$1 AND contact=$2 ORDER BY created_at, id', [channel, contact]);
}
const markRead = (channel, contact) => db.q("UPDATE inbox_messages SET read_at=now() WHERE channel=$1 AND contact=$2 AND read_at IS NULL", [channel, contact]);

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
async function pollEmail() {
  if (polling) return { ok: false };
  polling = true;
  try {
    const cfg = await mailer.config();
    if (!cfg || cfg.provider !== 'gmail') return { ok: false, error: 'The barangay Gmail is not connected.' };
    if ((await relayVersion(cfg)) < 2) return { ok: false, error: 'Update the Gmail script to read replies (Settings > Connections > Email).' };
    const since = Number(await privateSetting('_email_inbox_since')) || (Date.now() - 7 * 86400000);
    const out = await mailer.relay(cfg, { action: 'inbox', since, days: 14 });
    let added = 0;
    let newest = since;
    for (const m of out.messages || []) {
      const addr = (String(m.from || '').match(/<([^>]+)>/) || [null, m.from])[1];
      const name = String(m.from || '').replace(/<[^>]+>/, '').replace(/"/g, '').trim();
      const row = await save({ channel: 'email', contact: String(addr || '').trim().toLowerCase(), contactName: name && name !== addr ? name : null, subject: m.subject, body: m.body, externalId: 'email:' + m.id, threadRef: m.threadId, at: m.date });
      if (row) added++;
      newest = Math.max(newest, new Date(m.date).getTime() || 0);
    }
    await saveSetting('_email_inbox_since', String(newest));
    return { ok: true, added };
  } catch (err) {
    return { ok: false, error: mailer.explain(err) };
  } finally {
    polling = false;
  }
}

// Reply from the Inbox (text or email), saved in the conversation.
async function reply({ channel, contact, text, userId }) {
  const body = String(text || '').trim();
  if (!body) throw new u.UserError('Write the reply first.');
  if (channel === 'sms') {
    const r = await sms.queue({ text: body, recipients: [contact], kind: 'inbox reply', userId });
    if (r.error && !r.sent) throw new u.UserError(r.error);
    return; // recorded in the conversation when handed to the phone
  }
  const cfg = await mailer.config();
  if (!cfg) throw new u.UserError('Email is not connected (Settings > Connections).');
  const last = await db.one("SELECT thread_ref, subject FROM inbox_messages WHERE channel='email' AND contact=$1 AND direction='in' ORDER BY created_at DESC LIMIT 1", [contact]);
  const settings = await u.getSettings();
  const html = `<div style="font-family:Arial,sans-serif;white-space:pre-line;">${u.esc(body)}</div><p>Barangay ${u.esc(settings.barangay || '')}</p>`;
  if (cfg.provider === 'gmail' && last && last.thread_ref && (await relayVersion(cfg)) >= 2) {
    await mailer.relay(cfg, { action: 'reply', threadId: last.thread_ref, text: body, html, name: cfg.senderName });
  } else {
    const subject = last && last.subject ? (/^re:/i.test(last.subject) ? last.subject : 'Re: ' + last.subject) : `Message from Barangay ${settings.barangay || ''}`;
    await mailer.send(cfg, { to: [contact], subject, text: body, html, noRecord: true });
  }
  await save({ channel, direction: 'out', contact, subject: last ? last.subject : null, body, userId, source: 'inbox reply' });
}

// Email replies are checked every 30 seconds (texts arrive instantly through the phone app).
function start() {
  setInterval(() => { pollEmail().catch(() => {}); }, 30 * 1000);
}

module.exports = { hookToken, save, recordOutgoing, status, unreadCount, conversations, timeline, thread, markRead, receiveSms, registerSmsWebhook, pollEmail, reply, start, matchResident };
