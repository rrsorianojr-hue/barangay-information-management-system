const { Pool } = require('pg');

let pool = null;
const state = { needsSetup: false };

async function init() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL environment variable is missing.');
  }

  pool = new Pool({
    connectionString,
    ssl: connectionString.includes('localhost') ? false : { rejectUnauthorized: false },
  });

  console.log('Database: cloud Postgres connecting...');
  await pool.query('SELECT 1');
  console.log('Database: connected');

  // Ensure core tables exist
  await pool.query(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT
    );
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      full_name TEXT,
      role TEXT DEFAULT 'staff',
      resident_id INT,
      sitio_ids TEXT,
      permissions JSONB DEFAULT '{}'::jsonb,
      active BOOLEAN DEFAULT TRUE,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
  `);

  // Auto-migrate: add permissions column if it was missing on an existing database
  await pool.query(`
    ALTER TABLE users ADD COLUMN IF NOT EXISTS permissions JSONB DEFAULT '{}'::jsonb;
  `).catch(() => {});

  const adminCount = await pool.query('SELECT count(*)::int n FROM users');
  state.needsSetup = adminCount.rows[0].n === 0;
}

async function q(text, params) {
  const client = await pool.connect();
  try {
    const res = await client.query(text, params);
    return res.rows;
  } finally {
    client.release();
  }
}

async function one(text, params) {
  const rows = await q(text, params);
  return rows[0] || null;
}

async function ins(table, data) {
  const keys = Object.keys(data);
  const vals = Object.values(data);
  const placeholders = keys.map((_, i) => `$${i + 1}`).join(', ');
  const sql = `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${placeholders}) RETURNING *`;
  return one(sql, vals);
}

async function upd(table, id, data) {
  const keys = Object.keys(data);
  const vals = Object.values(data);
  const setClause = keys.map((k, i) => `${k} = $${i + 1}`).join(', ');
  const sql = `UPDATE ${table} SET ${setClause} WHERE id = $${keys.length + 1} RETURNING *`;
  return one(sql, [...vals, id]);
}

async function sessionSecret() {
  const row = await one("SELECT value FROM settings WHERE key='session_secret'");
  if (row) return row.value;
  const secret = require('crypto').randomBytes(32).toString('hex');
  await q("INSERT INTO settings (key, value) VALUES ('session_secret', $1) ON CONFLICT (key) DO NOTHING", [secret]);
  return secret;
}

module.exports = { init, q, one, ins, upd, sessionSecret, state };