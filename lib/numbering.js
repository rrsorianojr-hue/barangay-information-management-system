// Resident ID numbers:  MAN-01-003
//   MAN  first 3 letters of the barangay name (from Settings)
//   01   the sitio number, or a 2-letter code from the sitio name when it has no number
//   003  the resident's number in that sitio, in the order they were added (4 digits after 999)
//
// Numbers are never reused. A resident who moves to another sitio gets the next number there.
const db = require('../db');
const u = require('./util');

const ACTIVE = "('active','pending')";

function barangayCode(settings) {
  const letters = String(settings.barangay || '').toUpperCase().replace(/[^A-Z]/g, '');
  return (letters.slice(0, 3) || 'BRG').padEnd(3, 'X');
}

function sitioCode(row) {
  const no = String(row.sitio_no || '').trim();
  if (no) return /^\d+$/.test(no) ? no.padStart(2, '0') : no.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
  const words = String(row.sitio_name || '').toUpperCase().replace(/^SITIO\s+/, '').replace(/[^A-Z ]/g, '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '00';
  return (words.length > 1 ? words[0][0] + words[1][0] : words[0].slice(0, 2)).padEnd(2, 'X');
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function assign(rows) {
  const settings = await u.getSettings();
  const brgy = barangayCode(settings);
  const groups = new Map();
  for (const r of rows) {
    const prefix = `${brgy}-${sitioCode(r)}`;
    if (!groups.has(prefix)) groups.set(prefix, []);
    groups.get(prefix).push(r);
  }
  let changed = 0;
  for (const [prefix, list] of groups) {
    const re = new RegExp('^' + esc(prefix) + '-(\\d+)$', 'i');
    // Highest number ever given in this sitio (including people who left), so numbers are not reused.
    const key = '_resident_id_counter:' + prefix;
    const counter = await db.one('SELECT value FROM settings WHERE key=$1', [key]);
    let max = BigInt(counter?.value || '0');
    // Include existing IDs when first allocating or after restoring older data.
    const used = await db.q('SELECT barangay_id_no FROM residents WHERE barangay_id_no ILIKE $1', [prefix + '-%']);
    for (const resident of used) {
      const match = re.exec(resident.barangay_id_no || '');
      if (match && BigInt(match[1]) > max) max = BigInt(match[1]);
    }
    list.sort((a, b) => a.id - b.id); // order added to the system
    for (const r of list) {
      if (re.test(r.barangay_id_no || '')) continue; // already numbered in this sitio
      max += 1n;
      const id = `${prefix}-${String(max).padStart(3, '0')}`;
      const updated = await db.one(`UPDATE residents SET barangay_id_no=$1
        WHERE id=$2 AND sitio_id=$3 AND barangay_id_no IS NOT DISTINCT FROM $4 AND status IN ${ACTIVE}
        RETURNING id`, [id, r.id, r.sitio_id, r.barangay_id_no]);
      if (updated) changed += 1;
    }
    await db.q('INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=excluded.value', [key, String(max)]);
  }
  return changed;
}

async function load(where, params) {
  return db.q(
    `SELECT r.id, r.barangay_id_no, r.sitio_id, s.sitio_no, s.name AS sitio_name
     FROM residents r LEFT JOIN sitios s ON s.id=r.sitio_id
     WHERE r.status IN ${ACTIVE} AND r.sitio_id IS NOT NULL ${where}
     ORDER BY r.id`,
    params
  );
}

async function sync(where, params) {
  return db.transaction(async () => {
    // This row write takes a transaction lock before loading resident state.
    await db.q("INSERT INTO settings (key, value) VALUES ('_resident_id_allocator_lock','1') ON CONFLICT (key) DO UPDATE SET value=excluded.value");
    return assign(await load(where, params));
  });
}

const syncAll = () => sync('', []);

async function syncResidents(ids) {
  const list = [].concat(ids || []).map(Number).filter(Boolean);
  if (!list.length) return 0;
  return sync('AND r.id = ANY($1::int[])', [list]);
}

// Older startup code calls this name once; keep all already assigned numbers.
const renumberAll = syncAll;

let timer = null;
function scheduleSync() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    syncAll().catch((e) => console.error('Resident ID numbering: ' + e.message));
  }, 1500);
}

module.exports = { syncAll, syncResidents, renumberAll, scheduleSync, barangayCode, sitioCode };
