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

async function ensureMigrations() {
  const statements = [
    'ALTER TABLE users ADD COLUMN IF NOT EXISTS permissions TEXT',
    'ALTER TABLE users ADD COLUMN IF NOT EXISTS role_label TEXT',
    'ALTER TABLE residents ADD COLUMN IF NOT EXISTS suffix TEXT',
    'ALTER TABLE sitios ADD COLUMN IF NOT EXISTS sitio_no TEXT',
    'ALTER TABLE sitios ADD COLUMN IF NOT EXISTS hh_next INT DEFAULT 1',
    // Multi-family household suffixes (NULL if single family; A, B, C, D... when multiple families share HH)
    'ALTER TABLE families ADD COLUMN IF NOT EXISTS family_letter TEXT',
    'ALTER TABLE families ADD COLUMN IF NOT EXISTS family_hh_no TEXT',
    // Cross-sitio duplicate tracking & Barangay ID / QR verification
    'ALTER TABLE residents ADD COLUMN IF NOT EXISTS duplicate_of_id INT REFERENCES residents(id) ON DELETE SET NULL',
    'ALTER TABLE residents ADD COLUMN IF NOT EXISTS barangay_id_no TEXT',
    'ALTER TABLE residents ADD COLUMN IF NOT EXISTS barangay_id_token TEXT',
    'ALTER TABLE residents ADD COLUMN IF NOT EXISTS e_id_requested BOOLEAN DEFAULT false',
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_residents_brgy_id_token ON residents(barangay_id_token) WHERE barangay_id_token IS NOT NULL',
    // Community concerns vs. Admin-approved public feedback
    'ALTER TABLE feedback ADD COLUMN IF NOT EXISTS is_public BOOLEAN DEFAULT false',
    // Admin-configurable Blotter Statutes & KP Case fields
    `CREATE TABLE IF NOT EXISTS blotter_statutes (
      id SERIAL PRIMARY KEY,
      code TEXT,
      title TEXT NOT NULL,
      description TEXT,
      active BOOLEAN DEFAULT true,
      created_at TIMESTAMPTZ DEFAULT now()
    )`,
    'ALTER TABLE incidents ADD COLUMN IF NOT EXISTS statute_id INT REFERENCES blotter_statutes(id) ON DELETE SET NULL',
    'ALTER TABLE incidents ADD COLUMN IF NOT EXISTS complainant_address TEXT',
    'ALTER TABLE incidents ADD COLUMN IF NOT EXISTS respondent_address TEXT',
    'ALTER TABLE incidents ADD COLUMN IF NOT EXISTS relief_sought TEXT',
    'ALTER TABLE incidents ADD COLUMN IF NOT EXISTS hearing_date TEXT',
    'ALTER TABLE incidents ADD COLUMN IF NOT EXISTS hearing_time TEXT',
    'ALTER TABLE incidents ADD COLUMN IF NOT EXISTS pangkat_members TEXT',
    'ALTER TABLE incidents ADD COLUMN IF NOT EXISTS settlement_terms TEXT',
    'ALTER TABLE incidents ADD COLUMN IF NOT EXISTS award_amount TEXT',
    'ALTER TABLE incidents ADD COLUMN IF NOT EXISTS party_obliged TEXT',
    // Confidential Health Registry
    `CREATE TABLE IF NOT EXISTS health_cases (
      id SERIAL PRIMARY KEY,
      resident_id INTEGER REFERENCES residents(id) ON DELETE SET NULL,
      patient_name TEXT NOT NULL,
      sitio_id INTEGER REFERENCES sitios(id) ON DELETE SET NULL,
      disease_type TEXT NOT NULL,
      date_reported TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'monitoring',
      symptoms_notes TEXT,
      action_taken TEXT,
      referred_to TEXT,
      recorded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    'CREATE INDEX IF NOT EXISTS idx_health_cases_status ON health_cases(status)',
  ];
  for (const sql of statements) {
    try {
      await q(sql);
    } catch (e) {
      console.error('Migration notice (' + sql + '): ' + e.message);
    }
  }
}

async function init() {
  await connect();
  await impl.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
  await ensureMigrations();

  const defaults = require('./lib/defaults');
  for (const [key, value] of Object.entries(defaults.settings)) {
    await q('INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO NOTHING', [key, value]);
  }
  const extraDefaults = {
    hh_control_format: 'HH-{SITIO}-{NNNN}',
    id_control_format: 'ID-{YYYY}-{SITIO}-{NNNN}',
    smtp_host: '',
    smtp_port: '587',
    smtp_user: '',
    smtp_pass: '',
    smtp_from: '',
    homepage_photos: '[]',
    homepage_links: '[]',
  };
  for (const [key, value] of Object.entries(extraDefaults)) {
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