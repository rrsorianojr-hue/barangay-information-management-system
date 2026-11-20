-- Barangay Information Management System — PostgreSQL schema
-- Run automatically on startup when the database is empty.

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS files (
  id         SERIAL PRIMARY KEY,
  name       TEXT NOT NULL,
  mime       TEXT NOT NULL,
  data       BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  full_name     TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('admin','staff','resident')),
  resident_id   INT,
  active        BOOLEAN NOT NULL DEFAULT TRUE,
  permissions   JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sitios (
  id          SERIAL PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE,
  sitio_no    TEXT,
  leader      TEXT,
  description TEXT
);

CREATE TABLE IF NOT EXISTS households (
  id           SERIAL PRIMARY KEY,
  household_no TEXT NOT NULL UNIQUE,
  sitio_id     INT REFERENCES sitios(id) ON DELETE SET NULL,
  address      TEXT,
  head_name    TEXT,
  notes        TEXT
);

CREATE TABLE IF NOT EXISTS families (
  id               SERIAL PRIMARY KEY,
  household_id     INT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  family_letter    TEXT NOT NULL DEFAULT 'A',
  family_hh_no     TEXT NOT NULL UNIQUE,
  head_resident_id INT,
  notes            TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS residents (
  id            SERIAL PRIMARY KEY,
  first_name    TEXT NOT NULL,
  middle_name   TEXT,
  last_name     TEXT NOT NULL,
  suffix        TEXT,
  birthdate     DATE,
  sex           TEXT,
  civil_status  TEXT,
  citizenship   TEXT DEFAULT 'Filipino',
  occupation    TEXT,
  phone         TEXT,
  email         TEXT,
  address       TEXT,
  purok         TEXT,
  sitio_id      INT REFERENCES sitios(id) ON DELETE SET NULL,
  household_id  INT REFERENCES households(id) ON DELETE SET NULL,
  family_id     INT REFERENCES families(id) ON DELETE SET NULL,
  is_head       BOOLEAN NOT NULL DEFAULT FALSE,
  relation      TEXT,
  is_voter      BOOLEAN NOT NULL DEFAULT FALSE,
  is_pwd        BOOLEAN NOT NULL DEFAULT FALSE,
  is_4ps        BOOLEAN NOT NULL DEFAULT FALSE,
  is_solo_parent BOOLEAN NOT NULL DEFAULT FALSE,
  photo_id      INT REFERENCES files(id) ON DELETE SET NULL,
  barangay_id_no TEXT,
  barangay_id_token TEXT,
  e_id_requested BOOLEAN NOT NULL DEFAULT FALSE,
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','pending','moved','deceased')),
  remarks       TEXT,
  extra         JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS resident_fields (
  id         TEXT PRIMARY KEY,
  label      TEXT NOT NULL,
  type       TEXT NOT NULL CHECK (type IN ('text','number','date','select','checkbox')),
  group_name TEXT NOT NULL DEFAULT 'Additional information',
  options    TEXT,
  unit       TEXT,
  required   BOOLEAN NOT NULL DEFAULT FALSE,
  active     BOOLEAN NOT NULL DEFAULT TRUE,
  sort       INT NOT NULL DEFAULT 100
);

CREATE TABLE IF NOT EXISTS templates (
  id         SERIAL PRIMARY KEY,
  name       TEXT NOT NULL UNIQUE,
  category   TEXT NOT NULL DEFAULT 'certificate',
  fee        NUMERIC(10,2) NOT NULL DEFAULT 0,
  body       TEXT NOT NULL,
  layout     TEXT,
  active     BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS documents (
  id            SERIAL PRIMARY KEY,
  control_no    TEXT UNIQUE,
  template_id   INT REFERENCES templates(id),
  template_name TEXT NOT NULL,
  resident_id   INT NOT NULL REFERENCES residents(id),
  purpose       TEXT,
  or_no         TEXT,
  ctc_no        TEXT,
  amount        NUMERIC(10,2) NOT NULL DEFAULT 0,
  body          TEXT NOT NULL,
  layout        TEXT,
  issued_by     INT REFERENCES users(id),
  issued_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS requests (
  id          SERIAL PRIMARY KEY,
  resident_id INT NOT NULL REFERENCES residents(id),
  template_id INT NOT NULL REFERENCES templates(id),
  purpose     TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','released','rejected')),
  memo        TEXT,
  document_id INT REFERENCES documents(id),
  handled_by  INT REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  handled_at  TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS permits (
  id             SERIAL PRIMARY KEY,
  permit_no      TEXT UNIQUE,
  template_id    INT REFERENCES templates(id),
  type           TEXT NOT NULL,
  applicant_name TEXT NOT NULL,
  resident_id    INT REFERENCES residents(id) ON DELETE SET NULL,
  business_name  TEXT,
  address        TEXT,
  details        TEXT,
  or_no          TEXT,
  fee            NUMERIC(10,2) NOT NULL DEFAULT 0,
  status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','expired','revoked')),
  valid_until    DATE,
  created_by     INT REFERENCES users(id),
  applied_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS permit_logs (
  id         SERIAL PRIMARY KEY,
  permit_id  INT NOT NULL REFERENCES permits(id) ON DELETE CASCADE,
  action     TEXT NOT NULL,
  note       TEXT,
  username   TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS incidents (
  id                     SERIAL PRIMARY KEY,
  case_no                TEXT UNIQUE,
  type                   TEXT NOT NULL,
  complainant            TEXT NOT NULL,
  respondent             TEXT,
  respondent_resident_id INT REFERENCES residents(id) ON DELETE SET NULL,
  location               TEXT,
  incident_date          DATE,
  incident_time          TEXT,
  details                TEXT NOT NULL,
  status                 TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('reported','open','mediation','resolved','dismissed')),
  source                 TEXT NOT NULL DEFAULT 'walkin' CHECK (source IN ('walkin','online')),
  reported_by            INT REFERENCES users(id) ON DELETE SET NULL,
  created_by             INT REFERENCES users(id),
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS incident_logs (
  id          SERIAL PRIMARY KEY,
  incident_id INT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  action      TEXT NOT NULL,
  note        TEXT,
  username    TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS health_cases (
  id            SERIAL PRIMARY KEY,
  resident_id   INT REFERENCES residents(id) ON DELETE SET NULL,
  patient_name  TEXT NOT NULL,
  age           INT,
  sex           TEXT,
  sitio_id      INT REFERENCES sitios(id) ON DELETE SET NULL,
  address       TEXT,
  category      TEXT NOT NULL,
  condition     TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','monitoring','recovered','referred')),
  reported_date DATE NOT NULL DEFAULT CURRENT_DATE,
  notes         TEXT,
  created_by    INT REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS items (
  id         SERIAL PRIMARY KEY,
  code       TEXT UNIQUE,
  name       TEXT NOT NULL,
  category   TEXT NOT NULL DEFAULT 'Supply',
  unit       TEXT NOT NULL DEFAULT 'pcs',
  quantity   INT NOT NULL DEFAULT 0,
  min_stock  INT NOT NULL DEFAULT 5,
  location   TEXT,
  notes      TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS item_logs (
  id         SERIAL PRIMARY KEY,
  item_id    INT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  change     INT NOT NULL,
  reason     TEXT,
  username   TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS content (
  id         SERIAL PRIMARY KEY,
  kind       TEXT NOT NULL,
  title      TEXT NOT NULL,
  slug       TEXT,
  summary    TEXT,
  body       TEXT,
  category   TEXT,
  image_id   INT REFERENCES files(id) ON DELETE SET NULL,
  data       TEXT,
  sort       INT NOT NULL DEFAULT 100,
  published  BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS feedback (
  id          SERIAL PRIMARY KEY,
  tracking_no TEXT UNIQUE,
  type        TEXT NOT NULL,
  subject     TEXT NOT NULL,
  message     TEXT NOT NULL,
  sender_name TEXT,
  contact     TEXT,
  anonymous   BOOLEAN NOT NULL DEFAULT FALSE,
  user_id     INT REFERENCES users(id) ON DELETE SET NULL,
  status      TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','in_review','resolved','closed')),
  reply       TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  replied_at  TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS notifications (
  id         SERIAL PRIMARY KEY,
  user_id    INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message    TEXT NOT NULL,
  is_read    BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_log (
  id         SERIAL PRIMARY KEY,
  username   TEXT,
  action     TEXT NOT NULL,
  entity     TEXT,
  entity_id  INT,
  detail     TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS print_letterhead_config (
  id         INT PRIMARY KEY DEFAULT 1,
  data       JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_residents_name   ON residents(last_name, first_name);
CREATE INDEX IF NOT EXISTS idx_residents_status ON residents(status);
CREATE INDEX IF NOT EXISTS idx_documents_res    ON documents(resident_id);
CREATE INDEX IF NOT EXISTS idx_incidents_status ON incidents(status);
CREATE INDEX IF NOT EXISTS idx_content_kind     ON content(kind, published, sort);