// Recycle bin for document templates and uploaded forms: "Delete" moves an item here for 30 days.
// It can be restored as it was (same name, layout, category, fee), or deleted for good.
const db = require('../db');
const files = require('./files');

const KINDS = {
  template: { table: 'templates', label: 'Template' },
  layout: { table: 'form_layouts', label: 'Uploaded form' },
};
const KEEP_DAYS = 30;

// Moves one template / uploaded form into the bin. Returns { ok, name } or { ok:false, error }.
async function trash(kind, id, userId) {
  const k = KINDS[kind];
  if (!k) return { ok: false, error: 'Unknown item.' };
  const row = await db.one(`SELECT * FROM ${k.table} WHERE id=$1`, [id]);
  if (!row) return { ok: false, error: 'Not found (maybe already deleted).' };
  if (kind === 'template') {
    const pending = (await db.one("SELECT count(*)::int n FROM requests WHERE template_id=$1 AND status='pending'", [id])).n;
    if (pending) return { ok: false, error: `"${row.name}" has ${pending} pending online request(s). Process those first.` };
    // Issued documents keep their own copy of the name and text; only the link to the template is cleared.
    await db.q('UPDATE documents SET template_id=NULL WHERE template_id=$1', [id]);
    await db.q('UPDATE requests SET template_id=NULL WHERE template_id=$1', [id]);
    await db.q('UPDATE permits SET template_id=NULL WHERE template_id=$1', [id]);
  }
  await db.ins('recycle_bin', { kind, item_id: id, name: row.name, data: JSON.stringify(row), deleted_by: userId || null });
  await db.q(`DELETE FROM ${k.table} WHERE id=$1`, [id]);
  return { ok: true, name: row.name };
}

async function list() {
  await purgeOld();
  return (await db.q('SELECT b.id, b.kind, b.item_id, b.name, b.deleted_at, us.username FROM recycle_bin b LEFT JOIN users us ON us.id=b.deleted_by ORDER BY b.id DESC'))
    .map((r) => ({ ...r, label: (KINDS[r.kind] || {}).label || r.kind, daysLeft: Math.max(0, KEEP_DAYS - Math.floor((Date.now() - new Date(r.deleted_at)) / 86400000)) }));
}

const count = async () => (await db.one('SELECT count(*)::int n FROM recycle_bin')).n;

// Puts the item back. Uses its old number when free, so links like /templates/12 work again.
async function restore(binId) {
  const b = await db.one('SELECT * FROM recycle_bin WHERE id=$1', [binId]);
  if (!b || !KINDS[b.kind]) return { ok: false, error: 'Not found in the Recycle bin.' };
  const table = KINDS[b.kind].table;
  const data = JSON.parse(b.data || '{}');
  const taken = await db.one(`SELECT id FROM ${table} WHERE id=$1`, [data.id]);
  if (taken) delete data.id;
  await db.ins(table, data);
  await db.q('DELETE FROM recycle_bin WHERE id=$1', [binId]);
  return { ok: true, name: b.name };
}

// Deletes for good (uploaded forms: their page images too).
async function purge(binId) {
  const b = await db.one('SELECT * FROM recycle_bin WHERE id=$1', [binId]);
  if (!b) return;
  if (b.kind === 'layout') {
    try {
      const pages = JSON.parse(JSON.parse(b.data || '{}').pages || '[]');
      await files.remove(pages.map((p) => p.file).filter(Boolean));
    } catch (e) { /* nothing to remove */ }
  }
  await db.q('DELETE FROM recycle_bin WHERE id=$1', [binId]);
}

async function purgeOld() {
  const old = await db.q(`SELECT id FROM recycle_bin WHERE deleted_at < now() - interval '${KEEP_DAYS} days'`);
  for (const r of old) await purge(r.id);
}

module.exports = { trash, list, count, restore, purge, purgeOld, KEEP_DAYS };
