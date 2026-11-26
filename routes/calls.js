const crypto = require('crypto');
const express = require('express');
const db = require('../db');
const u = require('../lib/util');

const staffRouter = express.Router();
const publicApiRouter = express.Router();

let tablesReady = false;
async function ensureCallTables() {
  if (tablesReady) return;
  await db.q(`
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
    )
  `);
  await db.q('CREATE INDEX IF NOT EXISTS idx_call_logs_resident ON call_logs(resident_id, created_at DESC)');
  await db.q(`
    CREATE TABLE IF NOT EXISTS call_queue (
      id SERIAL PRIMARY KEY,
      resident_id INTEGER,
      resident_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      requested_by TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      dialed_at TIMESTAMPTZ
    )
  `);
  await db.q('CREATE INDEX IF NOT EXISTS idx_call_queue_status ON call_queue(status, created_at)');
  tablesReady = true;
}

function normalizePhone(raw) {
  const digits = String(raw || '').replace(/[^0-9+]/g, '');
  if (!digits) return '';
  if (digits.startsWith('+')) return digits;
  if (digits.startsWith('09') && digits.length === 11) return '+63' + digits.slice(1);
  if (digits.startsWith('639') && digits.length === 12) return '+' + digits;
  return digits;
}

async function getCallRelayToken() {
  const row = await db.one("SELECT value FROM settings WHERE key='_call_relay_token'");
  if (row && row.value) return row.value;
  const tok = crypto.randomBytes(20).toString('hex');
  await db.q(
    "INSERT INTO settings (key, value) VALUES ('_call_relay_token', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value",
    [tok]
  );
  return tok;
}

// Staff: initiate/queue a call and save call outcome & notes
staffRouter.post('/calls/log', express.json(), async (req, res) => {
  try {
    await ensureCallTables();
    const residentId = req.body.resident_id ? Number(req.body.resident_id) : null;
    const method = req.body.method === 'device' ? 'device' : 'barangay_phone';
    const outcome = String(req.body.outcome || (method === 'barangay_phone' ? 'Queued to Barangay Phone' : 'Dialed from Device')).trim();
    const notes = String(req.body.notes || '').trim();
    let residentName = String(req.body.resident_name || 'Resident').trim();
    let rawPhone = String(req.body.phone || '').trim();

    if (residentId) {
      const r = await db.one('SELECT id, first_name, middle_name, last_name, suffix, phone, sitio_id FROM residents WHERE id=$1', [residentId]);
      if (!r) return res.status(404).json({ ok: false, error: 'Resident not found.' });
      residentName = u.fullName(r);
      if (!rawPhone) rawPhone = r.phone || '';
    }

    const phone = normalizePhone(rawPhone);
    if (!phone) return res.status(400).json({ ok: false, error: 'No valid phone number provided.' });

    const caller = req.user ? (req.user.full_name || req.user.username) : 'Staff';

    let queueId = null;
    if (method === 'barangay_phone') {
      const qRow = await db.one(
        `INSERT INTO call_queue (resident_id, resident_name, phone, requested_by, status)
         VALUES ($1, $2, $3, $4, 'pending') RETURNING id`,
        [residentId, residentName, phone, caller]
      );
      queueId = qRow ? qRow.id : null;
    }

    const logRow = await db.one(
      `INSERT INTO call_logs (resident_id, resident_name, phone, method, outcome, notes, called_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, created_at`,
      [residentId, residentName, phone, method, outcome, notes || null, caller]
    );

    await u.audit(req, method === 'barangay_phone' ? 'queued call' : 'called', 'resident', residentId || 0, `${residentName} (${phone}) — ${outcome}`);

    res.json({ ok: true, log_id: logRow.id, queue_id: queueId, phone });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Staff: update outcome/notes on an existing call log
staffRouter.post('/calls/:id/update', express.json(), async (req, res) => {
  try {
    await ensureCallTables();
    const id = Number(req.params.id);
    const outcome = String(req.body.outcome || '').trim();
    const notes = String(req.body.notes || '').trim();
    await db.q(
      'UPDATE call_logs SET outcome=COALESCE(NULLIF($1, ""), outcome), notes=$2 WHERE id=$3',
      [outcome, notes || null, id]
    );
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Staff: get call logs for a resident
staffRouter.get('/calls/resident/:id', async (req, res) => {
  try {
    await ensureCallTables();
    const rows = await db.q(
      'SELECT id, phone, method, outcome, notes, called_by, created_at FROM call_logs WHERE resident_id=$1 ORDER BY created_at DESC LIMIT 20',
      [Number(req.params.id)]
    );
    res.json({ ok: true, logs: rows });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Staff: check pending call queue count / cancel pending calls
staffRouter.get('/calls/queue', async (req, res) => {
  try {
    await ensureCallTables();
    const rows = await db.q("SELECT * FROM call_queue WHERE status='pending' ORDER BY created_at ASC LIMIT 20");
    res.json({ ok: true, pending: rows });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

staffRouter.post('/calls/queue/:id/cancel', async (req, res) => {
  try {
    await ensureCallTables();
    await db.q("UPDATE call_queue SET status='cancelled' WHERE id=$1", [Number(req.params.id)]);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Barangay Android Phone Relay API (polled by MacroDroid / Automate using token)
async function checkRelayAuth(req) {
  const expected = await getCallRelayToken();
  const authHeader = String(req.headers.authorization || '');
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const token = String(req.query.token || bearer || '').trim();
  return token && token === expected;
}

publicApiRouter.get('/api/call-queue/next', async (req, res) => {
  try {
    if (!(await checkRelayAuth(req))) return res.status(401).json({ ok: false, error: 'Unauthorized' });
    await ensureCallTables();
    const nextCall = await db.one(
      `UPDATE call_queue
          SET status='dialed', dialed_at=NOW()
        WHERE id = (
          SELECT id FROM call_queue
           WHERE status='pending'
             AND created_at > NOW() - INTERVAL '10 minutes'
           ORDER BY created_at ASC
           LIMIT 1
        )
       RETURNING id, resident_id, resident_name, phone, requested_by`
    );
    if (!nextCall) return res.json({ ok: true, has_call: false, phone: '', resident_name: '' });
    res.json({
      ok: true,
      has_call: true,
      id: nextCall.id,
      resident_id: nextCall.resident_id,
      resident_name: nextCall.resident_name,
      phone: nextCall.phone,
      requested_by: nextCall.requested_by,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

module.exports = { staffRouter, publicApiRouter, ensureCallTables, getCallRelayToken };
