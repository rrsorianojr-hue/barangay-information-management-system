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
  for (const [prefix, list] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    const re = new RegExp('^' + esc(prefix) + '-(\\d+)$', 'i');
    const unnumbered = list.filter((resident) => !re.test((resident.barangay_id_no || '').trim()));
    if (!unnumbered.length) continue;
    const used = await db.q('SELECT barangay_id_no FROM residents WHERE upper(trim(barangay_id_no)) LIKE $1', [prefix + '-%']);
    let highest = 0n;
    for (const row of used) {
      const match = re.exec(row.barangay_id_no.trim());
      if (match && BigInt(match[1]) > highest) highest = BigInt(match[1]);
    }
    const counter = await db.one(`
      INSERT INTO resident_id_counters (prefix, last_number) VALUES ($1, $2::bigint + $3::bigint)
      ON CONFLICT (prefix) DO UPDATE
      SET last_number = greatest(resident_id_counters.last_number, $2::bigint) + $3::bigint
      RETURNING last_number::text`, [prefix, highest.toString(), unnumbered.length]);
    let next = BigInt(counter.last_number) - BigInt(unnumbered.length);
    for (const resident of unnumbered) {
      const id = `${prefix}-${String(++next).padStart(3, '0')}`;
      await db.q('UPDATE residents SET barangay_id_no=$1 WHERE id=$2', [id, resident.id]);
      changed += 1;
    }
  }
  return changed;
}

async function load(where, params) {
  return db.q(
    `SELECT r.id, r.barangay_id_no, r.sitio_id, s.sitio_no, s.name AS sitio_name
     FROM residents r LEFT JOIN sitios s ON s.id=r.sitio_id
     WHERE r.status IN ${ACTIVE} AND r.sitio_id IS NOT NULL ${where}
     ORDER BY r.id FOR UPDATE OF r`,
    params
  );
}

async function syncAll() {
  return db.transaction(async () => assign(await load('', [])));
}

async function syncResidents(ids) {
  const list = [].concat(ids || []).map(Number).filter(Boolean);
  if (!list.length) return 0;
  return db.transaction(async () => assign(await load('AND r.id = ANY($1::int[])', [list])));
}

let timer = null;
function scheduleSync() {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    syncAll().catch((e) => console.error('Resident ID numbering: ' + e.message));
  }, 1500);
}

module.exports = { syncAll, syncResidents, scheduleSync, barangayCode, sitioCode };
