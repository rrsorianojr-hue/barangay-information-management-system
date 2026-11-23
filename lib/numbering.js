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
    const re = new RegExp('^' + esc(prefix) + '-(\\d+)$');
    // Highest number ever given in this sitio (including people who left), so numbers are not reused.
    const used = await db.q('SELECT id, barangay_id_no FROM residents WHERE barangay_id_no LIKE $1', [prefix + '-%']);
    const taken = new Set();
    let max = 0;
    for (const o of used) {
      const m = re.exec(o.barangay_id_no || '');
      if (m) { taken.add(Number(m[1])); max = Math.max(max, Number(m[1])); }
    }
    list.sort((a, b) => a.id - b.id); // order added to the system
    for (const r of list) {
      if (re.test(r.barangay_id_no || '')) continue; // already numbered in this sitio
      max += 1;
      const id = `${prefix}-${String(max).padStart(3, '0')}`;
      await db.q('UPDATE residents SET barangay_id_no=$1 WHERE id=$2', [id, r.id]);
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
     ORDER BY r.id`,
    params
  );
}

async function syncAll() {
  return assign(await load('', []));
}

async function syncResidents(ids) {
  const list = [].concat(ids || []).map(Number).filter(Boolean);
  if (!list.length) return 0;
  return assign(await load('AND r.id = ANY($1::int[])', [list]));
}

// Renumber everyone once into this format, in the order they were added (used by the one-time switch).
async function renumberAll() {
  // Check if already renumbered (use a migration marker in settings)
  const alreadyDone = await db.one(
    "SELECT value FROM settings WHERE key='_renumbered_v1'"
  );
  if (alreadyDone && alreadyDone.value === '1') {
    console.log("Resident IDs already renumbered. Skipping.");
    return 0;
  }

  await db.q(`UPDATE residents SET barangay_id_no=NULL WHERE status IN ${ACTIVE}`);
  const changed = await syncAll();

  // Mark as done so this doesn't run again unexpectedly
  await db.q(
    "INSERT INTO settings (key, value) VALUES ('_renumbered_v1','1') ON CONFLICT (key) DO NOTHING"
  );
  return changed;
}

let timer = null;
function scheduleSync() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    syncAll().catch((e) => console.error('Resident ID numbering: ' + e.message));
  }, 1500);
}

module.exports = { syncAll, syncResidents, renumberAll, scheduleSync, barangayCode, sitioCode };
