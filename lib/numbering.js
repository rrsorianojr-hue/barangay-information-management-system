// Organized resident ID numbers, built from the household number.
//
//   Household number:            HH-01-0001          (sitio 01, household 0001)
//   Family in a shared house:    HH-01-0001-A        (B, C... for other families)
//   Resident ID:                 HH-01-0001-A-03     (member 03 of that family)
//   Not yet in a household:      T-01-0005           (temporary, sitio 01)
//
// The family or household head is member 01. A resident keeps their number while they
// stay in the same household/family; moving them gives them a number in the new one.
const db = require('../db');

const ACTIVE = "('active','pending')";

function sitioCode(row) {
  return String(row.sitio_no || String(row.sitio_name || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 4).toUpperCase() || '00').trim();
}

function prefixOf(row) {
  const hh = row.family_hh_no || row.household_no;
  if (hh) return { prefix: hh, pad: 2 };
  return { prefix: `T-${sitioCode(row)}`, pad: 4 };
}

async function load(where, params) {
  return db.q(
    `SELECT r.id, r.barangay_id_no, r.birthdate, r.sitio_id, s.sitio_no, s.name AS sitio_name,
            h.household_no, h.head_resident_id AS hh_head, f.family_hh_no, f.head_resident_id AS fam_head
     FROM residents r
     LEFT JOIN households h ON h.id=r.household_id
     LEFT JOIN families f ON f.id=r.family_id
     LEFT JOIN sitios s ON s.id=r.sitio_id
     WHERE r.status IN ${ACTIVE} ${where}
     ORDER BY r.id`,
    params
  );
}

// Assign numbers within each prefix group. Only rows whose number changes are written.
async function assign(rows) {
  const groups = new Map();
  for (const r of rows) {
    const p = prefixOf(r);
    if (!groups.has(p.prefix)) groups.set(p.prefix, { ...p, rows: [] });
    groups.get(p.prefix).rows.push(r);
  }
  let changed = 0;
  for (const g of groups.values()) {
    // Numbers already used by anyone with this prefix (including people outside this batch).
    const taken = new Set();
    const others = await db.q(
      `SELECT id, barangay_id_no FROM residents WHERE barangay_id_no LIKE $1 AND NOT (id = ANY($2::int[]))`,
      [g.prefix + '-%', g.rows.map((r) => r.id)]
    );
    const re = new RegExp('^' + g.prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '-(\\d+)$');
    for (const o of others) { const m = re.exec(o.barangay_id_no || ''); if (m) taken.add(Number(m[1])); }

    const isHead = (r) => r.id === r.fam_head || (!r.fam_head && r.id === r.hh_head);
    g.rows.sort((a, b) => (isHead(b) - isHead(a))
      || String(a.birthdate || '9999').localeCompare(String(b.birthdate || '9999'))
      || a.id - b.id);

    const keep = new Map();
    for (const r of g.rows) {
      const m = re.exec(r.barangay_id_no || '');
      const n = m ? Number(m[1]) : 0;
      if (n && !taken.has(n)) { taken.add(n); keep.set(r.id, n); }
    }
    let next = 1;
    for (const r of g.rows) {
      let n = keep.get(r.id);
      if (!n) {
        while (taken.has(next)) next += 1;
        n = next;
        taken.add(n);
      }
      const id = `${g.prefix}-${String(n).padStart(g.pad, '0')}`;
      if (id !== r.barangay_id_no) {
        await db.q('UPDATE residents SET barangay_id_no=$1 WHERE id=$2', [id, r.id]);
        changed += 1;
      }
    }
  }
  return changed;
}

async function syncAll() {
  return assign(await load('', []));
}

async function syncResidents(ids) {
  const list = [].concat(ids || []).map(Number).filter(Boolean);
  if (!list.length) return 0;
  return assign(await load('AND r.id = ANY($1::int[])', [list]));
}

// Run a full renumber shortly after changes, at most once every few seconds.
let timer = null;
function scheduleSync() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    syncAll().catch((e) => console.error('Resident ID numbering: ' + e.message));
  }, 1500);
}

module.exports = { syncAll, syncResidents, scheduleSync, prefixOf };
