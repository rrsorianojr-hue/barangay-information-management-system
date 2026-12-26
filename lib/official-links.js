// The link stays outside the JSON used by the public website.
const db = require('../db');
const u = require('./util');
const normalize = value => String(value || '').normalize('NFC').trim()
  .replace(/^hon(?:orable)?\.?\s+/i,'').replace(/\s+/g,' ').toLowerCase();
function match(name, rows) {
  const key = normalize(name);
  const hits = key ? rows.filter(r => normalize(u.fullName(r)) === key) : [];
  return hits.length === 1 ? hits[0].id : null;
}
async function candidates() {
  return db.q("SELECT r.id,r.first_name,r.middle_name,r.last_name,r.suffix,r.barangay_id_no,h.household_no,s.name AS sitio FROM residents r LEFT JOIN households h ON h.id=r.household_id LEFT JOIN sitios s ON s.id=r.sitio_id WHERE r.status='active' ORDER BY r.last_name,r.first_name,r.id");
}
async function initialize() {
  await db.transaction(async () => {
    if (await db.one("SELECT 1 FROM settings WHERE key='_official_links_v1'")) return;
    await db.q('ALTER TABLE content ADD COLUMN IF NOT EXISTS official_resident_id INTEGER REFERENCES residents(id) ON DELETE SET NULL');
    await db.q('CREATE INDEX IF NOT EXISTS official_resident_idx ON content(official_resident_id)');
    const officials = await db.q("SELECT id,data->>'name' AS name FROM content WHERE type='official' AND official_resident_id IS NULL");
    const rows = officials.length ? await candidates() : [];
    for (const o of officials) {
      const id = match(o.name,rows);
      if (id) await db.q('UPDATE content SET official_resident_id=$1 WHERE id=$2 AND official_resident_id IS NULL',[id,o.id]);
    }
    await db.q("INSERT INTO settings(key,value) VALUES ('_official_links_v1','1') ON CONFLICT DO NOTHING");
  });
}
async function form(req,id) {
  if (req.params.type !== 'official' || req.user.role !== 'admin') return {};
  const current = id && await db.one("SELECT official_resident_id FROM content WHERE id=$1 AND type='official'",[id]);
  return {officialChoices:await candidates(),selectedResident:req.body?.official_link ?? current?.official_resident_id ?? (id ? 'none' : 'auto')};
}
async function choose(name, selection) {
  if (selection === 'none') return null;
  if (!selection || selection === 'auto') return match(name,await candidates());
  if (!/^[1-9]\d{0,8}$/.test(String(selection))) return false;
  const r = await db.one("SELECT id FROM residents WHERE id=$1 AND status='active'",[Number(selection)]);
  return r ? r.id : false;
}
module.exports = {initialize,form,choose,match};
