// Text messages (SMS) through the barangay's Android phone and SIM: setup (admin) and sending (staff).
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
  return {
    connected: !!cfg,
    userSet: !!(await privateSetting('_sms_user')),
    usedToday: await sms.usedToday(),
    simChoice: settings.sms_sim || '',
    prefix: cfg ? cfg.prefix : (settings.sms_prefix || `Brgy ${settings.barangay || ''}:`),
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
  const user = String(req.body.sms_user || '').trim();
  const pass = String(req.body.sms_pass || '').trim();
  if (user) await saveSetting('_sms_user', user);
  if (pass) await saveSetting('_sms_pass', pass);
  await saveSetting('sms_prefix', String(req.body.sms_prefix || '').trim().slice(0, 30));
  await saveSetting('sms_notify_requests', req.body.sms_notify_requests ? '1' : '0');
  await saveSetting('sms_sim', ['1', '2'].includes(String(req.body.sms_sim)) ? String(req.body.sms_sim) : '');
  const url = String(req.body.sms_url || '').trim();
  // Own server: https, or http only on this computer (local testing / a server on the same machine).
  await saveSetting('sms_url', /^(https:\/\/[\w.-]+|http:\/\/(localhost|127\.0\.0\.1))(:\d+)?(\/.*)?$/.test(url) ? url : '');
  if (u.clearSettingsCache) u.clearSettingsCache();
  await u.audit(req, 'updated', 'settings', null, 'Text message (SMS) connection');
  // Check the connection right away, and have the phone forward received texts to the Inbox.
  const cfg = await sms.config();
  if (cfg) {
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
    u.flash(req, 'success', 'Saved.');
  }
  res.redirect('/settings/connections#sms');
});

router.post('/sms/test', u.requireAdmin, async (req, res) => {
  try {
    const r = await sms.queue({ text: String(req.body.text || 'Test text from the barangay system.'), recipients: [req.body.to], kind: 'test', userId: req.user.id });
    u.flash(req, r.error ? 'warning' : 'success', r.error ? sms.summary(r) : `Test text handed to the phone for ${req.body.to}. It should arrive in a few seconds (if the phone is on and has signal).`);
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
  try {
    const typed = sms.numbersIn(req.body.numbers);
    let residents = [];
    if (req.body.audience === 'residents') residents = await residentNumbers([].concat(req.body.sitio_ids || []).map(Number).filter(Boolean));
    const r = await sms.queue({ text: req.body.message, recipients: [...typed, ...residents], kind: String(req.body.kind || 'manual').slice(0, 30), ref: req.body.ref || null, userId: req.user.id });
    await u.audit(req, 'sent text message', String(req.body.kind || 'sms'), null, `${r.total} number(s)`);
    u.flash(req, r.error ? 'warning' : 'success', sms.summary(r));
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
  if (!u.canEditModule(req.user, 'residents')) return res.redirect('/residents');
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
  if (!u.canEditModule(req.user, 'residents')) return res.redirect(back);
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
  const html = `<div style="font-family:Arial,sans-serif;line-height:1.6;max-width:640px;"><div style="white-space:pre-line;">${u.esc(message)}</div>
    <p style="margin-top:20px;">Barangay ${u.esc(settings.barangay || '')}${settings.municipality ? ', ' + u.esc(settings.municipality) : ''}</p></div>`;
  // Same waiting list as the newsletter: each resident gets a hidden (BCC) copy; over the Gmail allowance waits for tomorrow.
  const queue = require('../lib/email-queue');
  const item = await queue.add({ subject, html, text: `${message}\n\nBarangay ${settings.barangay || ''}`, recipients: [...new Set(people.map((p) => p.email.trim().toLowerCase()))] });
  const out = (await queue.run()).find((x) => x.id === item.id) || { sent: 0, total: people.length, waiting: people.length };
  await u.audit(req, 'emailed', 'residents', null, `"${subject}" to ${people.length} resident(s)`);
  u.flash(req, out.error ? 'warning' : 'success', `Email sent to ${out.sent} of ${out.total} resident(s).${out.waiting && !out.error ? ` ${out.waiting} more will be sent automatically when the daily email allowance resets.` : ''}${out.error ? ' Not sent yet: ' + out.error : ''}`);
  res.redirect(back);
});

/* ---------- Inbox: replies by text and email, read and answered by admins ---------- */
router.get('/inbox', u.requireAdmin, async (req, res) => {
  const inbox = require('../lib/inbox');
  const conv = await inbox.conversations();
  const channel = ['sms', 'email'].includes(req.query.channel) ? req.query.channel : '';
  const contact = String(req.query.contact || '');
  let messages = [];
  let current = null;
  if (channel && contact) {
    messages = await inbox.thread(channel, contact);
    current = conv.find((c) => c.channel === channel && c.contact === contact) || { channel, contact };
    await inbox.markRead(channel, contact);
    res.locals.inboxUnread = await inbox.unreadCount();
  }
  const settings = res.locals.settings || {};
  res.render('inbox', {
    title: 'Inbox',
    conv, messages, current,
    smsReady: !!(await sms.config(settings)),
    smsRepliesOn: settings.sms_replies_on === '1',
    mailProvider: ((await require('../lib/mailer').config(settings)) || {}).provider || '',
  });
});

router.post('/inbox/reply', u.requireAdmin, async (req, res) => {
  const channel = req.body.channel === 'email' ? 'email' : 'sms';
  const contact = String(req.body.contact || '');
  const back = `/inbox?channel=${channel}&contact=${encodeURIComponent(contact)}`;
  try {
    await require('../lib/inbox').reply({ channel, contact, text: req.body.text, userId: req.user.id });
    await u.audit(req, 'replied', 'inbox', null, `${channel} to ${contact}`);
    u.flash(req, 'success', channel === 'sms' ? 'Reply handed to the barangay phone.' : 'Email reply sent.');
  } catch (err) {
    u.flash(req, 'danger', `Reply not sent: ${err.message}`);
  }
  res.redirect(back);
});

// "Check now": fetch email replies, and (on the live site) make sure the phone forwards received texts.
router.post('/inbox/check', u.requireAdmin, async (req, res) => {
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

module.exports = { router, residentNumbers, setupData };
