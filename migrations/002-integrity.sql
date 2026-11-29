-- Existing conflicts must be reconciled before upgrade. Issued IDs are never changed by this migration.
CREATE UNIQUE INDEX IF NOT EXISTS residents_barangay_id_unique
  ON residents (upper(trim(barangay_id_no)))
  WHERE nullif(trim(barangay_id_no), '') IS NOT NULL;

-- Multiple print copies intentionally retain one resident ID.
CREATE UNIQUE INDEX IF NOT EXISTS documents_control_no_unique
  ON documents (upper(trim(control_no)))
  WHERE coalesce(doc_kind, '') <> 'barangay_id' AND nullif(trim(control_no), '') IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS permits_number_unique
  ON permits (upper(trim(permit_no)))
  WHERE nullif(trim(permit_no), '') IS NOT NULL;

CREATE TABLE IF NOT EXISTS resident_id_counters (
  prefix TEXT PRIMARY KEY,
  last_number BIGINT NOT NULL CHECK (last_number >= 0)
);

ALTER TABLE documents ADD COLUMN IF NOT EXISTS renews_document_id INT REFERENCES documents(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS scheduled_messages_due_idx
  ON scheduled_messages (next_run_at, id) WHERE active;
