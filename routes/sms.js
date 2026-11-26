// Text messages (SMS) through the barangay's Android phone and SIM or cloud SMS providers: setup (admin) and sending (staff).
const express = require('express');
const router = express.Router();
const db = require('../db');
const u = require('../lib/util');
const sms = require('../lib/sms');

const saveSetting = (key, value) => db.q('INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=$2', [key, value]);
const privateSetting = async (key) => ((await db.one('SELECT value FROM settings WHERE key=$1', [key])) || {}).value || '';
const safeBack = (b, d) => (typeof b === 'string' && /^\/(?!\/)/.test(b) ? b : d);

// Setup lives in Settings > Connections.
router.get('/sms', u.requireAdmin, (req, res) => res.redirect('/settings/connections#sms'));

// Data for the text-message part of Settings > Connections.
async function setupData(settings) {
  const cfg = await sms.config(settings);
  const provider = sms.PROVIDERS[settings.sms_provider] ? settings.sms_provider : 'smsgate';
  return {
    connected: !!cfg,
    provider,
    providers: sms.PROVIDERS,
    userSet: !!(await privateSetting('_sms_user')),
    passSet: !!(await privateSetting('_sms_pass')),
    usedToday: await sms.usedToday(),
    simChoice: settings.sms_sim || '',
    prefix: cfg ? cfg.prefix : (settings.sms_prefix !== undefined && settings.sms_prefix !== null ? settings.sms_prefix : `Brgy ${settings.barangay || ''}:`),
    withPhone: (await db.one("SELECT count(*)::int n FROM residents WHERE status='active' AND regexp_replace(phone, '[^0-9]', '', 'g') ~ '9[0-9]{9}$'")).n,
    smsQueue: await db.q('SELECT q.*, us.username FROM sms_queue q LEFT JOIN users us ON us.id=q.created_by ORDER BY q.id DESC LIMIT 15'),
  };
}

router.post('/sms/settings', u.requireAdmin, async (req, res) => {
  if (req.body.disconnect) {
    await db.q("DELETE FROM settings WHERE key IN ('_sms_user','_sms_pass')");
    u.flash(req, 'success', 'Text messages disconnected.');
    return res.redirect('/settings/connections#sms');
  }
  const provider = sms.PROVIDERS[req.body.sms_provider] ? req.body.sms_provider : 'smsgate';
  await saveSetting('sms_provider', provider);

  const user = String(req.body.sms_user || '').trim();
  const pass = String(req.body.sms_pass || '').trim();
  if (user) await saveSetting('_sms_user', user);
  if (pass) await saveSetting('_sms_pass', pass);

  await saveSetting('sms_prefix', String(req.body.sms_prefix || '').trim().slice(0, 30));
  await saveSetting('sms_device_id', String(req.body.sms_device_id || '').trim().slice(0, 80));
  await saveSetting('sms_notify_requests', req.body.sms_notify_requests ? '1' : '0');
  await saveSetting('sms_sim', ['1', '2'].includes(String(req.body.sms_sim)) ? String(req.body.sms_sim) : '');

  const url = String(req.body.sms_url || '').trim();
  // Own server / custom endpoint: https, or http only on this computer (local testing / a server on the same machine).
  await saveSetting('sms_url', /^(https:\/\/[\w.-]+|http:\/\/(localhost|127\.0\.0\.1))(:\d+)?(\/.*)?$/.test(url) ? url : '');

  if (u.clearSettingsCache) u.clearSettingsCache();
  await u.audit(req, 'updated', 'settings', null, `Text message (SMS) connection (${sms.PROVIDERS[provider].label})`);

  const cfg = await sms.config();
  if (cfg) {
    if (cfg.provider === 'smsgate') {
      await require('../lib/inbox').registerSmsWebhook(`${req.protocol}://${req.get('host')}`).catch(() => {});
      try {
        const list = await sms.devices(cfg);
        u.flash(req, list.length ? 'success' : 'warning', list.length
          ? `Connected. Phone: ${list.map((d) => d.name).join(', ')}. Send a test text below.`
          : 'Saved, but no phone is connected to this account yet. Open the SMS Gateway app and turn on "Cloud server".');
      } catch (err) {
        u.flash(req, 'warning', `Saved, but the connection did not work: ${sms.explain(err)}`);
      }
    } else {
      u.flash(req, 'success', `Saved ${sms.PROVIDERS[cfg.provider].label}. Send a test text below to verify delivery.`);
    }
  } else {
    u.flash(req, 'warning', 'Saved, but credentials are incomplete for the selected SMS provider.');
  }
  res.redirect('/settings/connections#sms');
});

router.post('/sms/test', u.requireAdmin, async (req, res) => {
  try {
    const r = await sms.queue({ text: String(req.body.text || 'Test text from the barangay system.'), recipients: [req.body.to], kind: 'test', userId: req.user.id });
    u.flash(req, r.error ? 'warning' : 'success', r.error ? sms.summary(r) : `Test text sent/handed to gateway for ${req.body.to}.`);
  } catch (err) {
    u.flash(req, 'danger', err.message);
  }
  res.redirect('/settings/connections#sms');
});

// Status of one text message from the phone app (shown on Settings > Connections).
router.get('/sms/:id/status', u.requireAdmin, async (req, res) => {
  try {
    res.json({ ok: true, ...(await sms.statusOf(u.toInt(req.params.id))) });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.post('/sms/run', u.requireAdmin, async (req, res) => {
  const out = await sms.run();
  const left = out.reduce((n, r) => n + r.waiting, 0);
  u.flash(req, out.some((r) => r.error) ? 'warning' : 'success', out.length
    ? `Tried the waiting texts again. ${left ? left + ' text(s) still waiting.' : 'Nothing is waiting.'} ${out.map((r) => r.error).filter(Boolean)[0] || ''}`
    : 'Nothing is waiting to be sent.');
  res.redirect('/settings/connections#sms');
});

router.post('/sms/:id/cancel', u.requireAdmin, async (req, res) => {
  await db.q('UPDATE sms_queue SET done_at=now(), last_error=$1 WHERE id=$2 AND done_at IS NULL', ['Cancelled', u.toInt(req.params.id)]);
  u.flash(req, 'success', 'The remaining texts of that message were cancelled.');
  res.redirect('/settings/connections#sms');
});

// Residents' mobile numbers, for everyone or chosen sitios.
async function residentNumbers(sitioIds) {
  const rows = await db.q(
    `SELECT phone FROM residents WHERE status='active' AND phone IS NOT NULL AND phone <> ''
       AND (cardinality($1::int[]) = 0 OR sitio_id = ANY($1::int[]))`, [sitioIds]);
  return rows.map((r) => r.phone);
}

// Sending from any page (event reminders, KP notices...): typed numbers and/or residents of chosen sitios.
router.post('/sms/send', async (req, res) => {
  const back = safeBack(req.body.back, '/dashboard');
  const messaging = require('../lib/messaging');
  if (!messaging.canSend(req.user)) { u.flash(req, 'danger', messaging.DENIED); return res.redirect(back); }
  try {
    const byEmail = !!req.body.send_email;
    const bySms = req.body.send_sms !== undefined ? !!req.body.send_sms : !byEmail;
    if (!bySms && !byEmail) throw new u.UserError('Tick "Text" or "Email" (or both).');
    if (!String(req.body.message || '').trim()) throw new u.UserError('Please write the message.');
    const sitioIds = req.body.audience === 'residents' ? messaging.scopeSitios(req.user, req.body.sitio_ids) : null;
    const audience = require('../lib/audience');
    const filters = audience.parse(req.body);
    const matched = sitioIds ? await audience.find(sitioIds, filters) : [];
    const out = [];
    if (sitioIds && !audience.isEmpty(filters)) out.push(`Filters: ${audience.describe(filters)} (${matched.length} resident(s)).`);
    let bad = false;
    const settings = await u.getSettings();
    const greet = require('../lib/greet');
    const lang = greet.langOf(req.body.greet_lang || greet.defaultLang(settings));
    if (bySms) {
      const residents = matched.map((r) => r.phone).filter(Boolean);
      const typed = await messaging.allowedNumbers(req.user, [...sms.numbersIn(req.body.numbers), ...residents]);
      if (!typed.allowed.length && typed.refused.length) throw new u.UserError('You can only text residents of your assigned sitio(s).');
      if (typed.allowed.length) {
        const allowed = new Set(typed.allowed);
        const one = /^resident:(\d+)$/.exec(String(req.body.ref || ''));
        let rows;
        if (one && typed.allowed.length === 1) rows = (await db.q('SELECT id, first_name, last_name, phone FROM residents WHERE id=$1', [Number(one[1])])).map((x) => ({ ...x, phone: typed.allowed[0] }));
        else {
          const known = matched.filter((r) => allowed.has(sms.normalize(r.phone)));
          const knownNums = new Set(known.map((r) => sms.normalize(r.phone)));
          rows = [...known, ...(await greet.rowsForNumbers(typed.allowed.filter((n) => !knownNums.has(n))))];
        }
        const r = await greet.sendPersonal({ rows, text: req.body.message, lang, kind: String(req.body.kind || 'manual').slice(0, 30), ref: req.body.ref || null, userId: req.user.id });
        await u.audit(req, 'sent text message', String(req.body.kind || 'sms'), null, `${r.total} number(s)`);
        out.push(greet.summary(r) + (typed.refused.length ? ` ${typed.refused.length} number(s) skipped: not residents of your assigned sitio(s).` : ''));
        bad = bad || !!r.error;
      } else out.push('Text: no mobile numbers to send to.');
    }
    if (byEmail) {
      const typedEmails = String(`${req.body.emails || ''},${req.body.numbers || ''}`).split(/[,;\s]+/).filter((x) => x.includes('@'));
      const residentEmails = matched.map((r) => r.email).filter(Boolean);
      const r = await messaging.emailMany(req.user, { subject: u.clean(req.body.subject), body: String(req.body.message).trim().slice(0, 5000), emails: [...typedEmails, ...residentEmails], lang });
      if (r.total) await u.audit(req, 'sent email', String(req.body.kind || 'email'), null, `${r.total} address(es)`);
      out.push(messaging.emailSummary(r));
      bad = bad || !!r.error || !r.total;
    }
    u.flash(req, bad ? 'warning' : 'success', out.join(' '));
  } catch (err) {
    u.flash(req, 'danger', err.message);
  }
  res.redirect(back);
});

/* ---------- Text or email a chosen group of residents (bulk action on the Residents list) ---------- */
async function chosenResidents(req, idsRaw) {
  const ids = [...new Set([].concat(idsRaw || []).join(',').split(',').map((x) => u.toInt(x)).filter(Boolean))].slice(0, 1000);
  if (!ids.length) return [];
  const rows = await db.q('SELECT id, first_name, middle_name, last_name, suffix, phone, email, sitio_id FROM residents WHERE id = ANY($1::int[]) ORDER BY last_name, first_name', [ids]);
  return rows.filter((r) => u.canEditSitio(req.user, r.sitio_id)).map((r) => ({
    id: r.id, name: u.fullName(r), phone: r.phone || '', number: sms.normalize(r.phone), email: r.email || '',
    emailOk: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(r.email || '').trim()),
  }));
}

router.get('/contact/compose', async (req, res) => {
  if (!require('../lib/messaging').canSend(req.user)) { u.flash(req, 'danger', require('../lib/messaging').DENIED); return res.redirect('/residents'); }
  const people = await chosenResidents(req, req.query.ids);
  if (!people.length) {
    u.flash(req, 'warning', 'Tick at least one resident first.');
    return res.redirect('/residents');
  }
  const settings = res.locals.settings || {};
  res.render('contact-compose', {
    title: 'Contact selected residents',
    mode: req.query.mode === 'email' ? 'email' : 'sms',
    people,
    back: safeBack(req.query.back, '/residents'),
    smsReady: !!(await sms.config(settings)),
    mailReady: !!(await require('../lib/mailer').config(settings)),
  });
});

router.post('/contact/email', async (req, res) => {
  const back = safeBack(req.body.back, '/residents');
  if (!require('../lib/messaging').canSend(req.user)) { u.flash(req, 'danger', require('../lib/messaging').DENIED); return res.redirect(back); }
  const people = (await chosenResidents(req, req.body.ids)).filter((p) => p.emailOk);
  const subject = u.clean(req.body.subject);
  const message = String(req.body.message || '').trim();
  if (!people.length || !subject || !message) {
    u.flash(req, 'danger', 'Choose residents with an email address, and write the subject and message.');
    return res.redirect(back);
  }
  const mailer = require('../lib/mailer');
  const settings = await u.getSettings();
  if (!(await mailer.config(settings))) {
    u.flash(req, 'danger', 'Email is not connected yet (Settings > Connections).');
    return res.redirect(back);
  }
  const greet = require('../lib/greet');
  const useLang = greet.langOf(req.body.greet_lang || greet.defaultLang(settings));
  const formal = greet.emailGroup(message, useLang, settings);
  const html = `<div style="font-family:Arial,sans-serif;line-height:1.6;max-width:640px;"><div style="white-space:pre-line;">${u.esc(formal)}</div>
    ${settings.municipality ? `<p style="margin-top:8px;color:#555;font-size:13px">${u.esc(settings.municipality)}${settings.province ? ', ' + u.esc(settings.province) : ''}</p>` : ''}</div>`;
  const queue = require('../lib/email-queue');
  const out = await queue.sendNow({ subject, html, text: formal, recipients: [...new Set(people.map((p) => p.email.trim().toLowerCase()))] });
  await u.audit(req, 'emailed', 'residents', null, `"${subject}" to ${people.length} resident(s)`);
  u.flash(req, out.error ? 'warning' : 'success', `Email sent to ${out.sent} of ${out.total} resident(s).${out.waiting && !out.error ? ` ${out.waiting} more will be sent automatically when the daily email allowance resets.` : ''}${out.error ? ' Not sent yet: ' + out.error : ''}`);
  res.redirect(back);
});

/* ---------- Inbox: replies by text and email, read and answered by admins ---------- */
router.get('/inbox', u.requireModule('inbox', 'view'), async (req, res) => {
  const inbox = require('../lib/inbox');
  const channel = ['sms', 'email'].includes(req.query.channel) ? req.query.channel : '';
  const contact = String(req.query.contact || '');
  const tab = ['sms', 'email'].includes(req.query.tab) ? req.query.tab : (channel || 'sms');
  const repliesOnly = req.query.replies === '1';
  const accounts = tab === 'email' ? (await require('../lib/senders').list()).map((x) => ({ id: x.id, label: x.label, email: x.email })) : [];
  const acct = tab === 'email' && accounts.length && /^\d+$/.test(String(req.query.acct || '')) ? Number(req.query.acct) : null;
  const conv = await inbox.conversations(tab, repliesOnly, acct);
  let messages = [];
  let current = null;
  const picked = !!(channel && contact);
  if (picked) {
    messages = await inbox.thread(channel, contact);
    current = conv.find((c) => c.channel === channel && c.contact === contact) || { channel, contact };
    current.sharedBy = await inbox.peopleWith(channel, contact);
    await inbox.markRead(channel, contact);
    res.locals.inboxUnread = await inbox.unreadCount();
  } else if (conv.length && req.query.stay_unread !== '1') {
    current = conv[0];
    messages = await inbox.thread(current.channel, current.contact);
    current.sharedBy = await inbox.peopleWith(current.channel, current.contact);
    if (current.unread) {
      await inbox.markRead(current.channel, current.contact);
      current.unread = 0;
      const rowInList = conv.find((c) => c.channel === current.channel && c.contact === current.contact);
      if (rowInList) rowInList.unread = 0;
      res.locals.inboxUnread = await inbox.unreadCount();
    }
  } else if (conv.length) {
    current = conv[0];
    messages = await inbox.thread(current.channel, current.contact);
    current.sharedBy = await inbox.peopleWith(current.channel, current.contact);
  }
  const settings = res.locals.settings || {};
  res.render('inbox', {
    title: 'Inbox',
    conv, messages, current, tab, repliesOnly, picked, accounts, acct,
    accountUnread: accounts.length ? await inbox.unreadByAccount() : {},
    mainEmail: settings.gmail_relay_email || '',
    counts: await inbox.status(),
    smsReady: !!(await sms.config(settings)),
    smsRepliesOn: settings.sms_replies_on === '1',
    mailProvider: ((await require('../lib/mailer').config(settings)) || {}).provider || '',
  });
});

router.post('/inbox/message/:id/delete', u.requireModule('inbox', 'edit'), async (req, res) => {
  const m = await db.one('SELECT channel, contact FROM inbox_messages WHERE id=$1', [u.toInt(req.params.id)]);
  if (m) {
    await db.q('DELETE FROM inbox_messages WHERE id=$1', [u.toInt(req.params.id)]);
    await u.audit(req, 'deleted', 'inbox message', u.toInt(req.params.id), `${m.channel} ${m.contact}`);
  }
  const left = m ? await db.one('SELECT id FROM inbox_messages WHERE channel=$1 AND contact=$2 LIMIT 1', [m.channel, m.contact]) : null;
  u.flash(req, 'success', 'Message deleted.');
  res.redirect(m && left ? `/inbox?tab=${m.channel}&channel=${m.channel}&contact=${encodeURIComponent(m.contact)}` : `/inbox?tab=${m ? m.channel : 'sms'}`);
});


router.post('/inbox/conversation/read', u.requireModule('inbox', 'edit'), async (req, res) => {
  const channel = req.body.channel === 'email' ? 'email' : 'sms';
  const contact = String(req.body.contact || '');
  await require('../lib/inbox').markRead(channel, contact);
  u.flash(req, 'success', 'Marked as read.');
  res.redirect(`/inbox?tab=${channel}&channel=${channel}&contact=${encodeURIComponent(contact)}`);
});

router.post('/inbox/conversation/unread', u.requireModule('inbox', 'edit'), async (req, res) => {
  const channel = req.body.channel === 'email' ? 'email' : 'sms';
  const contact = String(req.body.contact || '');
  await require('../lib/inbox').markUnread(channel, contact);
  u.flash(req, 'info', 'Marked as unread.');
  res.redirect(`/inbox?tab=${channel}&stay_unread=1`);
});

router.post('/inbox/mark-all-read', u.requireModule('inbox', 'edit'), async (req, res) => {
  const tab = ['sms', 'email'].includes(req.body.tab) ? req.body.tab : null;
  await require('../lib/inbox').markAllRead(tab);
  u.flash(req, 'success', 'All messages marked as read.');
  res.redirect(`/inbox${tab ? "?tab=" + tab : ""}`);
});

router.post('/inbox/conversation/delete', u.requireModule('inbox', 'edit'), async (req, res) => {
  const channel = req.body.channel === 'email' ? 'email' : 'sms';
  const contact = String(req.body.contact || '');
  const n = (await db.one('SELECT count(*)::int n FROM inbox_messages WHERE channel=$1 AND contact=$2', [channel, contact])).n;
  await db.q('DELETE FROM inbox_messages WHERE channel=$1 AND contact=$2', [channel, contact]);
  await u.audit(req, 'deleted', 'inbox conversation', null, `${channel} ${contact} (${n} message(s))`);
  u.flash(req, 'success', `Conversation deleted (${n} message(s)).`);
  res.redirect(`/inbox?tab=${channel}`);
});

router.get('/inbox/status', u.requireModule('inbox', 'view'), async (req, res) => {
  res.json({ ok: true, ...(await require('../lib/inbox').status()) });
});

router.post('/inbox/reply', u.requireModule('inbox', 'edit'), async (req, res) => {
  const channel = req.body.channel === 'email' ? 'email' : 'sms';
  const contact = String(req.body.contact || '');
  const back = `/inbox?tab=${channel}&channel=${channel}&contact=${encodeURIComponent(contact)}`;
  try {
    await require('../lib/inbox').reply({ channel, contact, text: req.body.text, userId: req.user.id });
    await u.audit(req, 'replied', 'inbox', null, `${channel} to ${contact}`);
    u.flash(req, 'success', channel === 'sms' ? 'Reply handed to the barangay phone.' : 'Email reply sent.');
  } catch (err) {
    u.flash(req, 'danger', `Reply not sent: ${err.message}`);
  }
  res.redirect(back);
});

router.post('/inbox/check', u.requireModule('inbox', 'edit'), async (req, res) => {
  const inbox = require('../lib/inbox');
  const notes = [];
  if (await sms.config(res.locals.settings)) {
    const w = await inbox.registerSmsWebhook(`${req.protocol}://${req.get('host')}`);
    notes.push(w.ok ? 'Text replies: on.' : `Text replies: ${w.error}`);
  }
  const e = await inbox.pollEmail();
  notes.push(e.ok ? `Email replies: ${e.added} new.` : `Email replies: ${e.error}`);
  u.flash(req, 'info', notes.join(' '));
  res.redirect('/inbox');
});

router.get('/audience/residents', async (req, res) => {
  const messaging = require('../lib/messaging');
  if (!messaging.canSend(req.user)) return res.status(403).json([]);
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return res.json([]);
  const scope = messaging.sitioScope(req.user);
  const rows = await db.q(`SELECT r.id, r.first_name, r.middle_name, r.last_name, r.suffix, r.phone, r.email, s.name AS sitio FROM residents r LEFT JOIN sitios s ON s.id = r.sitio_id
    WHERE r.status='active' AND (r.first_name || ' ' || r.last_name) ILIKE '%' || $1 || '%' ${scope === null ? '' : 'AND r.sitio_id = ANY($2::int[])'}
    ORDER BY r.last_name, r.first_name LIMIT 15`, scope === null ? [q] : [q, scope.length ? scope : [0]]);
  res.json(rows.map((r) => ({ id: r.id, name: u.fullName(r), sitio: r.sitio || '', phone: !!r.phone, email: !!r.email })));
});

router.post('/audience/count', express.json(), async (req, res) => {
  const messaging = require('../lib/messaging');
  if (!messaging.canSend(req.user)) return res.status(403).json({ ok: false, error: messaging.DENIED });
  const audience = require('../lib/audience');
  const rows = await audience.find(messaging.scopeSitios(req.user, (req.body || {}).sitio_ids), audience.parse(req.body || {}));
  res.json({ ok: true, people: rows.length, numbers: rows.filter((r) => sms.normalize(r.phone)).length, emails: rows.filter((r) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(r.email || '').trim())).length });
});

// ---------- Scheduled and recurring texts / emails ----------
const schedule = require('../lib/schedule');
const canManage = (user, s) => user.role === 'admin' || s.created_by === user.id;

async function scheduleForm(req) {
  const b = req.body;
  const messaging = require('../lib/messaging');
  const settings = await u.getSettings();
  const greet = require('../lib/greet');
  const channel = ['sms', 'email', 'both'].includes(b.channel) ? b.channel : 'sms';
  const frequency = schedule.FREQ[b.frequency] ? b.frequency : 'once';
  const body = String(b.body || '').trim();
  if (!body) throw new u.UserError('Please write the message.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b.start_date || '')) throw new u.UserError('Please choose the date.');
  const sendTime = /^\d{2}:\d{2}$/.test(b.send_time || '') ? b.send_time : '08:00';
  const endDate = /^\d{4}-\d{2}-\d{2}$/.test(b.end_date || '') && frequency !== 'once' ? b.end_date : null;
  if (endDate && endDate < b.start_date) throw new u.UserError('The end date is before the start date.');
  const audience = b.audience === 'typed' ? 'typed' : 'residents';
  const sitioIds = audience === 'residents' ? messaging.scopeSitios(req.user, b.sitio_ids).filter(Boolean) : [];
  if (audience === 'residents' && messaging.sitioScope(req.user) !== null && !sitioIds.length) throw new u.UserError('You can only message residents of your assigned sitio(s).');
  const contacts = audience === 'typed' ? String(b.contacts || '').trim().slice(0, 5000) : '';
  if (audience === 'typed') {
    const typed = contacts.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean);
    const nums = await messaging.allowedNumbers(req.user, typed.filter((x) => !x.includes('@')));
    const mails = await messaging.allowedEmails(req.user, typed.filter((x) => x.includes('@')));
    if (!nums.allowed.length && !mails.allowed.length) throw new u.UserError(messaging.sitioScope(req.user) === null ? 'Please type at least one mobile number or email address.' : 'You can only message residents of your assigned sitio(s).');
  }
  const row = {
    title: u.clean(b.title) || body.slice(0, 60), channel, audience,
    sitio_ids: sitioIds.join(',') || null, contacts: contacts || null,
    subject: u.clean(b.subject) || null, body: body.slice(0, 5000), frequency,
    start_date: b.start_date, send_time: sendTime, end_date: endDate,
    filters: audience === 'residents' && !require('../lib/audience').isEmpty(require('../lib/audience').parse(b)) ? JSON.stringify(require('../lib/audience').parse(b)) : null,
    greet_lang: greet.langOf(b.greet_lang || greet.defaultLang(settings)),
  };
  row.next_run_at = schedule.firstRun(row);
  row.active = true;
  return row;
}

router.get('/messages/scheduled', async (req, res) => {
  const messaging = require('../lib/messaging');
  if (!messaging.canSend(req.user)) { u.flash(req, 'danger', messaging.DENIED); return res.redirect('/dashboard'); }
  const mine = req.user.role === 'admin' ? '' : 'WHERE s.created_by = $1';
  const items = await db.q(`SELECT s.*, us.username FROM scheduled_messages s LEFT JOIN users us ON us.id = s.created_by ${mine}
    ORDER BY s.active DESC, s.next_run_at NULLS LAST, s.id DESC`, req.user.role === 'admin' ? [] : [req.user.id]);
  const scope = messaging.sitioScope(req.user);
  const sitios = (await db.q('SELECT id, name FROM sitios ORDER BY name')).filter((x) => scope === null || scope.includes(x.id));
  const edit = req.query.edit ? items.find((x) => String(x.id) === String(req.query.edit)) : null;
  const settings = await u.getSettings();
  const audience = require('../lib/audience');
  const parseF = (x) => { try { return x ? JSON.parse(x) : null; } catch (e) { return null; } };
  items.forEach((x) => { x.filterText = audience.describe(parseF(x.filters)); });
  res.render('messages-scheduled', {
    title: 'Scheduled messages', items, sitios, edit, FREQ: schedule.FREQ, limited: scope !== null,
    audienceOrgs: await audience.orgNames(), editFilters: edit ? audience.toForm(parseF(edit.filters)) : {},
    sitioNames: Object.fromEntries((await db.q('SELECT id, name FROM sitios')).map((x) => [x.id, x.name])),
    smsReady: !!(await sms.config(settings)), emailReady: !!(await require('../lib/mailer').config().catch(() => null)),
    today: schedule.phDate(new Date()),
  });
});

router.post('/messages/scheduled', async (req, res) => {
  const messaging = require('../lib/messaging');
  if (!messaging.canSend(req.user)) { u.flash(req, 'danger', messaging.DENIED); return res.redirect('/dashboard'); }
  try {
    const row = await scheduleForm(req);
    const id = Number(req.body.id) || 0;
    if (id) {
      const old = await db.one('SELECT * FROM scheduled_messages WHERE id=$1', [id]);
      if (!old || !canManage(req.user, old)) throw new u.UserError('You can only change schedules you made.');
      await db.upd('scheduled_messages', id, row);
      await u.audit(req, 'updated scheduled message', 'scheduled_messages', id, row.title);
    } else {
      row.created_by = req.user.id;
      const r = await db.ins('scheduled_messages', row);
      await u.audit(req, 'scheduled message', 'scheduled_messages', r.id, `${row.title} (${schedule.FREQ[row.frequency]})`);
    }
    u.flash(req, 'success', `Saved. First sending: ${row.next_run_at.toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' })}.`);
  } catch (e) {
    if (!(e instanceof u.UserError)) throw e;
    u.flash(req, 'danger', e.message);
  }
  res.redirect('/messages/scheduled');
});

router.post('/messages/scheduled/:id/:action', async (req, res) => {
  if (!['pause', 'resume', 'delete', 'run'].includes(req.params.action)) return res.status(404).end();
  const messaging = require('../lib/messaging');
  if (!messaging.canSend(req.user)) { u.flash(req, 'danger', messaging.DENIED); return res.redirect('/dashboard'); }
  const s = await db.one('SELECT * FROM scheduled_messages WHERE id=$1', [Number(req.params.id) || 0]);
  if (!s || !canManage(req.user, s)) { u.flash(req, 'danger', 'You can only change schedules you made.'); return res.redirect('/messages/scheduled'); }
  const action = req.params.action;
  if (action === 'delete') {
    await db.q('DELETE FROM scheduled_messages WHERE id=$1', [s.id]);
    u.flash(req, 'success', 'Schedule deleted.');
  } else if (action === 'pause') {
    await db.q('UPDATE scheduled_messages SET active=false WHERE id=$1', [s.id]);
    u.flash(req, 'success', 'Paused. Nothing will be sent until you resume it.');
  } else if (action === 'resume') {
    const next = schedule.firstRun(s);
    if (s.frequency === 'once' && s.run_count > 0) { u.flash(req, 'warning', 'This one-time message was already sent. Use "Send now" to send it again.'); return res.redirect('/messages/scheduled'); }
    if (s.end_date && schedule.phDate(next) > s.end_date) { u.flash(req, 'warning', 'The end date has passed. Edit the schedule to set a later end date.'); return res.redirect('/messages/scheduled'); }
    await db.q('UPDATE scheduled_messages SET active=true, next_run_at=$1 WHERE id=$2', [next, s.id]);
    u.flash(req, 'success', 'Resumed.');
  } else {
    await schedule.runOne({ ...s, frequency: 'once' });
    if (s.active) await db.q('UPDATE scheduled_messages SET active=true, next_run_at=$1 WHERE id=$2', [s.next_run_at, s.id]);
    const r = await db.one('SELECT last_result FROM scheduled_messages WHERE id=$1', [s.id]);
    u.flash(req, 'info', 'Sent now. ' + (r.last_result || ''));
  }
  await u.audit(req, action + ' scheduled message', 'scheduled_messages', s.id, s.title);
  res.redirect('/messages/scheduled');
});

module.exports = { router, residentNumbers, setupData };