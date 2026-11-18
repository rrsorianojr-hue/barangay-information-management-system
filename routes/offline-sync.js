// Offline-First Field App: Bootstrap resource download & batch sync API
const express = require('express');
const router = express.Router();
const db = require('../db');
const u = require('../lib/util');
const fields = require('../lib/resident-fields');

// Helper matching lib/util.js canEditSitio rules: null = all sitios, array = restricted
function getAllowedSitioIds(user) {
  if (!user || user.role === 'resident') return [];
  if (user.role === 'admin' || user.sitio_ids == null) return null;
  const raw = String(user.sitio_ids).trim();
  if (!raw) return null;
  const ids = raw.split(',').map(Number).filter(Boolean);
  return ids.length ? ids : null;
}

// Ensure idempotency log table exists so retried offline syncs never duplicate records
async function ensureSyncTable() {
  await db.q(`
    CREATE TABLE IF NOT EXISTS offline_sync_receipts (
      client_uuid TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL,
      server_id INT,
      username TEXT,
      synced_at TIMESTAMPTZ DEFAULT now()
    )
  `);
}

// Render the dedicated Offline Field App workspace (cached by Service Worker for offline boot)
router.get('/offline-app', async (req, res) => {
  const settings = await u.getSettings();
  res.render('offline-app', {
    title: 'Offline Field App',
    settings,
  });
});

// 1. ONLINE BOOTSTRAP: Download Sitios, Resident Fields, Households & Residents for offline use
router.get('/api/offline/bootstrap', async (req, res) => {
  try {
    const allowedSitios = getAllowedSitioIds(req.user); // null = all sitios, array = restricted

    const sitios = allowedSitios === null
      ? await db.q('SELECT id, name, notes FROM sitios ORDER BY name')
      : (allowedSitios.length
          ? await db.q(`SELECT id, name, notes FROM sitios WHERE id IN (${allowedSitios.map(Number).join(',')}) ORDER BY name`)
          : []);

    const households = allowedSitios === null
      ? await db.q('SELECT id, household_no, address, purok, sitio_id, head_resident_id FROM households ORDER BY household_no LIMIT 5000')
      : (allowedSitios.length
          ? await db.q(`SELECT id, household_no, address, purok, sitio_id, head_resident_id FROM households WHERE sitio_id IN (${allowedSitios.map(Number).join(',')}) ORDER BY household_no LIMIT 5000`)
          : []);

    const residents = allowedSitios === null
      ? await db.q(`
          SELECT id, first_name, middle_name, last_name, suffix, birthdate, sex, civil_status,
                 citizenship, occupation, phone, email, address, purok, sitio_id, household_id,
                 relation_to_head, voter, is_pwd, is_4ps, status, remarks, extra, updated_at
          FROM residents WHERE status='active' ORDER BY last_name, first_name LIMIT 10000
        `)
      : (allowedSitios.length
          ? await db.q(`
              SELECT id, first_name, middle_name, last_name, suffix, birthdate, sex, civil_status,
                     citizenship, occupation, phone, email, address, purok, sitio_id, household_id,
                     relation_to_head, voter, is_pwd, is_4ps, status, remarks, extra, updated_at
              FROM residents WHERE status='active' AND sitio_id IN (${allowedSitios.map(Number).join(',')}) ORDER BY last_name, first_name LIMIT 10000
            `)
          : []);

    const customFields = await fields.active();
    const settings = await u.getSettings();

    res.json({
      ok: true,
      downloaded_at: new Date().toISOString(),
      barangay: {
        name: settings.barangay,
        municipality: settings.municipality,
        province: settings.province,
      },
      user: {
        id: req.user.id,
        username: req.user.username,
        full_name: req.user.full_name,
        role: req.user.role,
        allowed_sitios: allowedSitios,
      },
      sitios,
      households,
      residents,
      custom_fields: customFields,
    });
  } catch (err) {
    console.error('Offline bootstrap error:', err);
    res.status(500).json({ ok: false, error: err.message || 'Failed to export offline data.' });
  }
});

// 2. BATCH SYNC: Receive queued offline creations/updates when back online
router.post('/api/offline/sync', express.json({ limit: '5mb' }), async (req, res) => {
  try {
    await ensureSyncTable();
    const items = Array.isArray(req.body && req.body.items) ? req.body.items : [];
    if (!items.length) return res.json({ ok: true, results: [] });

    const results = [];

    for (const item of items) {
      const uuid = String(item.client_uuid || '').trim();
      const type = String(item.type || '').trim();
      const payload = item.payload || {};

      if (!uuid || !type) {
        results.push({ client_uuid: uuid, ok: false, error: 'Missing client_uuid or type' });
        continue;
      }

      // Check if this UUID was already synced earlier (prevents duplicates on flaky connections)
      const existingReceipt = await db.one('SELECT * FROM offline_sync_receipts WHERE client_uuid=$1', [uuid]);
      if (existingReceipt) {
        results.push({ client_uuid: uuid, ok: true, duplicate: true, server_id: existingReceipt.server_id });
        continue;
      }

      try {
        if (type === 'resident_create') {
          if (!u.canEditModule(req.user, 'residents')) throw new Error('No permission to add residents.');
          const sitioId = u.toInt(payload.sitio_id) || null;
          if (!u.canEditSitio(req.user, sitioId)) throw new Error('Sitio access denied.');

          const firstName = u.clean(payload.first_name);
          const lastName = u.clean(payload.last_name);
          if (!firstName || !lastName) throw new Error('First name and last name are required.');

          const extraObj = payload.extra && typeof payload.extra === 'object' ? payload.extra : {};
          const row = await db.ins('residents', {
            first_name: firstName,
            middle_name: u.clean(payload.middle_name),
            last_name: lastName,
            suffix: u.clean(payload.suffix),
            birthdate: /^\d{4}-\d{2}-\d{2}$/.test(payload.birthdate || '') ? payload.birthdate : null,
            sex: ['Male', 'Female'].includes(payload.sex) ? payload.sex : null,
            civil_status: u.clean(payload.civil_status),
            citizenship: u.clean(payload.citizenship) || 'Filipino',
            occupation: u.clean(payload.occupation),
            phone: u.clean(payload.phone),
            email: u.clean(payload.email),
            address: u.clean(payload.address),
            purok: u.clean(payload.purok),
            sitio_id: sitioId,
            household_id: u.toInt(payload.household_id) || null,
            relation_to_head: u.clean(payload.relation_to_head),
            voter: !!payload.voter,
            is_pwd: !!payload.is_pwd,
            is_4ps: !!payload.is_4ps,
            status: 'active',
            remarks: u.clean(payload.remarks),
            extra: Object.keys(extraObj).length ? JSON.stringify(extraObj) : null,
          });

          await db.ins('offline_sync_receipts', {
            client_uuid: uuid,
            entity_type: type,
            server_id: row.id,
            username: req.user.username,
          });
          await u.audit(req, 'synced offline', 'resident', row.id, `${u.fullName(row)} (field app)`);
          results.push({ client_uuid: uuid, ok: true, server_id: row.id });

        } else if (type === 'resident_update') {
          if (!u.canEditModule(req.user, 'residents')) throw new Error('No permission to update residents.');
          const resId = u.toInt(payload.id);
          const existing = resId ? await db.one('SELECT * FROM residents WHERE id=$1', [resId]) : null;
          if (!existing) throw new Error('Resident record not found on server.');
          if (!u.canEditSitio(req.user, existing.sitio_id)) throw new Error('Sitio access denied.');

          const updates = {
            first_name: u.clean(payload.first_name) || existing.first_name,
            middle_name: payload.middle_name !== undefined ? u.clean(payload.middle_name) : existing.middle_name,
            last_name: u.clean(payload.last_name) || existing.last_name,
            suffix: payload.suffix !== undefined ? u.clean(payload.suffix) : existing.suffix,
            birthdate: /^\d{4}-\d{2}-\d{2}$/.test(payload.birthdate || '') ? payload.birthdate : existing.birthdate,
            sex: ['Male', 'Female'].includes(payload.sex) ? payload.sex : existing.sex,
            civil_status: payload.civil_status !== undefined ? u.clean(payload.civil_status) : existing.civil_status,
            occupation: payload.occupation !== undefined ? u.clean(payload.occupation) : existing.occupation,
            phone: payload.phone !== undefined ? u.clean(payload.phone) : existing.phone,
            address: payload.address !== undefined ? u.clean(payload.address) : existing.address,
            sitio_id: payload.sitio_id !== undefined ? (u.toInt(payload.sitio_id) || null) : existing.sitio_id,
            voter: payload.voter !== undefined ? !!payload.voter : existing.voter,
            is_pwd: payload.is_pwd !== undefined ? !!payload.is_pwd : existing.is_pwd,
            is_4ps: payload.is_4ps !== undefined ? !!payload.is_4ps : existing.is_4ps,
            remarks: payload.remarks !== undefined ? u.clean(payload.remarks) : existing.remarks,
            updated_at: new Date(),
          };
          await db.upd('residents', resId, updates);
          await db.ins('offline_sync_receipts', {
            client_uuid: uuid,
            entity_type: type,
            server_id: resId,
            username: req.user.username,
          });
          await u.audit(req, 'synced offline update', 'resident', resId, `${updates.first_name} ${updates.last_name}`);
          results.push({ client_uuid: uuid, ok: true, server_id: resId });

        } else if (type === 'household_create') {
          if (!u.canEditModule(req.user, 'households')) throw new Error('No permission to add households.');
          const sitioId = u.toInt(payload.sitio_id) || null;
          if (!u.canEditSitio(req.user, sitioId)) throw new Error('Sitio access denied.');
          const hhNo = u.clean(payload.household_no) || `HH-${Date.now().toString().slice(-6)}`;
          const row = await db.ins('households', {
            household_no: hhNo,
            address: u.clean(payload.address),
            purok: u.clean(payload.purok),
            sitio_id: sitioId,
            notes: u.clean(payload.notes),
          });
          await db.ins('offline_sync_receipts', {
            client_uuid: uuid,
            entity_type: type,
            server_id: row.id,
            username: req.user.username,
          });
          await u.audit(req, 'synced offline', 'household', row.id, hhNo);
          results.push({ client_uuid: uuid, ok: true, server_id: row.id });

        } else if (type === 'incident_create') {
          if (!u.canEditModule(req.user, 'incidents')) throw new Error('No permission to record blotter/incidents.');
          const year = new Date().getFullYear();
          const countRow = await db.one('SELECT count(*)::int n FROM incidents');
          const caseNo = `KP-${year}-${String((countRow ? countRow.n : 0) + 1).padStart(4, '0')}`;
          const row = await db.ins('incidents', {
            case_no: caseNo,
            type: u.clean(payload.type) || 'Dispute / Complaint',
            complainant: u.clean(payload.complainant) || 'Walk-in / Field Complainant',
            respondent: u.clean(payload.respondent),
            location: u.clean(payload.location),
            incident_date: /^\d{4}-\d{2}-\d{2}$/.test(payload.incident_date || '') ? payload.incident_date : u.today(),
            incident_time: u.clean(payload.incident_time),
            details: u.clean(payload.details) || 'Encoded via Offline Field App',
            status: 'open',
            source: 'staff',
            created_by: req.user.id,
          });
          await db.ins('incident_logs', {
            incident_id: row.id,
            action: 'recorded (offline field sync)',
            note: 'Encoded offline by field staff and synced automatically',
            username: req.user.username,
          });
          await db.ins('offline_sync_receipts', {
            client_uuid: uuid,
            entity_type: type,
            server_id: row.id,
            username: req.user.username,
          });
          await u.audit(req, 'synced offline', 'incident', row.id, `${caseNo} — ${row.complainant}`);
          results.push({ client_uuid: uuid, ok: true, server_id: row.id });

        } else {
          results.push({ client_uuid: uuid, ok: false, error: `Unknown sync type: ${type}` });
        }
      } catch (itemErr) {
        results.push({ client_uuid: uuid, ok: false, error: itemErr.message });
      }
    }

    res.json({ ok: true, results });
  } catch (err) {
    console.error('Offline batch sync error:', err);
    res.status(500).json({ ok: false, error: err.message || 'Batch sync failed.' });
  }
});

module.exports = router;