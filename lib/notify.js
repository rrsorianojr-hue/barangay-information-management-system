// Sends one notice to a person by every way the barangay has: text (barangay phone), email (the Gmail of
// their sitio) and the resident portal (when they have an account). Returns a short summary, e.g. "text, email".
const db = require('../db');
const u = require('./util');

const emailOk = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(e || '').trim());

async function emailOne({ email, sitioId, subject, text, source, residentId = null, name = null, lang = 'en' }) {
  if (!emailOk(email)) return false;
  const cfg = await require('./senders').cfgForSitio(sitioId);
  if (!cfg) return false;
  const mailer = require('./mailer');
  const settings = await u.getSettings();
  // formal: "Dear …," + message + "Respectfully, Office of the Punong Barangay"
  text = require('./greet').email(text, name, lang, settings);
  const html = `<div style="font-family:Arial,sans-serif;line-height:1.6;max-width:640px;"><div style="white-space:pre-line;">${u.esc(text)}</div>
    <p style="margin-top:20px;color:#555;font-size:13px">Barangay ${u.esc(settings.barangay || '')}${settings.municipality ? ', ' + u.esc(settings.municipality) : ''}</p></div>`;
  try {
    await mailer.send(cfg, { to: [String(email).trim()], subject: subject || `Message from Barangay ${settings.barangay || ''}`, text, html, source: source || 'notice', senderId: cfg.senderId || null, residentId });
    return true;
  } catch (e) {
    console.error('Notice email: ' + e.message);
    return false;
  }
}

// person: { residentId?, phone?, email?, name? } (phone/email/name from the resident record when not given)
// The text and email greet the person by name ("Magandang araw, Ana Santos. …"), so a family phone shared by
// several residents shows who the message is for. lang: fil | en | ceb (the language of the message).
async function person(p, { text, subject, kind = 'notice', ref = null, sms = true, email = true, portal = true, lang = 'en', greet = true }) {
  const out = [];
  let r = null;
  if (p.residentId) r = await db.one('SELECT id, first_name, last_name, phone, email, sitio_id FROM residents WHERE id=$1', [p.residentId]);
  const name = p.name || (r ? require('./greet').shortName(r) : '');
  const smsText = greet ? require('./greet').sms(text, name, lang) : text;
  const phone = p.phone || (r && r.phone) || '';
  const mail = p.email || (r && r.email) || '';
  const smsLib = require('./sms');
  if (sms && smsLib.normalize(phone) && await smsLib.config()) {
    try {
      const q = await smsLib.queue({ text: smsText, recipients: [phone], kind, ref, residentId: r ? r.id : null });
      if (!q.error || q.sent) out.push('text');
    } catch (e) { console.error('Notice text: ' + e.message); }
  }
  if (email && await emailOne({ email: mail, sitioId: r && r.sitio_id, subject, text, source: kind, residentId: r ? r.id : null, name: greet ? name : null, lang })) out.push('email');
  if (portal && r) {
    const users = await db.q("SELECT id FROM users WHERE resident_id=$1 AND role='resident' AND active", [r.id]);
    for (const us of users) await db.ins('notifications', { user_id: us.id, message: text });
    if (users.length) out.push('portal');
  }
  return out;
}

module.exports = { person, emailOne, emailOk };
