// Confidential Health & Disease Case Registry — Sitio-Locked & RA 10173 / RA 11332 Compliant
const express = require('express');
const router = express.Router();
const db = require('../db');
const u = require('../lib/util');
const ai = require('../lib/ai');

const CASE_TYPES = [
  'Dengue',
  'Tuberculosis (TB)',
  'Leptospirosis',
  'Measles / Rubella',
  'Acute Gastroenteritis / Cholera',
  'Animal Bite / Rabies Exposure',
  'Influenza-like Illness / COVID-19',
  'High-Risk Pregnancy / Maternal',
  'Severe Malnutrition (Child)',
  'Other Notifiable Disease',
];

const CASE_STATUSES = ['monitoring', 'under treatment', 'recovered', 'referred', 'deceased'];

let healthTableReady = false;
async function ensureHealthTable() {
  if (healthTableReady) return;
  await db.q(`
    CREATE TABLE IF NOT EXISTS health_cases (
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
    )
  `);
  healthTableReady = true;
}

function getUserAllowedSitios(user) {
  if (!user || user.role === 'admin') return null; // Admin has full barangay-wide access
  if (typeof u.allowedSitios === 'function') return u.allowedSitios(user);
  if (Array.isArray(user.sitio_ids) && user.sitio_ids.length) return user.sitio_ids.map(Number).filter(Boolean);
  if (user.sitio_id) return [Number(user.sitio_id)];
  return null;
}

// Strict access guard: only Admin or BHW/Health Focal Person explicitly granted 'health'
router.use(async (req, res, next) => {
  if (!u.canAccessSensitiveModule(req.user, 'health')) {
    return res.status(403).render('error', {
      title: 'Restricted Health Records',
      message: 'Access to confidential health and disease cases is restricted to authorized Barangay Health Workers (BHW) and Administrators under RA 10173 (Data Privacy Act).',
    });
  }
  await ensureHealthTable();
  next();
});

router.get('/health', async (req, res) => {
  const allowedSitios = getUserAllowedSitios(req.user);
  const status = CASE_STATUSES.includes(req.query.status) ? req.query.status : '';
  const disease = String(req.query.disease || '').trim();
  const requestedSitioId = u.toInt(req.query.sitio) || 0;
  const search = String(req.query.q || '').trim();

  // Enforce Sitio lock: non-admin BHWs can only view their assigned Sitio(s)
  let effectiveSitioFilter = null;
  if (allowedSitios) {
    effectiveSitioFilter = requestedSitioId && allowedSitios.includes(requestedSitioId)
      ? [requestedSitioId]
      : allowedSitios;
  } else if (requestedSitioId) {
    effectiveSitioFilter = [requestedSitioId];
  }

  const [rows, sitios, summary, residents] = await Promise.all([
    db.q(
      `SELECT hc.*, r.first_name, r.middle_name, r.last_name, r.suffix, r.birthdate, r.sex,
              coalesce(s.name, s2.name) AS sitio_name, u1.username AS recorded_by_name
       FROM health_cases hc
       LEFT JOIN residents r ON r.id = hc.resident_id
       LEFT JOIN sitios s ON s.id = hc.sitio_id
       LEFT JOIN sitios s2 ON s2.id = r.sitio_id
       LEFT JOIN users u1 ON u1.id = hc.recorded_by
       WHERE ($1 = '' OR hc.status = $1)
         AND ($2 = '' OR hc.disease_type = $2)
         AND ($3::int[] IS NULL OR coalesce(hc.sitio_id, r.sitio_id) = ANY($3::int[]))
         AND ($4 = '' OR coalesce(hc.patient_name, '') ILIKE '%'||$4||'%'
              OR (coalesce(r.first_name,'')||' '||coalesce(r.last_name,'')) ILIKE '%'||$4||'%')
       ORDER BY (hc.status IN ('monitoring', 'under treatment')) DESC, hc.date_reported DESC, hc.id DESC
       LIMIT 300`,
      [status, disease, effectiveSitioFilter, search]
    ),
    allowedSitios
      ? db.q('SELECT id, name FROM sitios WHERE id = ANY($1::int[]) ORDER BY name', [allowedSitios])
      : db.q('SELECT id, name FROM sitios ORDER BY name'),
    db.q(
      `SELECT hc.disease_type, count(*)::int AS total,
              count(*) FILTER (WHERE hc.status IN ('monitoring', 'under treatment'))::int AS active
       FROM health_cases hc
       LEFT JOIN residents r ON r.id = hc.resident_id
       WHERE ($1::int[] IS NULL OR coalesce(hc.sitio_id, r.sitio_id) = ANY($1::int[]))
       GROUP BY hc.disease_type ORDER BY active DESC, total DESC`,
      [allowedSitios]
    ),
    db.q(
      `SELECT id, first_name, middle_name, last_name, suffix, sitio_id
       FROM residents
       WHERE status='active' AND ($1::int[] IS NULL OR sitio_id = ANY($1::int[]))
       ORDER BY last_name, first_name LIMIT 5000`,
      [allowedSitios]
    ),
  ]);

  await u.audit(req, 'viewed', 'health registry', null, `Filtered health cases (${rows.length} shown${allowedSitios ? ', Sitio-locked' : ''})`);

  res.render('health/list', {
    title: 'Confidential Health & Disease Cases',
    rows,
    sitios,
    summary,
    residents,
    caseTypes: CASE_TYPES,
    caseStatuses: CASE_STATUSES,
    status,
    disease,
    sitioId: requestedSitioId,
    allowedSitios,
    search,
    today: u.today(),
    canDelete: req.user.role === 'admin',
  });
});

router.post('/health', async (req, res) => {
  const allowedSitios = getUserAllowedSitios(req.user);
  const b = req.body;
  const residentId = u.toInt(b.resident_id) || null;
  const resident = residentId ? await db.one('SELECT * FROM residents WHERE id=$1', [residentId]) : null;
  const patientName = resident ? u.fullName(resident) : (u.clean(b.patient_name) || '').slice(0, 140);
  const rawDisease = CASE_TYPES.includes(b.disease_type) ? b.disease_type : u.clean(b.disease_type);
  const diseaseType = rawDisease ? rawDisease.slice(0, 120) : '';
  let targetSitioId = u.toInt(b.sitio_id) || (resident && resident.sitio_id) || null;

  if (!targetSitioId && allowedSitios && allowedSitios.length === 1) {
    targetSitioId = allowedSitios[0];
  }

  if (!patientName || !diseaseType) {
    u.flash(req, 'danger', 'Please select a resident (or enter a patient name) and choose the disease/health condition.');
    return res.redirect('/health');
  }
  if (allowedSitios && (!targetSitioId || !allowedSitios.includes(targetSitioId))) {
    u.flash(req, 'danger', u.SITIO_DENIED || 'You may only record health cases within your assigned Sitio.');
    return res.redirect('/health');
  }
  if (targetSitioId && !u.canEditSitio(req.user, targetSitioId)) {
    u.flash(req, 'danger', u.SITIO_DENIED);
    return res.redirect('/health');
  }

  const row = await db.ins('health_cases', {
    resident_id: resident ? resident.id : null,
    patient_name: patientName,
    sitio_id: targetSitioId,
    disease_type: diseaseType,
    date_reported: /^\d{4}-\d{2}-\d{2}$/.test(b.date_reported || '') ? b.date_reported : u.today(),
    status: CASE_STATUSES.includes(b.status) ? b.status : 'monitoring',
    symptoms_notes: u.clean(b.symptoms_notes),
    action_taken: u.clean(b.action_taken),
    referred_to: u.clean(b.referred_to),
    recorded_by: req.user.id,
  });

  await u.audit(req, 'logged', 'health case', row.id, `${diseaseType} case #${row.id} (confidential)`);
  u.flash(req, 'success', 'Confidential health case recorded.');
  res.redirect('/health');
});

router.post('/health/:id/update', async (req, res) => {
  const allowedSitios = getUserAllowedSitios(req.user);
  const id = u.toInt(req.params.id);
  const existing = await db.one('SELECT * FROM health_cases WHERE id=$1', [id]);
  if (!existing) {
    u.flash(req, 'danger', 'Health case not found.');
    return res.redirect('/health');
  }
  if (allowedSitios && (!existing.sitio_id || !allowedSitios.includes(Number(existing.sitio_id)))) {
    u.flash(req, 'danger', u.SITIO_DENIED || 'You may only update health cases within your assigned Sitio.');
    return res.redirect('/health');
  }
  if (existing.sitio_id && !u.canEditSitio(req.user, existing.sitio_id)) {
    u.flash(req, 'danger', u.SITIO_DENIED);
    return res.redirect('/health');
  }

  const status = CASE_STATUSES.includes(req.body.status) ? req.body.status : existing.status;
  await db.upd('health_cases', id, {
    status,
    action_taken: u.clean(req.body.action_taken),
    referred_to: u.clean(req.body.referred_to),
    symptoms_notes: u.clean(req.body.symptoms_notes),
    updated_at: new Date(),
  });
  await u.audit(req, 'updated', 'health case', id, `Status: ${existing.status} → ${status}`);
  u.flash(req, 'success', 'Health case updated.');
  res.redirect('/health');
});

router.post('/health/:id/delete', u.requireAdmin, async (req, res) => {
  const id = u.toInt(req.params.id);
  const existing = await db.one('SELECT id, disease_type FROM health_cases WHERE id=$1', [id]);
  if (existing) {
    await db.q('DELETE FROM health_cases WHERE id=$1', [id]);
    await u.audit(req, 'deleted', 'health case', id, `Deleted confidential ${existing.disease_type} case #${id}`);
    u.flash(req, 'success', 'Health case deleted.');
  }
  res.redirect('/health');
});

router.post('/health/ai-suggest', express.json(), async (req, res) => {
  try {
    const result = await ai.suggestFieldValue({
      moduleName: 'Confidential Barangay Health & Disease Surveillance',
      ...(req.body || {}),
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(err instanceof u.UserError ? 400 : 500).json({
      ok: false,
      error: err.message || 'Could not generate health field suggestion.',
    });
  }
});

module.exports = router;