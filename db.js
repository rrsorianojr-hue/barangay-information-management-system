const { Pool, types } = require('pg');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// Return DATE and TIMESTAMP columns as strings so Node never shifts dates across time zones.
types.setTypeParser(1082, (v) => v);
types.setTypeParser(1114, (v) => v);
types.setTypeParser(1184, (v) => v);

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : false,
});

const state = { needsSetup: false, error: null };

const q = (text, params) => pool.query(text, params).then((r) => r.rows);
const one = (text, params) => q(text, params).then((r) => r[0] || null);

// Safe column identifier: lowercase letters, digits and underscore only.
const col = (k) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(k)) throw new Error('Invalid column: ' + k);
  return k;
};

async function ins(table, data) {
  const keys = Object.keys(data).filter((k) => data[k] !== undefined);
  const cols = keys.map(col).join(', ');
  const vals = keys.map((_, i) => '$' + (i + 1)).join(', ');
  return one(
    `INSERT INTO ${col(table)} (${cols}) VALUES (${vals}) RETURNING *`,
    keys.map((k) => data[k])
  );
}

async function upd(table, id, data) {
  const keys = Object.keys(data).filter((k) => data[k] !== undefined);
  if (!keys.length) return null;
  const set = keys.map((k, i) => `${col(k)}=$${i + 1}`).join(', ');
  return one(
    `UPDATE ${col(table)} SET ${set} WHERE id=$${keys.length + 1} RETURNING *`,
    [...keys.map((k) => data[k]), id]
  );
}

async function sessionSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const row = await one("SELECT value FROM settings WHERE key='session_secret'");
  if (row && row.value) return row.value;
  const generated = crypto.randomBytes(32).toString('hex');
  await pool.query(
    "INSERT INTO settings (key, value) VALUES ('session_secret', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value",
    [generated]
  );
  return generated;
}

// Create missing tables, upgrade any legacy table columns before index creation, and seed defaults.
async function init() {
  const rawSchema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  const tableStatements = rawSchema
    .split(';')
    .map((s) => s.trim())
    .filter((s) => /^CREATE TABLE/i.test(s))
    .join(';\n') + ';';

  // 1. Create any tables that do not exist yet
  await pool.query(tableStatements);

  // 2. Upgrade columns on pre-existing legacy tables BEFORE creating indexes or seeding
  await pool.query(`
    ALTER TABLE users ADD COLUMN IF NOT EXISTS permissions JSONB NOT NULL DEFAULT '{}'::jsonb;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT TRUE;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS resident_id INT;

    ALTER TABLE sitios ADD COLUMN IF NOT EXISTS sitio_no TEXT;
    ALTER TABLE sitios ADD COLUMN IF NOT EXISTS leader TEXT;
    ALTER TABLE sitios ADD COLUMN IF NOT EXISTS description TEXT;

    ALTER TABLE households ADD COLUMN IF NOT EXISTS head_name TEXT;

    ALTER TABLE residents ADD COLUMN IF NOT EXISTS sitio_id INT;
    ALTER TABLE residents ADD COLUMN IF NOT EXISTS family_id INT;
    ALTER TABLE residents ADD COLUMN IF NOT EXISTS is_solo_parent BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE residents ADD COLUMN IF NOT EXISTS extra JSONB NOT NULL DEFAULT '{}'::jsonb;
    ALTER TABLE residents ADD COLUMN IF NOT EXISTS barangay_id_no TEXT;
    ALTER TABLE residents ADD COLUMN IF NOT EXISTS barangay_id_token TEXT;
    ALTER TABLE residents ADD COLUMN IF NOT EXISTS e_id_requested BOOLEAN NOT NULL DEFAULT FALSE;

    ALTER TABLE templates ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'certificate';
    ALTER TABLE templates ADD COLUMN IF NOT EXISTS layout TEXT;
    ALTER TABLE templates ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT TRUE;

    ALTER TABLE documents ADD COLUMN IF NOT EXISTS layout TEXT;

    ALTER TABLE incidents ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'walkin';
    ALTER TABLE incidents ADD COLUMN IF NOT EXISTS reported_by INT;

    ALTER TABLE content ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'announcement';
    ALTER TABLE content ADD COLUMN IF NOT EXISTS slug TEXT;
    ALTER TABLE content ADD COLUMN IF NOT EXISTS summary TEXT;
    ALTER TABLE content ADD COLUMN IF NOT EXISTS body TEXT;
    ALTER TABLE content ADD COLUMN IF NOT EXISTS category TEXT;
    ALTER TABLE content ADD COLUMN IF NOT EXISTS image_id INT;
    ALTER TABLE content ADD COLUMN IF NOT EXISTS data TEXT;
    ALTER TABLE content ADD COLUMN IF NOT EXISTS sort INT NOT NULL DEFAULT 100;
    ALTER TABLE content ADD COLUMN IF NOT EXISTS published BOOLEAN NOT NULL DEFAULT TRUE;
  `);

  // 3. Run full schema.sql (now all tables & columns exist so indexes succeed)
  await pool.query(rawSchema);

  const defaults = require('./lib/defaults');
  for (const [key, value] of Object.entries(defaults.settings || {})) {
    await pool.query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING', [key, value]);
  }
  const tplCount = await one('SELECT count(*)::int n FROM templates');
  if (tplCount.n === 0 && Array.isArray(defaults.templates)) {
    for (const t of defaults.templates) await ins('templates', t);
  }
  const itemCount = await one('SELECT count(*)::int n FROM items');
  if (itemCount.n === 0 && Array.isArray(defaults.items)) {
    for (const i of defaults.items) await ins('items', i);
  }
  const siteCount = await one('SELECT count(*)::int n FROM content');
  if (siteCount.n === 0 && Array.isArray(defaults.content)) {
    for (const c of defaults.content) await ins('content', c);
  }

  // Migrate any legacy free-text purok values into sitios once, if no sitios exist yet.
  const sitioCount = await one('SELECT count(*)::int n FROM sitios');
  if (sitioCount.n === 0) {
    const legacy = await q("SELECT DISTINCT trim(purok) AS name FROM residents WHERE coalesce(trim(purok),'')<>''");
    for (const r of legacy) {
      const s = await one('INSERT INTO sitios (name) VALUES ($1) ON CONFLICT (name) DO UPDATE SET name=EXCLUDED.name RETURNING id', [r.name]);
      await pool.query('UPDATE residents SET sitio_id=$1 WHERE trim(purok)=$2 AND sitio_id IS NULL', [s.id, r.name]);
    }
  }

  const userCount = await one('SELECT count(*)::int n FROM users');
  state.needsSetup = userCount.n === 0;
}

module.exports = { pool, q, one, ins, upd, sessionSecret, init, state };