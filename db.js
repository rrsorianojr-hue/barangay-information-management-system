const { Pool, types } = require('pg');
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

// Run schema.sql on an empty database, bring older databases up to date, and seed defaults.
async function init() {
  const exists = await one("SELECT to_regclass('public.users') AS t");
  if (!exists || !exists.t) {
    await pool.query(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
  }

  // Upgrade older databases created before these columns and tables existed.
  await pool.query(`
    ALTER TABLE residents ADD COLUMN IF NOT EXISTS sitio_id INT;
    ALTER TABLE residents ADD COLUMN IF NOT EXISTS is_solo_parent BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE residents ADD COLUMN IF NOT EXISTS extra JSONB NOT NULL DEFAULT '{}'::jsonb;
    ALTER TABLE residents ADD COLUMN IF NOT EXISTS barangay_id_no TEXT;
    ALTER TABLE residents ADD COLUMN IF NOT EXISTS barangay_id_token TEXT;
    ALTER TABLE residents ADD COLUMN IF NOT EXISTS e_id_requested BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE templates ADD COLUMN IF NOT EXISTS layout TEXT;
    ALTER TABLE documents ADD COLUMN IF NOT EXISTS layout TEXT;
    ALTER TABLE incidents ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'walkin';
    ALTER TABLE incidents ADD COLUMN IF NOT EXISTS reported_by INT;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS permissions JSONB NOT NULL DEFAULT '{}'::jsonb;
    ALTER TABLE sitios ADD COLUMN IF NOT EXISTS sitio_no TEXT;
    ALTER TABLE households ADD COLUMN IF NOT EXISTS head_name TEXT;
    ALTER TABLE residents ADD COLUMN IF NOT EXISTS family_id INT;
    CREATE TABLE IF NOT EXISTS sitios (
      id SERIAL PRIMARY KEY, name TEXT NOT NULL UNIQUE, sitio_no TEXT, leader TEXT, description TEXT
    );
    CREATE TABLE IF NOT EXISTS families (
      id SERIAL PRIMARY KEY,
      household_id INT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
      family_letter TEXT NOT NULL DEFAULT 'A',
      family_hh_no TEXT NOT NULL UNIQUE,
      head_resident_id INT,
      notes TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS resident_fields (
      id TEXT PRIMARY KEY, label TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('text','number','date','select','checkbox')),
      group_name TEXT NOT NULL DEFAULT 'Additional information',
      options TEXT, unit TEXT,
      required BOOLEAN NOT NULL DEFAULT FALSE, active BOOLEAN NOT NULL DEFAULT TRUE,
      sort INT NOT NULL DEFAULT 100
    );
    CREATE TABLE IF NOT EXISTS print_letterhead_config (
      id INT PRIMARY KEY DEFAULT 1,
      data JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const defaults = require('./lib/defaults');
  for (const [key, value] of Object.entries(defaults.settings)) {
    await pool.query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING', [key, value]);
  }
  const tplCount = await one('SELECT count(*)::int n FROM templates');
  if (tplCount.n === 0) {
    for (const t of defaults.templates) await ins('templates', t);
  }
  const itemCount = await one('SELECT count(*)::int n FROM items');
  if (itemCount.n === 0) {
    for (const i of defaults.items) await ins('items', i);
  }
  const siteCount = await one('SELECT count(*)::int n FROM content');
  if (siteCount.n === 0) {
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

module.exports = { pool, q, one, ins, upd, init, state };