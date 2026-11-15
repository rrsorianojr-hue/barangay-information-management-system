// Database layer. Uses a cloud Postgres database when DATABASE_URL is set,
// otherwise an embedded Postgres (PGlite) stored in ./data for local use.
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');

let impl;

async function connect() {
  const url = process.env.DATABASE_URL;
  if (url) {
    const { Pool } = require('pg');
    const local = /localhost|127\.0\.0\.1/.test(url);
    const pool = new Pool({ connectionString: url, ssl: local ? false : { rejectUnauthorized: false } });
    impl = { query: (t, p) => pool.query(t, p), exec: (t) => pool.query(t) };
    console.log('Database: cloud Postgres');
  } else if (process.env.NODE_ENV === 'production') {
    // Hosting disks are wiped on every restart, so local file storage would lose all records.
    throw new Error('DATABASE_URL is not set. Add the Postgres connection string in the hosting dashboard.');
  } else {
    const { PGlite } = await import('@electric-sql/pglite');
    const dir = path.join(__dirname, 'data', 'pglite');
    fs.mkdirSync(dir, { recursive: true });
    const pg = new PGlite(dir);
    impl = { query: (t, p) => pg.query(t, p), exec: (t) => pg.exec(t) };
    console.log('Database: local file storage (' + dir + ')');
  }
}

const q = async (text, params = []) => (await impl.query(text, params)).rows;
const one = async (text, params = []) => (await q(text, params))[0] || null;

// Table and column names passed to ins/upd always come from code, never from user input.
async function ins(table, obj) {
  const keys = Object.keys(obj);
  const sql = `INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map((_, i) => '$' + (i + 1)).join(',')}) RETURNING *`;
  return one(sql, keys.map((k) => obj[k]));
}

async function upd(table, id, obj) {
  const keys = Object.keys(obj);
  const sql = `UPDATE ${table} SET ${keys.map((k, i) => `${k}=$${i + 1}`).join(',')} WHERE id=$${keys.length + 1} RETURNING *`;
  return one(sql, [...keys.map((k) => obj[k]), id]);
}

async function init() {
  await connect();
  await impl.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));

  const defaults = require('./lib/defaults');
  for (const [key, value] of Object.entries(defaults.settings)) {
    await q('INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO NOTHING', [key, value]);
  }
  if (!(await one('SELECT id FROM templates LIMIT 1'))) {
    for (const t of defaults.templates) await ins('templates', t);
  }
  if (!(await one('SELECT id FROM users LIMIT 1'))) {
    // Online with no ADMIN_PASSWORD: the first visitor creates the admin account at /setup.
    // (Set FIRST_RUN_SETUP=1 to get the same setup page on your own PC.)
    const useSetupPage = process.env.NODE_ENV === 'production' || process.env.FIRST_RUN_SETUP === '1';
    const password = process.env.ADMIN_PASSWORD || (useSetupPage ? null : 'admin123');
    if (password) {
      await ins('users', {
        username: 'admin',
        password_hash: bcrypt.hashSync(password, 10),
        full_name: 'System Administrator',
        role: 'admin',
      });
    } else {
      state.needsSetup = true;
    }
  }
}

const state = { needsSetup: false };

// Secret used to sign login cookies. Taken from SESSION_SECRET when set; otherwise
// generated once and kept in the database so logins survive restarts.
async function sessionSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const fresh = require('crypto').randomBytes(48).toString('hex');
  await q("INSERT INTO settings (key, value) VALUES ('_session_secret', $1) ON CONFLICT (key) DO NOTHING", [fresh]);
  return (await one("SELECT value FROM settings WHERE key='_session_secret'")).value;
}

module.exports = { init, q, one, ins, upd, state, sessionSecret };
