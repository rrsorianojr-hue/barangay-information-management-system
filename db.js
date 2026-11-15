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
    let password = process.env.ADMIN_PASSWORD;
    if (!password) {
      if (process.env.NODE_ENV === 'production') {
        password = require('crypto').randomBytes(9).toString('base64url');
        console.log('First admin account created. Username: admin  Temporary password: ' + password);
      } else {
        password = 'admin123';
      }
    }
    await ins('users', {
      username: 'admin',
      password_hash: bcrypt.hashSync(password, 10),
      full_name: 'System Administrator',
      role: 'admin',
    });
  }
}

module.exports = { init, q, one, ins, upd };
