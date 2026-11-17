// Global letterhead defaults stored in PostgreSQL with per-printout override support.
const db = require('../db');

let cache = null;
let tableReady = false;

async function ensureTable() {
  if (tableReady) return;
  await db.q(`
    CREATE TABLE IF NOT EXISTS print_letterhead_config (
      id INT PRIMARY KEY DEFAULT 1,
      data JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  tableReady = true;
}

async function getGlobal() {
  if (cache) return cache;
  try {
    await ensureTable();
    const row = await db.one('SELECT data FROM print_letterhead_config WHERE id = 1');
    cache = (row && row.data && typeof row.data === 'object') ? row.data : {};
  } catch (err) {
    console.error('Letterhead config read fallback:', err.message);
    cache = {};
  }
  return cache;
}

async function saveGlobal(data) {
  await ensureTable();
  const clean = data && typeof data === 'object' ? data : {};
  await db.q(
    `INSERT INTO print_letterhead_config (id, data, updated_at)
     VALUES (1, $1::jsonb, NOW())
     ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
    [JSON.stringify(clean)]
  );
  cache = clean;
  return cache;
}

async function resetGlobal() {
  await ensureTable();
  await db.q('DELETE FROM print_letterhead_config WHERE id = 1');
  cache = {};
  return cache;
}

function middleware(req, res, next) {
  getGlobal()
    .then((lh) => {
      res.locals.globalLh = lh;
      next();
    })
    .catch(() => {
      res.locals.globalLh = {};
      next();
    });
}

module.exports = { getGlobal, saveGlobal, resetGlobal, middleware };