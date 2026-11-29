const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { PGlite } = require('@electric-sql/pglite');

test('new certificate numbers are unique and ID reissues retain their number', async () => {
  const db = new PGlite();
  try {
    await db.exec(fs.readFileSync(path.join(__dirname, '../schema.sql'), 'utf8'));
    await db.query("INSERT INTO documents (control_no, doc_kind) VALUES ('TEST-ABC', 'certificate')");
    await assert.rejects(
      db.query("INSERT INTO documents (control_no, doc_kind) VALUES (' test-abc ', 'certificate')"),
      { code: '23505' }
    );
    await db.query("INSERT INTO documents (control_no, doc_kind) VALUES ('TEST-ABC', 'barangay_id'), ('TEST-ABC', 'barangay_id')");
  } finally {
    await db.close();
  }
});
