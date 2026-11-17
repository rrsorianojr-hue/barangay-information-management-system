// Database layer. Uses a cloud Postgres database when DATABASE_URL is set,
// otherwise an embedded Postgres (PGlite) stored in ./data for local use.
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');

let impl;

async function connect() {
  const raw = (process.env.DATABASE_URL || '').trim();
  if (raw) {
    const { Pool } = require('pg');
    const found = raw.match(/postgres(?:ql)?:\/\/[^\s'"]+/);
    if (!found) throw new Error('DATABASE_URL does not contain a postgresql:// connection string. Copy it again from the database dashboard.');
    const url = found[0];
    let host = '?';
    try { host = new URL(url).hostname; } catch (e) { throw new Error('DATABASE_URL is not a valid connection string. Copy it again from the database dashboard.'); }
    const local = /^(localhost|127\.0\.0\.1)$/.test(host);
    const cleanUrl = url.replace(/[?&](sslmode|channel_binding)=[^&]*/g, '').replace(/\?&/, '?').replace(/[?&]$/, '');
    const pool = new Pool({
      connectionString: cleanUrl,
      ssl: local ? false : { rejectUnauthorized: false },
      connectionTimeoutMillis: 20000,
      max: 5,
    });
    pool.on('error', (e) => console.error('Database connection error: ' + e.message));
    impl = { query: (t, p) => pool.query(t, p), exec: (t) => pool.query(t) };
    console.log('Database: cloud Postgres at ' + host + ', connecting...');
    try {
      await pool.query('SELECT 1');
    } catch (e) {
      throw new Error(`Could not reach the database at ${host}: ${e.message}`);
    }
    console.log('Database: connected');
  } else if (process.env.NODE_ENV === 'production') {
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

  // Safe schema migrations for custom roles & granular edit permissions
  await impl.exec(`
    ALTER TABLE users ADD COLUMN IF NOT EXISTS permissions TEXT;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS role_label TEXT;
  `);

  const defaults = require('./lib/defaults');
  for (const [key, value] of Object.entries(defaults.settings)) {
    await q('INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO NOTHING', [key, value]);
  }
  if (!(await one('SELECT id FROM templates LIMIT 1'))) {
    for (const t of defaults.templates) await ins('templates', t);
  }
  if (!(await one('SELECT id FROM sitios LIMIT 1'))) {
    const names = String(process.env.SITIOS || '').split(',').map((s) => s.trim()).filter(Boolean);
    for (const name of names) await q('INSERT INTO sitios (name) VALUES ($1) ON CONFLICT (name) DO NOTHING', [name.slice(0, 60)]);
  }
  await q("INSERT INTO settings (key, value) SELECT 'control_next', (coalesce(max(id),0)+1)::text FROM documents ON CONFLICT (key) DO NOTHING");
  if (!(await one("SELECT value FROM settings WHERE key='_content_seeded'"))) {
    const tpl = {};
    for (const t of await q('SELECT id, name FROM templates')) tpl[t.name] = String(t.id);
    const addContent = (type, data) => q('INSERT INTO content (type, data) VALUES ($1,$2)', [type, JSON.stringify(data)]);
    let n = 0;
    for (const s of defaults.services) await addContent('service', { ...s, template: tpl[s.template] || null, active: true, sort: ++n });
    for (const h of defaults.hotlines) await addContent('hotline', h);
    await q("INSERT INTO settings (key, value) VALUES ('_content_seeded','1') ON CONFLICT (key) DO NOTHING");
  }
  if (!(await one('SELECT id FROM users LIMIT 1'))) {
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

async function sessionSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const fresh = require('crypto').randomBytes(48).toString('hex');
  await q("INSERT INTO settings (key, value) VALUES ('_session_secret', $1) ON CONFLICT (key) DO NOTHING", [fresh]);
  return (await one("SELECT value FROM settings WHERE key='_session_secret'")).value;
}

const execScript = (sql) => impl.exec(sql);

module.exports = { init, q, one, ins, upd, state, sessionSecret, execScript };