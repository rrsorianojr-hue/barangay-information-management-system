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
// Custom resident fields that are really organizations (by their name), e.g. "Organization",
// "Membership", "Samahan", "Senior Citizens Association (yes/no)".
const ORG_FIELD = /organi[sz]|association|assoc\.|samahan|kapisanan|club|cooperative|\bcoop\b|council|federation|member(ship)?|affiliat|union/i;

async function organizationStats(settings, sitioId = 0) {
  const counts = new Map(); // key -> { name, count }
  const keyOf = (n) => String(n || '').replace(/\s*\([^)]*\)\s*$/, '').replace(/\s+/g, ' ').trim().toLowerCase();
  for (const name of orgCategories(settings.org_categories)) counts.set(keyOf(name), { name, count: 0 });
  const orgFields = (await db.q("SELECT id, label, type, options FROM resident_fields WHERE active=true AND type IN ('select','yesno')"))
    .filter((f) => ORG_FIELD.test(f.label));
  for (const f of orgFields) {
    // A choice list lists organizations as its options; a yes/no field is one organization (its name).
    const names = f.type === 'yesno' ? [f.label] : String(f.options || '').split('\n').map((x) => x.trim()).filter((x) => x && !/^(none|wala|n\/a|no)$/i.test(x));
    for (const n of names) if (!counts.has(keyOf(n))) counts.set(keyOf(n), { name: n, count: 0 });
  }
  const rows = await db.q("SELECT extra FROM residents WHERE status='active' AND ($1=0 OR sitio_id=$1) AND extra IS NOT NULL AND extra <> ''", [sitioId]);
  for (const r of rows) {
    let ex = {};
    try { ex = JSON.parse(r.extra || '{}') || {}; } catch (e) { ex = {}; }
    const seen = new Set();
    const fromFields = [];
    for (const f of orgFields) {
      const v = ex[f.id];
      if (f.type === 'yesno' && v === 'Yes') fromFields.push(f.label);
      else if (f.type === 'select' && v && !/^(none|wala|n\/a|no)$/i.test(String(v))) fromFields.push(String(v));
    }
    for (let o of [...(Array.isArray(ex._orgs) ? ex._orgs : []), ...fromFields]) {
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

// The organization-type resident fields, and the organizations one resident belongs to.
async function orgFieldList() {
  return (await db.q("SELECT id, label, type, options FROM resident_fields WHERE active=true AND type IN ('select','yesno')")).filter((f) => ORG_FIELD.test(f.label));
}
function orgsOfResident(extraRaw, orgFields) {
  let ex = {};
  try { ex = typeof extraRaw === 'object' && extraRaw ? extraRaw : JSON.parse(extraRaw || '{}') || {}; } catch (e) { ex = {}; }
  const out = [];
  for (const f of orgFields) {
    const v = ex[f.id];
    if (f.type === 'yesno' && v === 'Yes') out.push(f.label);
    else if (f.type === 'select' && v && !/^(none|wala|n\/a|no)$/i.test(String(v))) out.push(String(v));
  }
  for (let o of (Array.isArray(ex._orgs) ? ex._orgs : [])) {
    if (String(o).trim().toLowerCase() === 'other' && ex._org_other) o = ex._org_other;
    out.push(String(o));
  }
  return out;
}

module.exports = { organizationStats, orgCategories, orgFieldList, orgsOfResident };
