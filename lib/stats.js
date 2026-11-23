// Shared statistics for the public website (landing page and population page).
const db = require('../db');

function orgCategories(raw) {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.map((x) => String(x || '').trim()).filter(Boolean) : [];
  } catch (e) {
    return String(raw).split(/[\n,]+/).map((x) => x.trim()).filter(Boolean);
  }
}

// Every organization added in Resident fields (even with no members yet), plus any organization a
// resident was given some other way (Excel import, older records). Names are matched without regard
// to capitals or a role in brackets, so "4ps", "4Ps" and "4Ps (Member)" count as one.
async function organizationStats(settings, sitioId = 0) {
  const counts = new Map(); // key -> { name, count }
  const keyOf = (n) => String(n || '').replace(/\s*\([^)]*\)\s*$/, '').replace(/\s+/g, ' ').trim().toLowerCase();
  for (const name of orgCategories(settings.org_categories)) counts.set(keyOf(name), { name, count: 0 });
  const rows = await db.q("SELECT extra FROM residents WHERE status='active' AND ($1=0 OR sitio_id=$1) AND extra IS NOT NULL AND extra <> ''", [sitioId]);
  for (const r of rows) {
    let ex = {};
    try { ex = JSON.parse(r.extra || '{}') || {}; } catch (e) { ex = {}; }
    const seen = new Set();
    for (let o of Array.isArray(ex._orgs) ? ex._orgs : []) {
      if (String(o).trim().toLowerCase() === 'other' && ex._org_other) o = ex._org_other;
      const k = keyOf(o);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      if (!counts.has(k)) counts.set(k, { name: String(o).replace(/\s*\([^)]*\)\s*$/, '').trim(), count: 0 });
      counts.get(k).count++;
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

module.exports = { organizationStats, orgCategories };
