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
