// Sends one notice to a person by every way the barangay has: text (barangay phone), email (the Gmail of
// their sitio) and the resident portal (when they have an account). Returns a short summary, e.g. "text, email".
const db = require('../db');
const u = require('./util');

const emailOk = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(e || '').trim());

async function emailOne({ email, sitioId, subject, text, source, residentId = null, name = null, lang }) {
  if (!emailOk(email)) return false;
  const cfg = await require('./senders').cfgForSitio(sitioId);
  if (!cfg) return false;
  const mailer = require('./mailer');
  const greet = require('./greet');
  const settings = await u.getSettings();
  const useLang = greet.langOf(lang || greet.defaultLang(settings));
  // formal: "Dear …," + message + "Respectfully, / Office of the Punong Barangay / Barangay …"
  text = greet.email(text, name, useLang, settings);
  const html = `<div style="font-family:Arial,sans-serif;line-height:1.6;max-width:640px;"><div style="white-space:pre-line;">${u.esc(text)}</div>
    ${settings.municipality ? `<p style="margin-top:8px;color:#555;font-size:13px">${u.esc(settings.municipality)}${settings.province ? ', ' + u.esc(settings.province) : ''}</p>` : ''}</div>`;
  try {
    await mailer.send(cfg, { to: [String(email).trim()], subject: subject || `Message from Barangay ${settings.barangay || ''}`.trim(), text, html, source: source || 'notice', senderId: cfg.senderId || null, residentId });
    return true;
  } catch (e) {
    console.error('Notice email: ' + e.message);
    return false;
  }
}

// person: { residentId?, phone?, email?, name? } (phone/email/name from the resident record when not given)
// The text and email greet the person by name, so a family phone shared by
// several residents shows who the message is for. lang: en | fil | ceb (defaults to barangay default_lang).
async function person(p, { text, subject, kind = 'notice', ref = null, sms = true, email = true, portal = true, lang, greet = true }) {
  const out = [];
  let r = null;
  if (p.residentId) r = await db.one('SELECT id, first_name, last_name, phone, email, sitio_id FROM residents WHERE id=$1', [p.residentId]);
  const settings = await u.getSettings();
  const greetLib = require('./greet');
  const useLang = greetLib.langOf(lang || greetLib.defaultLang(settings));
  const name = p.name || (r ? greetLib.shortName(r) : '');
  const smsText = greet ? greetLib.sms(text, name, useLang) : text;
  const phone = p.phone || (r && r.phone) || '';
  const mail = p.email || (r && r.email) || '';
  const smsLib = require('./sms');
  if (sms && smsLib.normalize(phone) && await smsLib.config()) {
    try {
      const q = await smsLib.queue({ text: smsText, recipients: [phone], kind, ref, residentId: r ? r.id : null });
      if (!q.error || q.sent) out.push('text');
    } catch (e) { console.error('Notice text: ' + e.message); }
  }
  if (email && await emailOne({ email: mail, sitioId: r && r.sitio_id, subject, text, source: kind, residentId: r ? r.id : null, name: greet ? name : null, lang: useLang })) out.push('email');
  if (portal && r) {
    const users = await db.q("SELECT id FROM users WHERE resident_id=$1 AND role='resident' AND active", [r.id]);
    for (const us of users) await db.ins('notifications', { user_id: us.id, message: text });
    if (users.length) out.push('portal');
  }
  return out;
}

module.exports = { person, emailOne, emailOk };