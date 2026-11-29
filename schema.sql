CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS households (
  id SERIAL PRIMARY KEY,
  household_no TEXT UNIQUE NOT NULL,
  address TEXT,
  purok TEXT,
  head_resident_id INT,
  notes TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS residents (
  id SERIAL PRIMARY KEY,
  first_name TEXT NOT NULL,
  middle_name TEXT,
  last_name TEXT NOT NULL,
  suffix TEXT,
  birthdate TEXT,
  sex TEXT,
  civil_status TEXT,
  citizenship TEXT,
  occupation TEXT,
  phone TEXT,
  email TEXT,
  address TEXT,
  purok TEXT,
  household_id INT REFERENCES households(id) ON DELETE SET NULL,
  relation_to_head TEXT,
  voter BOOLEAN DEFAULT false,
  is_pwd BOOLEAN DEFAULT false,
  is_4ps BOOLEAN DEFAULT false,
  status TEXT NOT NULL DEFAULT 'active',
  remarks TEXT,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  full_name TEXT,
  role TEXT NOT NULL CHECK (role IN ('admin','staff','resident')),
  resident_id INT REFERENCES residents(id) ON DELETE SET NULL,
  active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS offline_sync_receipts (
  client_uuid TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,
  server_id INT,
  username TEXT,
  synced_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS web_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  password_fingerprint TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_web_sessions_expiry ON web_sessions (expires_at);

CREATE TABLE IF NOT EXISTS templates (
  id SERIAL PRIMARY KEY,
  name TEXT UNIQUE NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('certificate','permit')),
  fee NUMERIC(10,2) DEFAULT 0,
  body TEXT NOT NULL,
  active BOOLEAN DEFAULT true,
  updated_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS documents (
  id SERIAL PRIMARY KEY,
  control_no TEXT,
  template_id INT REFERENCES templates(id),
  template_name TEXT,
  resident_id INT REFERENCES residents(id),
  purpose TEXT,
  or_no TEXT,
  ctc_no TEXT,
  amount NUMERIC(10,2) DEFAULT 0,
  body TEXT,
  issued_by INT REFERENCES users(id),
  issued_at TIMESTAMPTZ DEFAULT now()
);

ALTER TABLE documents ADD COLUMN IF NOT EXISTS offline_print_snapshot TEXT;

CREATE TABLE IF NOT EXISTS requests (
  id SERIAL PRIMARY KEY,
  resident_id INT REFERENCES residents(id),
  template_id INT REFERENCES templates(id),
  purpose TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  memo TEXT,
  document_id INT REFERENCES documents(id),
  handled_by INT REFERENCES users(id),
  handled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS permits (
  id SERIAL PRIMARY KEY,
  permit_no TEXT,
  template_id INT REFERENCES templates(id),
  type TEXT NOT NULL,
  applicant_name TEXT NOT NULL,
  resident_id INT REFERENCES residents(id),
  business_name TEXT,
  address TEXT,
  details TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  fee NUMERIC(10,2) DEFAULT 0,
  or_no TEXT,
  valid_until TEXT,
  created_by INT REFERENCES users(id),
  applied_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS permit_logs (
  id SERIAL PRIMARY KEY,
  permit_id INT REFERENCES permits(id) ON DELETE CASCADE,
  action TEXT,
  note TEXT,
  username TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS incidents (
  id SERIAL PRIMARY KEY,
  case_no TEXT,
  type TEXT,
  complainant TEXT,
  respondent TEXT,
  respondent_resident_id INT REFERENCES residents(id),
  location TEXT,
  incident_date TEXT,
  incident_time TEXT,
  details TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  resolution TEXT,
  created_by INT REFERENCES users(id),
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS incident_logs (
  id SERIAL PRIMARY KEY,
  incident_id INT REFERENCES incidents(id) ON DELETE CASCADE,
  action TEXT,
  note TEXT,
  username TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS notifications (
  id SERIAL PRIMARY KEY,
  user_id INT REFERENCES users(id) ON DELETE CASCADE,
  message TEXT,
  is_read BOOLEAN DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_log (
  id SERIAL PRIMARY KEY,
  username TEXT,
  action TEXT,
  entity TEXT,
  entity_id INT,
  detail TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sitios (
  id SERIAL PRIMARY KEY,
  name TEXT UNIQUE NOT NULL,
  notes TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS families (
  id SERIAL PRIMARY KEY,
  household_id INT REFERENCES households(id) ON DELETE CASCADE,
  head_resident_id INT REFERENCES residents(id) ON DELETE SET NULL,
  notes TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS files (
  id SERIAL PRIMARY KEY,
  name TEXT,
  mime TEXT NOT NULL,
  size INT,
  is_public BOOLEAN DEFAULT true,
  data BYTEA NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS content (
  id SERIAL PRIMARY KEY,
  type TEXT NOT NULL,
  data JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now(),
  CONSTRAINT valid_json CHECK (data::text ~ '^\{.*\}$')
);
CREATE INDEX IF NOT EXISTS content_type_idx ON content(type);

CREATE TABLE IF NOT EXISTS feedback (
  id SERIAL PRIMARY KEY,
  tracking_no TEXT UNIQUE,
  type TEXT NOT NULL,
  subject TEXT,
  message TEXT NOT NULL,
  location TEXT,
  rating INT,
  name TEXT,
  contact TEXT,
  anonymous BOOLEAN DEFAULT false,
  user_id INT REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'received',
  response TEXT,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS feedback_logs (
  id SERIAL PRIMARY KEY,
  feedback_id INT REFERENCES feedback(id) ON DELETE CASCADE,
  action TEXT,
  note TEXT,
  username TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);

ALTER TABLE households ADD COLUMN IF NOT EXISTS sitio_id INT REFERENCES sitios(id) ON DELETE SET NULL;
ALTER TABLE residents ADD COLUMN IF NOT EXISTS sitio_id INT REFERENCES sitios(id) ON DELETE SET NULL;
ALTER TABLE residents ADD COLUMN IF NOT EXISTS family_id INT REFERENCES families(id) ON DELETE SET NULL;
ALTER TABLE residents ADD COLUMN IF NOT EXISTS photo_id INT REFERENCES files(id) ON DELETE SET NULL;
ALTER TABLE templates ADD COLUMN IF NOT EXISTS layout TEXT;
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS source TEXT DEFAULT 'staff';
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS reported_by INT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS sitio_ids TEXT;
ALTER TABLE residents ADD COLUMN IF NOT EXISTS status_date TEXT;
ALTER TABLE residents ADD COLUMN IF NOT EXISTS status_note TEXT;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS layout TEXT;

CREATE TABLE IF NOT EXISTS committees (
  id SERIAL PRIMARY KEY,
  name TEXT UNIQUE NOT NULL,
  description TEXT,
  sort INT DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS committee_members (
  id SERIAL PRIMARY KEY,
  committee_id INT NOT NULL REFERENCES committees(id) ON DELETE CASCADE,
  official_id INT NOT NULL REFERENCES content(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  role_other TEXT,
  level INT DEFAULT 3,
  sort INT DEFAULT 0,
  UNIQUE (committee_id, official_id)
);

DROP TABLE IF EXISTS pending_changes;

CREATE TABLE IF NOT EXISTS resident_fields (
  id SERIAL PRIMARY KEY,
  label TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'text',
  options TEXT,
  unit TEXT,
  sort INT DEFAULT 0,
  active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT now()
);
ALTER TABLE resident_fields ADD COLUMN IF NOT EXISTS group_name TEXT NOT NULL DEFAULT 'general';
ALTER TABLE residents ADD COLUMN IF NOT EXISTS extra TEXT;

CREATE TABLE IF NOT EXISTS org_charts (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  subtitle TEXT,
  is_default BOOLEAN DEFAULT false,
  sort INT DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS org_chart_nodes (
  id SERIAL PRIMARY KEY,
  chart_id INT NOT NULL REFERENCES org_charts(id) ON DELETE CASCADE,
  parent_id INT REFERENCES org_chart_nodes(id) ON DELETE CASCADE,
  node_type TEXT NOT NULL DEFAULT 'official',
  official_id INT REFERENCES content(id) ON DELETE SET NULL,
  custom_name TEXT,
  custom_title TEXT,
  org_badge TEXT,
  branch_role TEXT NOT NULL DEFAULT 'line',
  child_layout TEXT NOT NULL DEFAULT 'horizontal',
  sort INT DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT now()
);
ALTER TABLE org_chart_nodes ADD COLUMN IF NOT EXISTS branch_role TEXT NOT NULL DEFAULT 'line';
CREATE INDEX IF NOT EXISTS org_chart_nodes_chart_idx ON org_chart_nodes(chart_id);
-- Resident query indexes
CREATE INDEX IF NOT EXISTS idx_residents_status ON residents(status);
ALTER TABLE residents ADD COLUMN IF NOT EXISTS barangay_id_no TEXT;
CREATE INDEX IF NOT EXISTS idx_residents_barangay_id_no ON residents(barangay_id_no) WHERE barangay_id_no IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_residents_sitio_id ON residents(sitio_id);
CREATE INDEX IF NOT EXISTS idx_residents_is_pwd ON residents(is_pwd) WHERE is_pwd;
CREATE INDEX IF NOT EXISTS idx_residents_is_4ps ON residents(is_4ps) WHERE is_4ps;
CREATE INDEX IF NOT EXISTS idx_residents_voter ON residents(voter) WHERE voter;

-- Household query indexes
CREATE INDEX IF NOT EXISTS idx_households_head_resident_id ON households(head_resident_id);

-- Permit query indexes
CREATE INDEX IF NOT EXISTS idx_permits_status ON permits(status);
CREATE INDEX IF NOT EXISTS idx_permits_template_id ON permits(template_id);

-- Incident query indexes
CREATE INDEX IF NOT EXISTS idx_incidents_status ON incidents(status);
CREATE INDEX IF NOT EXISTS idx_incidents_type ON incidents(type);
CREATE INDEX IF NOT EXISTS idx_incidents_respondent_resident_id ON incidents(respondent_resident_id);

-- Request query indexes
CREATE INDEX IF NOT EXISTS idx_requests_status ON requests(status);
CREATE INDEX IF NOT EXISTS idx_requests_template_id ON requests(template_id);
CREATE INDEX IF NOT EXISTS idx_requests_resident_id ON requests(resident_id);

-- Feedback query indexes
CREATE INDEX IF NOT EXISTS idx_feedback_status ON feedback(status);
CREATE INDEX IF NOT EXISTS idx_feedback_type ON feedback(type);

-- Audit log indexes
CREATE INDEX IF NOT EXISTS idx_audit_log_entity ON audit_log(entity, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_log_created ON audit_log(created_at DESC);



DO $$ BEGIN
  ALTER TABLE feedback ADD COLUMN IF NOT EXISTS ai_category TEXT;
  ALTER TABLE feedback ADD COLUMN IF NOT EXISTS ai_priority TEXT DEFAULT 'Normal';
  ALTER TABLE feedback ADD COLUMN IF NOT EXISTS ai_committee TEXT;
  ALTER TABLE feedback ADD COLUMN IF NOT EXISTS ai_summary TEXT;
  ALTER TABLE feedback ADD COLUMN IF NOT EXISTS ai_suggested_reply TEXT;
EXCEPTION WHEN undefined_table THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE feedback ADD COLUMN IF NOT EXISTS ai_notified_officials TEXT;
  ALTER TABLE feedback ADD COLUMN IF NOT EXISTS ai_auto_replied BOOLEAN NOT NULL DEFAULT false;
EXCEPTION WHEN undefined_table THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE events ADD COLUMN IF NOT EXISTS scan_sms BOOLEAN NOT NULL DEFAULT false;
  ALTER TABLE events ADD COLUMN IF NOT EXISTS scan_sms_lang TEXT;
  ALTER TABLE events ADD COLUMN IF NOT EXISTS scan_sms_text TEXT;
EXCEPTION WHEN undefined_table THEN NULL;
END $$;


-- Schema column upgrades for production PostgreSQL
DO $$ BEGIN
  ALTER TABLE events ADD COLUMN IF NOT EXISTS scan_sms BOOLEAN NOT NULL DEFAULT false;
  ALTER TABLE events ADD COLUMN IF NOT EXISTS scan_sms_lang TEXT;
  ALTER TABLE events ADD COLUMN IF NOT EXISTS scan_sms_text TEXT;
EXCEPTION WHEN undefined_table THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE feedback ADD COLUMN IF NOT EXISTS ai_category TEXT;
  ALTER TABLE feedback ADD COLUMN IF NOT EXISTS ai_priority TEXT;
  ALTER TABLE feedback ADD COLUMN IF NOT EXISTS ai_committee TEXT;
  ALTER TABLE feedback ADD COLUMN IF NOT EXISTS ai_summary TEXT;
  ALTER TABLE feedback ADD COLUMN IF NOT EXISTS ai_suggested_reply TEXT;
  ALTER TABLE feedback ADD COLUMN IF NOT EXISTS ai_notified_officials TEXT;
  ALTER TABLE feedback ADD COLUMN IF NOT EXISTS ai_auto_replied BOOLEAN NOT NULL DEFAULT false;
  ALTER TABLE feedback ADD COLUMN IF NOT EXISTS published BOOLEAN NOT NULL DEFAULT false;
EXCEPTION WHEN undefined_table THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE documents ADD COLUMN IF NOT EXISTS doc_kind TEXT DEFAULT 'certificate';
EXCEPTION WHEN undefined_table THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE users ADD COLUMN IF NOT EXISTS role_label TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS permissions TEXT;
EXCEPTION WHEN undefined_table THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS call_logs (
  id SERIAL PRIMARY KEY,
  resident_id INTEGER,
  resident_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  method TEXT NOT NULL DEFAULT 'barangay_phone',
  outcome TEXT NOT NULL DEFAULT 'Queued to Barangay Phone',
  notes TEXT,
  called_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_call_logs_resident ON call_logs(resident_id, created_at DESC);

CREATE TABLE IF NOT EXISTS call_queue (
  id SERIAL PRIMARY KEY,
  resident_id INTEGER,
  resident_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  requested_by TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  dialed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_call_queue_status ON call_queue(status, created_at);

CREATE TABLE IF NOT EXISTS birthday_greetings_log (
  id SERIAL PRIMARY KEY,
  resident_id INTEGER NOT NULL,
  greet_year INTEGER NOT NULL,
  channels TEXT NOT NULL,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (resident_id, greet_year)
);

CREATE TABLE IF NOT EXISTS disaster_events (
    id SERIAL PRIMARY KEY, title TEXT NOT NULL, alert_level TEXT NOT NULL DEFAULT 'Signal / Advisory',
    evacuation_center TEXT NOT NULL DEFAULT 'Mandaug Elementary School', status TEXT NOT NULL DEFAULT 'active',
    notes TEXT, created_by INT REFERENCES users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now(), closed_at TIMESTAMPTZ
  );
CREATE TABLE IF NOT EXISTS disaster_evacuations (
    id SERIAL PRIMARY KEY, disaster_id INT NOT NULL REFERENCES disaster_events(id) ON DELETE CASCADE,
    resident_id INT REFERENCES residents(id) ON DELETE SET NULL, full_name TEXT NOT NULL, sitio_name TEXT,
    household_no TEXT, vulnerability_tags TEXT, headcount INT NOT NULL DEFAULT 1,
    evacuation_center TEXT NOT NULL DEFAULT 'Mandaug Elementary School',
    checked_in_by INT REFERENCES users(id), checked_in_at TIMESTAMPTZ NOT NULL DEFAULT now(), checked_out_at TIMESTAMPTZ
  );
ALTER TABLE residents ADD COLUMN IF NOT EXISTS is_pregnant BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE disaster_evacuations ADD COLUMN IF NOT EXISTS household_id INT, ADD COLUMN IF NOT EXISTS family_hh_no TEXT, ADD COLUMN IF NOT EXISTS is_visitor BOOLEAN DEFAULT false; ALTER TABLE residents ADD COLUMN IF NOT EXISTS relationship_to_head TEXT;

CREATE INDEX IF NOT EXISTS idx_documents_normalized_control_no
  ON documents (upper(btrim(control_no)));

CREATE OR REPLACE FUNCTION enforce_new_document_control_number()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  normalized TEXT := upper(btrim(NEW.control_no));
BEGIN
  IF NEW.doc_kind = 'barangay_id' OR normalized IS NULL OR normalized = '' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF coalesce(OLD.doc_kind,'') <> 'barangay_id' AND normalized IS NOT DISTINCT FROM upper(btrim(OLD.control_no)) THEN
      RETURN NEW;
    END IF;
  END IF;
  PERFORM pg_advisory_xact_lock(843186, hashtext(normalized));
  IF EXISTS (
    SELECT 1 FROM documents
    WHERE upper(btrim(control_no)) = normalized AND id IS DISTINCT FROM NEW.id
      AND coalesce(doc_kind,'') <> 'barangay_id'
  ) THEN
    RAISE EXCEPTION 'Document control number already exists' USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS documents_check_new_control_number ON documents;
CREATE TRIGGER documents_check_new_control_number
  BEFORE INSERT OR UPDATE OF control_no, doc_kind ON documents
  FOR EACH ROW EXECUTE FUNCTION enforce_new_document_control_number();
