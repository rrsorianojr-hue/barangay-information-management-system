// Household numbers (HH-01-0001) and family letters (-A, -B) shared by the records pages and the offline sync.
const db = require('../db');
const u = require('./util');

const year = () => new Date().getFullYear();

async function nextNo(sitioId = 0) {
  const settings = await u.getSettings();
  const fmt = settings.hh_control_format || 'HH-{SITIO}-{NNNN}';
  if (sitioId) {
    const sitio = await db.one('SELECT sitio_no, name FROM sitios WHERE id=$1', [sitioId]);
    let sitioCode = '00';
    if (sitio) {
      sitioCode = (sitio.sitio_no || sitio.name.replace(/[^a-zA-Z0-9]/g, '').slice(0, 4).toUpperCase() || '00').trim();
    }
    // Extract trailing sequence digits for households belonging to this Sitio
    const row = await db.one(
      `SELECT coalesce(max(nullif(substring(household_no FROM '(\\d+)$'), '')::numeric), 0)::int + 1 AS n
       FROM households WHERE sitio_id=$1`,
      [sitioId]
    );
    return fmt
      .replace(/\{SITIO\}/gi, sitioCode)
      .replace(/\{YYYY\}/gi, String(year()))
      .replace(/\{N+\}/g, (m) => String(row.n).padStart(m.length - 2, '0'));
  }
  const n = (await db.one("SELECT coalesce(max(nullif(substring(household_no FROM '(\\d+)$'), '')::numeric), 0)::int + 1 n FROM households")).n;
  return `HH-${String(n).padStart(4, '0')}`;
}

// Re-syncs family_letter and family_hh_no across all families in a household.
// Single family -> letter is NULL, family_hh_no = household_no (no 'A').
// 2+ families -> primary head gets 'A' (e.g. HH-01-0001-A), subsequent heads get 'B', 'C', 'D'...
async function syncLabels(householdId) {
  if (!householdId) return;
  const h = await db.one('SELECT id, household_no, head_resident_id FROM households WHERE id=$1', [householdId]);
  if (!h) return;
  const fams = await db.q(
    'SELECT id, head_resident_id FROM families WHERE household_id=$1 ORDER BY (head_resident_id = $2) DESC, id ASC',
    [householdId, h.head_resident_id || 0]
  );
  if (fams.length <= 1) {
    for (const f of fams) {
      await db.upd('families', f.id, { family_letter: null, family_hh_no: h.household_no });
    }
  } else {
    for (let i = 0; i < fams.length; i++) {
      const letter = String.fromCharCode(65 + i); // A, B, C, D...
      await db.upd('families', fams[i].id, {
        family_letter: letter,
        family_hh_no: `${h.household_no}-${letter}`,
      });
    }
  }
}

module.exports = { nextNo, syncLabels };
