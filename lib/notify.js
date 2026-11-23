// Sends one notice to a person by every way the barangay has: text (barangay phone), email (the Gmail of
// their sitio) and the resident portal (when they have an account). Returns a short summary, e.g. "text, email".
const db = require('../db');
const u = require('./util');

const emailOk = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(e || '').trim());

async function emailOne({ email, sitioId, subject, text, source, residentId = null }) {
  if (!emailOk(email)) return false;
  const cfg = await require('./senders').cfgForSitio(sitioId);
  if (!cfg) return false;
  const mailer = require('./mailer');
  const settings = await u.getSettings();
  const html = `<div style="font-family:Arial,sans-serif;line-height:1.6;max-width:640px;"><div style="white-space:pre-line;">${u.esc(text)}</div>
    <p style="margin-top:20px;">Barangay ${u.esc(settings.barangay || '')}${settings.municipality ? ', ' + u.esc(settings.municipality) : ''}</p></div>`;
  try {
    await mailer.send(cfg, { to: [String(email).trim()], subject: subject || `Message from Barangay ${settings.barangay || ''}`, text, html, source: source || 'notice', senderId: cfg.senderId || null, residentId });
    return true;
  } catch (e) {
    console.error('Notice email: ' + e.message);
    return false;
  }
}

// person: { residentId?, phone?, email? } (phone/email from the resident record when not given)
async function person(p, { text, subject, kind = 'notice', ref = null, sms = true, email = true, portal = true }) {
  const out = [];
  let r = null;
  if (p.residentId) r = await db.one('SELECT id, phone, email, sitio_id FROM residents WHERE id=$1', [p.residentId]);
  const phone = p.phone || (r && r.phone) || '';
  const mail = p.email || (r && r.email) || '';
  const smsLib = require('./sms');
  if (sms && smsLib.normalize(phone) && await smsLib.config()) {
    try {
      const q = await smsLib.queue({ text, recipients: [phone], kind, ref, residentId: r ? r.id : null });
      if (!q.error || q.sent) out.push('text');
    } catch (e) { console.error('Notice text: ' + e.message); }
  }
  if (email && await emailOne({ email: mail, sitioId: r && r.sitio_id, subject, text, source: kind, residentId: r ? r.id : null })) out.push('email');
  if (portal && r) {
    const users = await db.q("SELECT id FROM users WHERE resident_id=$1 AND role='resident' AND active", [r.id]);
    for (const us of users) await db.ins('notifications', { user_id: us.id, message: text });
    if (users.length) out.push('portal');
  }
  return out;
}

module.exports = { person, emailOne, emailOk };
