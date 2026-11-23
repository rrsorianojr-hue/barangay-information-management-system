// Saved signatures: officials (printed above their names on documents, KP forms and the Barangay ID) and
// residents (the bearer's signature on their ID). Images are transparent PNGs made by the signature tool.
const db = require('../db');
const u = require('./util');

const keyOf = (name) => String(name || '').replace(/[^a-z0-9ñ]+/gi, ' ').trim().toLowerCase();

// "data:image/png;base64,..." from the signature tool -> file id (private).
async function saveDataUrl(dataUrl, name = 'signature.png') {
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || '').trim());
  if (!m) throw new u.UserError('The signature was not received. Please sign or upload it again.');
  const buffer = Buffer.from(m[1], 'base64');
  if (buffer.length < 200) throw new u.UserError('The signature is empty. Please sign again.');
  if (buffer.length > 1.5 * 1024 * 1024) throw new u.UserError('The signature picture is too large.');
  return require('./files').save({ buffer, originalname: name, size: buffer.length }, { kind: 'image', isPublic: false });
}

const list = () => db.q('SELECT * FROM signatures ORDER BY lower(name)');

// Signature image URL by signer name (officials), e.g. { 'juan dela cruz': '/signature/5' }.
async function byName() {
  const rows = await db.q('SELECT id, name FROM signatures WHERE file_id IS NOT NULL');
  return Object.fromEntries(rows.map((r) => [keyOf(r.name), `/signature/${r.id}`]));
}
// Adds .sig (image URL) to each signatory whose name has a saved signature.
async function attach(signatories) {
  const map = await byName();
  return (signatories || []).map((s) => ({ ...s, sig: map[keyOf(s.name)] || null }));
}

module.exports = { keyOf, saveDataUrl, list, byName, attach };
