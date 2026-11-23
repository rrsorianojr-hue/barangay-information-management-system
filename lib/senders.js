// Extra Gmail accounts, each assigned to sitios. Emails to residents of a sitio go out from that sitio's
// Gmail (its own daily allowance); everyone else uses the main barangay Gmail. Replies are read from each.
const crypto = require('crypto');
const db = require('../db');
const u = require('./util');

const list = () => db.q('SELECT * FROM email_senders ORDER BY id');
const get = (id) => db.one('SELECT * FROM email_senders WHERE id=$1', [Number(id) || 0]);
const sitiosOf = (s) => String((s && s.sitio_ids) || '').split(',').map(Number).filter(Boolean);
const newSecret = () => crypto.randomBytes(18).toString('hex');

// Connection details in the same shape as the main Gmail (mailer.config).
async function cfgOf(s, settings) {
  if (!s || !s.url || !s.secret) return null;
  settings = settings || await u.getSettings();
  return {
    provider: 'gmail', url: s.url, secret: s.secret, senderId: s.id,
    senderEmail: s.email || '',
    senderName: settings.mail_sender_name || `Barangay ${settings.barangay || 'Office'}`,
  };
}
async function cfgById(id) {
  if (!id) return require('./mailer').config();
  return (await cfgOf(await get(id))) || require('./mailer').config();
}

// The Gmail account that serves a sitio (null = the main barangay Gmail).
async function forSitio(sitioId) {
  if (!sitioId) return null;
  for (const s of await list()) if (s.url && sitiosOf(s).includes(Number(sitioId))) return s;
  return null;
}
async function cfgForSitio(sitioId) {
  return (await cfgOf(await forSitio(sitioId))) || require('./mailer').config();
}

// Splits email addresses by the Gmail that should send them: Map(senderId (0 = main) -> [emails]).
async function groupRecipients(emails) {
  const groups = new Map();
  const add = (k, e) => { if (!groups.has(k)) groups.set(k, []); groups.get(k).push(e); };
  const senders = (await list()).filter((s) => s.url && s.secret);
  if (!senders.length) { if (emails.length) groups.set(0, [...emails]); return groups; }
  const bySitio = new Map();
  for (const s of senders) for (const id of sitiosOf(s)) if (!bySitio.has(id)) bySitio.set(id, s.id);
  const rows = await db.q("SELECT lower(trim(email)) AS e, sitio_id FROM residents WHERE status <> 'archived' AND lower(trim(email)) = ANY($1::text[])",
    [emails.map((e) => String(e).trim().toLowerCase())]);
  const sitioOf = new Map();
  for (const r of rows) if (!sitioOf.has(r.e)) sitioOf.set(r.e, r.sitio_id);
  for (const e of emails) add(bySitio.get(sitioOf.get(String(e).trim().toLowerCase())) || 0, e);
  return groups;
}

module.exports = { list, get, sitiosOf, newSecret, cfgOf, cfgById, forSitio, cfgForSitio, groupRecipients };
