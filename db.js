// Database layer. Uses a cloud Postgres database when DATABASE_URL is set,
// otherwise an embedded Postgres (PGlite) stored in ./data for local testing.
const { AsyncLocalStorage } = require('node:async_hooks');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

// Return DATE and TIMESTAMP columns as strings so dates never shift across time zones.
const raw = (v) => v;

let impl;
const transactionContext = new AsyncLocalStorage();

async function connect() {
  const rawUrl = (process.env.DATABASE_URL || '').trim();
  if (rawUrl) {
    const { Pool, types } = require('pg');
    types.setTypeParser(1082, raw);
    types.setTypeParser(1114, raw);
    types.setTypeParser(1184, raw);
    const found = rawUrl.match(/postgres(?:ql)?:\/\/[^\s'"]+/);
    if (!found) throw new Error('DATABASE_URL does not contain a postgresql:// connection string. Copy it again from the database dashboard.');
    const url = found[0];
    let host = '?';
    try { host = new URL(url).hostname; } catch (e) { throw new Error('DATABASE_URL is not a valid connection string. Copy it again from the database dashboard.'); }
    const local = (process.env.BIMS_ISOLATED === "1" && host === "db") || /^(localhost|127\.0\.0\.1)$/.test(host);
    const cleanUrl = url.replace(/[?&](sslmode|channel_binding)=[^&]*/g, '').replace(/\?&/, '?').replace(/[?&]$/, '');
    const pool = new Pool({
      connectionString: cleanUrl,
      ssl: process.env.BIMS_RENDER_TLS === 'verify' ? require('./deploy/database-tls')(host) : local ? false : { rejectUnauthorized: false },
      connectionTimeoutMillis: 20000,
      max: 5,
    });
    pool.on('error', (e) => console.error('Database connection error: ' + e.message));
    impl = {
      query: (t, p) => pool.query(t, p),
      exec: (t) => pool.query(t),
      lockMigrations: () => q('SELECT pg_advisory_xact_lock(1850415)'),
      transaction: async (work) => {
        const client = await pool.connect();
        let releaseError;
        try {
          await client.query('BEGIN');
          const result = await work(client);
          await client.query('COMMIT');
          return result;
        } catch (error) {
          try { await client.query('ROLLBACK'); } catch (rollbackError) { releaseError = rollbackError; }
          throw error;
        } finally {
          client.release(releaseError);
        }
      },
    };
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
    const pg = new PGlite(dir, { parsers: { 1082: raw, 1114: raw, 1184: raw } });
    impl = {
      query: (t, p) => pg.query(t, p),
      exec: (t) => pg.exec(t),
      transaction: (work) => pg.transaction(work),
    };
    console.log('Database: local test database (' + dir + ')');
  }
}

const query = (text, params) => (transactionContext.getStore() || impl).query(text, params);
const q = async (text, params = []) => (await query(text, params)).rows;

async function transaction(work) {
  if (transactionContext.getStore()) return work();
  return impl.transaction((client) => transactionContext.run(client, work));
}
const one = async (text, params = []) => (await q(text, params))[0] || null;

// Safe column/table identifier: lowercase letters, digits and underscore only.
const col = (k) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(k)) throw new Error('Invalid column: ' + k);
  return k;
};

async function ins(table, obj) {
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined);
  const sql = `INSERT INTO ${col(table)} (${keys.map(col).join(',')}) VALUES (${keys.map((_, i) => '$' + (i + 1)).join(',')}) RETURNING *`;
  return one(sql, keys.map((k) => obj[k]));
}

async function upd(table, id, obj) {
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined);
  if (!keys.length) return one(`SELECT * FROM ${col(table)} WHERE id=$1`, [id]);
  const sql = `UPDATE ${col(table)} SET ${keys.map((k, i) => `${col(k)}=$${i + 1}`).join(',')} WHERE id=$${keys.length + 1} RETURNING *`;
  return one(sql, [...keys.map((k) => obj[k]), id]);
}

// Columns and tables added after the first release. Each statement only adds what is
// missing, so it is safe to run on the live database at every start.
async function ensureMigrations() {
  const statements = [
    'ALTER TABLE users ADD COLUMN IF NOT EXISTS permissions TEXT',
    'ALTER TABLE users ADD COLUMN IF NOT EXISTS role_label TEXT',
    'ALTER TABLE users ADD COLUMN IF NOT EXISTS sitio_ids TEXT',
    'ALTER TABLE residents ADD COLUMN IF NOT EXISTS suffix TEXT',
    'ALTER TABLE residents ADD COLUMN IF NOT EXISTS is_solo_parent BOOLEAN DEFAULT false',
    'ALTER TABLE sitios ADD COLUMN IF NOT EXISTS sitio_no TEXT',
    'ALTER TABLE sitios ADD COLUMN IF NOT EXISTS hh_next INT DEFAULT 1',
    'ALTER TABLE sitios ADD COLUMN IF NOT EXISTS leader TEXT',
    'ALTER TABLE sitios ADD COLUMN IF NOT EXISTS description TEXT',
    'ALTER TABLE households ADD COLUMN IF NOT EXISTS head_name TEXT',
    'ALTER TABLE templates ADD COLUMN IF NOT EXISTS active BOOLEAN DEFAULT true',
    // Forms & Templates library: sub-categories, and uploaded PDF/scanned forms with fill-in boxes.
    'ALTER TABLE templates ADD COLUMN IF NOT EXISTS subcategory TEXT',
    "ALTER TABLE templates ADD COLUMN IF NOT EXISTS form_scope TEXT DEFAULT 'issuance'",
    'ALTER TABLE templates ADD COLUMN IF NOT EXISTS requirements TEXT',
    'ALTER TABLE templates ADD COLUMN IF NOT EXISTS processing_time TEXT',
    'ALTER TABLE templates ADD COLUMN IF NOT EXISTS who_may_apply TEXT',
    'ALTER TABLE templates ADD COLUMN IF NOT EXISTS steps TEXT',
    'ALTER TABLE templates ADD COLUMN IF NOT EXISTS public_summary TEXT',
    'ALTER TABLE templates ADD COLUMN IF NOT EXISTS publish_public BOOLEAN DEFAULT false',
    // Inbox: replies from residents by text and email, and the barangay's answers.
    `CREATE TABLE IF NOT EXISTS inbox_messages (
      id SERIAL PRIMARY KEY,
      channel TEXT NOT NULL,
      direction TEXT NOT NULL DEFAULT 'in',
      contact TEXT,
      contact_name TEXT,
      resident_id INT REFERENCES residents(id) ON DELETE SET NULL,
      subject TEXT,
      body TEXT,
      external_id TEXT UNIQUE,
      thread_ref TEXT,
      created_at TIMESTAMPTZ DEFAULT now(),
      read_at TIMESTAMPTZ,
      sent_by INT REFERENCES users(id) ON DELETE SET NULL
    )`,
    'ALTER TABLE inbox_messages ADD COLUMN IF NOT EXISTS source TEXT',
    // Extra Gmail accounts assigned to sitios (each has its own daily allowance and reads its own replies).
    `CREATE TABLE IF NOT EXISTS email_senders (
      id SERIAL PRIMARY KEY,
      label TEXT,
      url TEXT,
      secret TEXT NOT NULL,
      email TEXT,
      sitio_ids TEXT,
      inbox_since TEXT,
      created_at TIMESTAMPTZ DEFAULT now()
    )`,
    'ALTER TABLE inbox_messages ADD COLUMN IF NOT EXISTS sender_id INT',
    // Scheduled and recurring text messages / emails.
    `CREATE TABLE IF NOT EXISTS scheduled_messages (
      id SERIAL PRIMARY KEY,
      title TEXT,
      channel TEXT NOT NULL DEFAULT 'sms',
      audience TEXT NOT NULL DEFAULT 'residents',
      sitio_ids TEXT,
      contacts TEXT,
      subject TEXT,
      body TEXT NOT NULL,
      frequency TEXT NOT NULL DEFAULT 'once',
      start_date TEXT NOT NULL,
      send_time TEXT NOT NULL DEFAULT '08:00',
      end_date TEXT,
      next_run_at TIMESTAMPTZ,
      active BOOLEAN DEFAULT true,
      run_count INT DEFAULT 0,
      last_run_at TIMESTAMPTZ,
      last_result TEXT,
      created_by INT REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ DEFAULT now()
    )`,
    // Recycle bin: deleted templates and uploaded forms are kept 30 days and can be restored.
    `CREATE TABLE IF NOT EXISTS recycle_bin (
      id SERIAL PRIMARY KEY,
      kind TEXT NOT NULL,
      item_id INT,
      name TEXT,
      data TEXT,
      deleted_by INT REFERENCES users(id) ON DELETE SET NULL,
      deleted_at TIMESTAMPTZ DEFAULT now()
    )`,
    // Validity: each template has a validity period; issued documents and Barangay IDs keep their dates.
    'ALTER TABLE templates ADD COLUMN IF NOT EXISTS validity_value INT',
    'ALTER TABLE templates ADD COLUMN IF NOT EXISTS validity_unit TEXT',
    'ALTER TABLE documents ADD COLUMN IF NOT EXISTS valid_until TEXT',
    "ALTER TABLE documents ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'valid'",
    'ALTER TABLE documents ADD COLUMN IF NOT EXISTS revoked_reason TEXT',
    'ALTER TABLE residents ADD COLUMN IF NOT EXISTS id_issued_on TEXT',
    'ALTER TABLE residents ADD COLUMN IF NOT EXISTS id_valid_until TEXT',
    // Blood type (optional), shown on the Barangay ID.
    'ALTER TABLE residents ADD COLUMN IF NOT EXISTS blood_type TEXT',
    // Alerts and announcements shown inside the resident portal (no email limit).
    `CREATE TABLE IF NOT EXISTS portal_alerts (
      id SERIAL PRIMARY KEY,
      title TEXT NOT NULL,
      body_html TEXT,
      urgent BOOLEAN DEFAULT false,
      sitio_ids TEXT,
      created_by INT REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ DEFAULT now()
    )`,
    'ALTER TABLE users ADD COLUMN IF NOT EXISTS alerts_seen_at TIMESTAMPTZ',
    // Emails waiting for tomorrow's Gmail allowance (Gmail relay: about 100 recipients a day).
    `CREATE TABLE IF NOT EXISTS email_queue (
      id SERIAL PRIMARY KEY,
      subject TEXT,
      payload TEXT,
      recipients TEXT,
      sent_count INT DEFAULT 0,
      total INT DEFAULT 0,
      last_error TEXT,
      created_at TIMESTAMPTZ DEFAULT now(),
      done_at TIMESTAMPTZ
    )`,
    // Text messages through the barangay's Android phone (SMS Gateway app): waiting list and daily count.
    `CREATE TABLE IF NOT EXISTS sms_queue (
      id SERIAL PRIMARY KEY,
      kind TEXT,
      ref TEXT,
      text TEXT,
      recipients TEXT,
      sent_count INT DEFAULT 0,
      total INT DEFAULT 0,
      last_error TEXT,
      created_by INT REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ DEFAULT now(),
      done_at TIMESTAMPTZ
    )`,
    'CREATE TABLE IF NOT EXISTS sms_usage (day TEXT PRIMARY KEY, count INT DEFAULT 0)',
    // The phone app's message ids, to show whether each text was sent / delivered / failed.
    'ALTER TABLE sms_queue ADD COLUMN IF NOT EXISTS gateway_ids TEXT',
    // Events and QR attendance (scanned online or offline, synced later).
    `CREATE TABLE IF NOT EXISTS events (
      id SERIAL PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT,
      event_date TEXT,
      start_time TEXT,
      end_time TEXT,
      venue TEXT,
      active BOOLEAN DEFAULT true,
      created_by INT REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ DEFAULT now()
    )`,
    `CREATE TABLE IF NOT EXISTS event_attendance (
      id SERIAL PRIMARY KEY,
      event_id INT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      resident_id INT NOT NULL REFERENCES residents(id) ON DELETE CASCADE,
      scanned_at TIMESTAMPTZ DEFAULT now(),
      method TEXT DEFAULT 'qr',
      recorded_by INT REFERENCES users(id) ON DELETE SET NULL,
      UNIQUE (event_id, resident_id)
    )`,
    // Templates may use any category (Forms & Templates library), not only certificate/permit.
    'ALTER TABLE templates DROP CONSTRAINT IF EXISTS templates_category_check',
    `CREATE TABLE IF NOT EXISTS form_layouts (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT,
      subcategory TEXT,
      pages TEXT NOT NULL DEFAULT '[]',
      fields TEXT NOT NULL DEFAULT '[]',
      active BOOLEAN DEFAULT true,
      created_by INT REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ DEFAULT now(),
      updated_at TIMESTAMPTZ DEFAULT now()
    )`,
    "ALTER TABLE form_layouts ADD COLUMN IF NOT EXISTS form_scope TEXT DEFAULT 'internal'",
    'ALTER TABLE form_layouts ADD COLUMN IF NOT EXISTS public_summary TEXT',
    'ALTER TABLE form_layouts ADD COLUMN IF NOT EXISTS publish_public BOOLEAN DEFAULT false',
    "ALTER TABLE requests ADD COLUMN IF NOT EXISTS kind TEXT DEFAULT 'document'",
    'ALTER TABLE requests ALTER COLUMN template_id DROP NOT NULL',
    'ALTER TABLE requests ADD COLUMN IF NOT EXISTS business_name TEXT',
    'ALTER TABLE requests ADD COLUMN IF NOT EXISTS address TEXT',
    'ALTER TABLE requests ADD COLUMN IF NOT EXISTS details TEXT',
    'ALTER TABLE requests ADD COLUMN IF NOT EXISTS permit_id INT REFERENCES permits(id) ON DELETE SET NULL',
    "UPDATE requests SET kind='barangay_id', template_id=NULL WHERE coalesce(kind,'document')='document' AND purpose LIKE 'Official Printed Barangay ID Card%' AND status='pending'",
    // Multi-family household suffixes (NULL if single family; A, B, C... when families share a household)
    'ALTER TABLE families ADD COLUMN IF NOT EXISTS family_letter TEXT',
    'ALTER TABLE families ADD COLUMN IF NOT EXISTS family_hh_no TEXT',
    // Duplicate tracking and Barangay ID / QR verification
    'ALTER TABLE residents ADD COLUMN IF NOT EXISTS duplicate_of_id INT REFERENCES residents(id) ON DELETE SET NULL',
    'ALTER TABLE residents ADD COLUMN IF NOT EXISTS barangay_id_no TEXT',
    'ALTER TABLE residents ADD COLUMN IF NOT EXISTS barangay_id_token TEXT',
    'ALTER TABLE residents ADD COLUMN IF NOT EXISTS e_id_requested BOOLEAN DEFAULT false',
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_residents_brgy_id_token ON residents(barangay_id_token) WHERE barangay_id_token IS NOT NULL',
    // Community concerns vs. admin-approved public feedback
    'ALTER TABLE feedback ADD COLUMN IF NOT EXISTS is_public BOOLEAN DEFAULT false',
    // Blotter statutes and KP case fields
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
    // Confidential health registry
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
    // Added after their tables exist: Gmail account per waiting-list item, filters of scheduled messages.
    'ALTER TABLE events ADD COLUMN IF NOT EXISTS event_date TEXT',
    'ALTER TABLE events ADD COLUMN IF NOT EXISTS active BOOLEAN DEFAULT true',
    'ALTER TABLE events ADD COLUMN IF NOT EXISTS description TEXT',
    'ALTER TABLE events ADD COLUMN IF NOT EXISTS venue TEXT',
    'ALTER TABLE events ADD COLUMN IF NOT EXISTS start_time TEXT',
    'ALTER TABLE events ADD COLUMN IF NOT EXISTS end_time TEXT',
    'ALTER TABLE events ADD COLUMN IF NOT EXISTS created_by INT',
    'ALTER TABLE events ADD COLUMN IF NOT EXISTS scan_sms BOOLEAN DEFAULT false',
    // A photo the resident uploaded in the portal, waiting for staff to approve it for the ID.
    'ALTER TABLE residents ADD COLUMN IF NOT EXISTS photo_pending_id INT',
    'ALTER TABLE residents ADD COLUMN IF NOT EXISTS photo_pending_at TIMESTAMPTZ',
    // Progress of a document request shown to the resident (received, being prepared, ready, ...).
    'ALTER TABLE requests ADD COLUMN IF NOT EXISTS stage TEXT',
    'ALTER TABLE requests ADD COLUMN IF NOT EXISTS stage_note TEXT',
    'ALTER TABLE requests ADD COLUMN IF NOT EXISTS stage_at TIMESTAMPTZ',
    'ALTER TABLE documents ADD COLUMN IF NOT EXISTS stage TEXT',
    'ALTER TABLE documents ADD COLUMN IF NOT EXISTS stage_at TIMESTAMPTZ',
    // Blotter: contact details of both parties (for notices), hearing place, and notification channel selection.
    'ALTER TABLE incidents ADD COLUMN IF NOT EXISTS complainant_resident_id INT REFERENCES residents(id) ON DELETE SET NULL',
    'ALTER TABLE incidents ADD COLUMN IF NOT EXISTS complainant_phone TEXT',
    'ALTER TABLE incidents ADD COLUMN IF NOT EXISTS complainant_email TEXT',
    'ALTER TABLE incidents ADD COLUMN IF NOT EXISTS respondent_phone TEXT',
    'ALTER TABLE incidents ADD COLUMN IF NOT EXISTS respondent_email TEXT',
    'ALTER TABLE incidents ADD COLUMN IF NOT EXISTS hearing_venue TEXT',
    'ALTER TABLE incidents ADD COLUMN IF NOT EXISTS notify_parties BOOLEAN DEFAULT true',
    "ALTER TABLE incidents ADD COLUMN IF NOT EXISTS notify_channel TEXT DEFAULT 'both'",
    'ALTER TABLE incidents ADD COLUMN IF NOT EXISTS notice_lang TEXT',
    // Edits of blotter entries record when they were last changed (was missing on older databases).
    'ALTER TABLE incidents ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT now()',
    // Lupon members and Barangay Tanods (residents), the Pangkat chosen for a case, and notices given to a
    // Tanod to serve (pending until the officer's return is recorded).
    `CREATE TABLE IF NOT EXISTS kp_people (
      id SERIAL PRIMARY KEY,
      resident_id INT REFERENCES residents(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      created_at TIMESTAMPTZ DEFAULT now()
    )`,
    'ALTER TABLE incidents ADD COLUMN IF NOT EXISTS pangkat TEXT',
    // Service of KP notices (officer's return): who received a summons / notice / subpoena, when and how.
    `CREATE TABLE IF NOT EXISTS kp_service (
      id SERIAL PRIMARY KEY,
      incident_id INT REFERENCES incidents(id) ON DELETE CASCADE,
      form TEXT,
      served_to TEXT,
      served_to_name TEXT,
      served_date TEXT,
      served_time TEXT,
      how TEXT,
      received_by TEXT,
      relation TEXT,
      served_by TEXT,
      note TEXT,
      created_by INT,
      created_at TIMESTAMPTZ DEFAULT now()
    )`,
    'ALTER TABLE kp_service ADD COLUMN IF NOT EXISTS status TEXT DEFAULT \'done\'',
    'ALTER TABLE kp_service ADD COLUMN IF NOT EXISTS assigned_to INT',
    'ALTER TABLE kp_service ADD COLUMN IF NOT EXISTS assigned_at TIMESTAMPTZ',
    // The resident a text was meant for (a number can be shared by family members).
    'ALTER TABLE sms_queue ADD COLUMN IF NOT EXISTS resident_id INT',
    // Signatures (drawn or uploaded, background removed): officials by name, and each resident's own.
    `CREATE TABLE IF NOT EXISTS signatures (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      position TEXT,
      file_id INT,
      updated_by INT,
      updated_at TIMESTAMPTZ DEFAULT now()
    )`,
    'ALTER TABLE residents ADD COLUMN IF NOT EXISTS signature_id INT',
    // Accounts made by staff with a one-time password: the resident sets their own at first sign-in.
    'ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN DEFAULT false',
    'ALTER TABLE residents ADD COLUMN IF NOT EXISTS signature_pending_id INT',
    'ALTER TABLE events ADD COLUMN IF NOT EXISTS scan_sms BOOLEAN NOT NULL DEFAULT false',
    'ALTER TABLE events ADD COLUMN IF NOT EXISTS scan_sms_lang TEXT',
    'ALTER TABLE events ADD COLUMN IF NOT EXISTS scan_sms_text TEXT',
    'ALTER TABLE email_queue ADD COLUMN IF NOT EXISTS sender_id INT',
    'ALTER TABLE scheduled_messages ADD COLUMN IF NOT EXISTS filters TEXT',
    'ALTER TABLE scheduled_messages ADD COLUMN IF NOT EXISTS greet_lang TEXT',
  ];
  for (const sql of statements) {
    await q(sql);
  }
}

async function migrate() {
  await transaction(async () => {
    if (impl.lockMigrations) await impl.lockMigrations();
    await q('CREATE TABLE IF NOT EXISTS schema_migrations (version INT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())');
    // Existing installations apply this idempotent baseline once. Add future steps
    // as new versions rather than changing a migration that has already run.
    const migrations = [
      [1, async () => {
        await execScript(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
        await ensureMigrations();
        return true;
      }],
      [2, async () => {
        const assigned = "NULLIF(btrim(barangay_id_no), '') IS NOT NULL";
        await q('LOCK TABLE residents IN SHARE ROW EXCLUSIVE MODE');
        const duplicate = await one(
          `SELECT 1 FROM residents WHERE ${assigned} GROUP BY upper(barangay_id_no) HAVING count(*) > 1 LIMIT 1`);
        if (duplicate) {
          console.warn('Resident ID uniqueness migration deferred: review duplicate ID numbers in database diagnostics.');
          return false;
        }
        await q(`CREATE UNIQUE INDEX IF NOT EXISTS idx_residents_barangay_id_no_unique
          ON residents (upper(barangay_id_no)) WHERE ${assigned}`);
        return true;
      }],
      [3, async () => {
        for (const sql of [
          "ALTER TABLE templates ADD COLUMN IF NOT EXISTS form_scope TEXT DEFAULT 'issuance'",
          "ALTER TABLE templates ADD COLUMN IF NOT EXISTS requirements TEXT",
          "ALTER TABLE templates ADD COLUMN IF NOT EXISTS processing_time TEXT",
          "ALTER TABLE templates ADD COLUMN IF NOT EXISTS who_may_apply TEXT",
          "ALTER TABLE templates ADD COLUMN IF NOT EXISTS steps TEXT",
          "ALTER TABLE templates ADD COLUMN IF NOT EXISTS public_summary TEXT",
          "ALTER TABLE templates ADD COLUMN IF NOT EXISTS publish_public BOOLEAN DEFAULT false",
          "ALTER TABLE form_layouts ADD COLUMN IF NOT EXISTS form_scope TEXT DEFAULT 'internal'",
          "ALTER TABLE form_layouts ADD COLUMN IF NOT EXISTS public_summary TEXT",
          "ALTER TABLE form_layouts ADD COLUMN IF NOT EXISTS publish_public BOOLEAN DEFAULT false",
        ]) await q(sql);
        return true;
      }],
    ];
    for (const [version, apply] of migrations) {
      if (await one('SELECT 1 FROM schema_migrations WHERE version=$1', [version])) continue;
      if (!await apply()) break;
      await q('INSERT INTO schema_migrations (version) VALUES ($1)', [version]);
    }
  });
}

const state = { needsSetup: false };

async function init() {
  await connect();
  await migrate();
  for (const sql of [
    "ALTER TABLE templates ADD COLUMN IF NOT EXISTS form_scope TEXT DEFAULT 'issuance'",
    "ALTER TABLE templates ADD COLUMN IF NOT EXISTS requirements TEXT",
    "ALTER TABLE templates ADD COLUMN IF NOT EXISTS processing_time TEXT",
    "ALTER TABLE templates ADD COLUMN IF NOT EXISTS who_may_apply TEXT",
    "ALTER TABLE templates ADD COLUMN IF NOT EXISTS steps TEXT",
    "ALTER TABLE templates ADD COLUMN IF NOT EXISTS public_summary TEXT",
    "ALTER TABLE templates ADD COLUMN IF NOT EXISTS publish_public BOOLEAN DEFAULT false",
    "ALTER TABLE form_layouts ADD COLUMN IF NOT EXISTS form_scope TEXT DEFAULT 'internal'",
    "ALTER TABLE form_layouts ADD COLUMN IF NOT EXISTS public_summary TEXT",
    "ALTER TABLE form_layouts ADD COLUMN IF NOT EXISTS publish_public BOOLEAN DEFAULT false",
  ]) await q(sql);

  const defaults = require('./lib/defaults');
  for (const [key, value] of Object.entries(defaults.settings || {})) {
    await q('INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO NOTHING', [key, value]);
  }
  const extraDefaults = {
    hh_control_format: 'HH-{SITIO}-{NNNN}',
    id_control_format: 'ID-{YYYY}-{SITIO}-{NNNN}',
    smtp_host: '',
    smtp_port: '587',
    smtp_user: '',
    smtp_from: '',
    homepage_photos: '[]',
    homepage_links: '[]',
  };
  for (const [key, value] of Object.entries(extraDefaults)) {
    await q('INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO NOTHING', [key, value]);
  }
  // Secrets live under keys starting with "_" so they are never sent to pages.
  for (const key of ['smtp_pass', 'session_secret', 'ai_api_key']) {
    const old = await one('SELECT value FROM settings WHERE key=$1', [key]);
    if (old) {
      if (old.value) await q('INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO NOTHING', ['_' + key, old.value]);
      await q('DELETE FROM settings WHERE key=$1', [key]);
    }
  }

  if (!(await one('SELECT id FROM templates LIMIT 1'))) {
    for (const t of defaults.templates || []) await ins('templates', t);
  }
  const { CERT_LIBRARY } = require('./lib/cert-library');
  for (const t of CERT_LIBRARY) {
    if (!(await one('SELECT id FROM templates WHERE lower(name)=lower($1)', [t.name]))) await ins('templates', t);
  }
  await q("INSERT INTO settings (key, value) SELECT 'control_next', (coalesce(max(id),0)+1)::text FROM documents ON CONFLICT (key) DO NOTHING");
  if (!(await one("SELECT value FROM settings WHERE key='_content_seeded'"))) {
    const tpl = {};
    for (const t of await q('SELECT id, name FROM templates')) tpl[t.name] = String(t.id);
    const addContent = (type, data) => q('INSERT INTO content (type, data) VALUES ($1,$2)', [type, JSON.stringify(data)]);
    let n = 0;
    for (const s of defaults.services || []) await addContent('service', { ...s, template: tpl[s.template] || null, active: true, sort: ++n });
    for (const h of defaults.hotlines || []) await addContent('hotline', h);
    await q("INSERT INTO settings (key, value) VALUES ('_content_seeded','1') ON CONFLICT (key) DO NOTHING");
  }
  if (!(await one('SELECT id FROM users LIMIT 1'))) {
    const useSetupPage = process.env.NODE_ENV === 'production' || process.env.FIRST_RUN_SETUP !== '0';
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

async function sessionSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const fresh = crypto.randomBytes(48).toString('hex');
  await q("INSERT INTO settings (key, value) VALUES ('_session_secret', $1) ON CONFLICT (key) DO NOTHING", [fresh]);
  return (await one("SELECT value FROM settings WHERE key='_session_secret'")).value;
}

const execScript = (sql) => {
  const client = transactionContext.getStore();
  if (!client) return impl.exec(sql);
  return typeof client.exec === 'function' ? client.exec(sql) : client.query(sql);
};
const pool = { query: (t, p) => impl.query(t, p) };

module.exports = { init, q, one, ins, upd, transaction, state, sessionSecret, execScript, pool };
