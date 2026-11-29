// Who may send text messages and emails, and to whom. Checked on the server for every send.
//  - Admins: anyone.
//  - Staff need the "Text & email messages" permission (edit). Staff limited to certain sitios can only
//    reach residents of those sitios (typed numbers/addresses of other people are refused).
//  - The Newsletter, Inbox and connections stay admin-only.
const db = require('../db');
const u = require('./util');

const canSend = (user) => !!user && (user.role === 'admin' || u.canEditModule(user, 'messages'));

// The sitios a user may message (null = all).
const sitioScope = (user) => u.getUserSitioIds(user);

// Only the sitios the user handles (when limited); empty choice = all of their sitios.
function scopeSitios(user, chosen) {
  const mine = sitioScope(user);
  const picked = [].concat(chosen || []).map(Number).filter(Boolean);
  if (mine === null) return picked;
  if (!picked.length) return mine.length ? mine : [0];
  const ok = picked.filter((id) => mine.includes(id));
  return ok.length ? ok : [0];
}

// Keeps only the numbers this user may text. Limited staff: numbers of residents in their sitios.
async function allowedNumbers(user, numbers) {
  const sms = require('./sms');
  const list = [...new Set((numbers || []).map(sms.normalize).filter(Boolean))];
  const mine = sitioScope(user);
  if (mine === null) return { allowed: list, refused: [] };
  const rows = await db.q("SELECT phone FROM residents WHERE status <> 'archived' AND phone IS NOT NULL AND sitio_id = ANY($1::int[])", [mine.length ? mine : [0]]);
  const inScope = new Set(rows.map((r) => sms.normalize(r.phone)).filter(Boolean));
  return { allowed: list.filter((n) => inScope.has(n)), refused: list.filter((n) => !inScope.has(n)) };
}

// Same for email addresses.
async function allowedEmails(user, emails) {
  const list = [...new Set((emails || []).map((e) => String(e || '').trim().toLowerCase()).filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)))];
  const mine = sitioScope(user);
  if (mine === null) return { allowed: list, refused: [] };
  const rows = await db.q("SELECT lower(trim(email)) AS e FROM residents WHERE status <> 'archived' AND email IS NOT NULL AND sitio_id = ANY($1::int[])", [mine.length ? mine : [0]]);
  const inScope = new Set(rows.map((r) => r.e));
  return { allowed: list.filter((e) => inScope.has(e)), refused: list.filter((e) => !inScope.has(e)) };
}

// Emails a plain message to many people (blind copies), through the barangay Gmail / email connection.
// Only addresses this user may reach are used. Returns { sent, total, refused, error }.
async function emailMany(user, { subject, body, emails, lang, deferDelivery = false }) {
  const ok = await allowedEmails(user, emails);
  if (!ok.allowed.length) return { sent: 0, total: 0, refused: ok.refused.length, error: null };
  if (!(await require('./mailer').config().catch(() => null))) return { sent: 0, total: ok.allowed.length, refused: ok.refused.length, error: 'Email is not connected yet (Settings > Connections).' };
  const settings = await u.getSettings();
  const greet = require('./greet');
  const useLang = greet.langOf(lang || greet.defaultLang(settings));
  const queue = require('./email-queue');
  body = greet.emailGroup(body, useLang, settings);
  const html = `<div style="font-family:Arial,sans-serif;line-height:1.6;max-width:640px;white-space:pre-line;">${u.esc(body)}</div>`;
  const options = { subject: subject || `Message from Barangay ${settings.barangay || ''}`.trim(), html, text: body, recipients: ok.allowed };
  if (deferDelivery) {
    await queue.add(options);
    return { queued: ok.allowed.length, sent: 0, total: ok.allowed.length, refused: ok.refused.length };
  }
  const r = await queue.sendNow(options);
  return { sent: r.sent, total: r.total, refused: ok.refused.length, error: r.error || null };
}
const emailSummary = (r) => (r.queued ? `Email queued for ${r.queued} address(es).` : r.total ? `Email sent to ${r.sent} of ${r.total} address(es).${r.error ? ' ' + r.error : ''}` : 'Email: no email addresses to send to.')
  + (r.refused ? ` ${r.refused} address(es) skipped: not residents of your assigned sitio(s).` : '');

const DENIED = 'You are not allowed to send text messages or emails. Ask an administrator to give you the "Text & email messages" permission.';

module.exports = { canSend, scopeSitios, allowedNumbers, allowedEmails, sitioScope, emailMany, emailSummary, DENIED };