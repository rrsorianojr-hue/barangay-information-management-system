// Pages for residents who log in: request documents, permits, and physical Barangay ID card (digital e-ID with QR is always ready),
// file complaints/concerns (including anonymous/minor reports) and incident reports, see notifications and their own record (read-only).
const crypto = require('crypto');
const router = require('express').Router();
const db = require('../db');
const u = require('../lib/util');
const feedback = require('../lib/feedback');
const fields = require('../lib/resident-fields');
const { FEEDBACK_TYPES } = require('../lib/content');
const { pad, year } = require('../lib/docs');
const { portalSettings, canRequestTemplate } = require('../lib/service-availability');

const INCIDENT_TYPES = ['Complaint', 'Dispute', 'Noise / disturbance', 'Theft', 'Physical injury', 'Property damage', 'Domestic', 'Other'];

const DEFAULT_PORTAL_CONFIG = {
  layout: 'cards',
  accent: 'navy',
  welcome_note: '',
  show_stats_link: true,
  allow_requests: true,
  allow_complaints: true,
  allow_incidents: true,
  allow_eid_request: true,
  allowed_template_ids: null,
  visible_fields: [
    'birthdate', 'place_of_birth', 'sex', 'civil_status', 'citizenship', 'occupation',
    'sitio', 'address', 'household_no', 'family_head', 'phone', 'email',
  ],
  show_custom_fields: true,
  show_doc_history: true,
};

function getPortalConfig(settingsObj) {
  const saved = portalSettings(settingsObj);
  return {
    ...DEFAULT_PORTAL_CONFIG,
    ...saved,
    visible_fields: Array.isArray(saved.visible_fields) ? saved.visible_fields.map(String) : [...DEFAULT_PORTAL_CONFIG.visible_fields],
  };
}

async function myResident(req) {
  if (!req.user.resident_id) return null;
  return db.one(`SELECT r.*, h.household_no, s.name AS sitio, s.sitio_no,
      f.family_hh_no, f.family_letter,
      fh.first_name AS fh_first, fh.middle_name AS fh_middle, fh.last_name AS fh_last, fh.suffix AS fh_suffix
    FROM residents r
    LEFT JOIN households h ON h.id=r.household_id
    LEFT JOIN sitios s ON s.id=r.sitio_id
    LEFT JOIN families f ON f.id=r.family_id
    LEFT JOIN residents fh ON fh.id=f.head_resident_id
    WHERE r.id=$1`, [req.user.resident_id]);
}

const notVerified = (req, resident) => {
  if (resident && resident.status === 'active') return false;
  u.flash(req, 'danger', 'Your resident record must be verified by the barangay first.');
  return true;
};

// A printed ID card may be requested once. Another request is allowed only when the last one
// was rejected, or an administrator allowed a new one (for example, the card was lost).
async function idCardRequestState(resident) {
  const last = await db.one("SELECT status FROM requests WHERE resident_id=$1 AND kind='barangay_id' ORDER BY id DESC LIMIT 1", [resident.id]);
  const allowed = Boolean(fields.extraOf(resident)._id_reissue_allowed);
  const active = last && ['pending', 'approved', 'released'].includes(last.status);
  return { blocked: Boolean(active && !allowed), status: last ? last.status : null, allowed };
}

async function buildPortalEidCard(resident, settings, baseUrl) {
  if (!resident) return null;

  // Digital e-ID is automatically provisioned immediately for active residents (no request or signature needed)
  let idCode = resident.barangay_id_no;
  let idToken = resident.barangay_id_token;
  if (resident.status === 'active' && (!idCode || !idToken)) {
    try {
      await require('../lib/numbering').syncResidents([resident.id]);
      const fresh = await db.one('SELECT barangay_id_no, barangay_id_token FROM residents WHERE id=$1', [resident.id]);
      idCode = (fresh && fresh.barangay_id_no) || `BRGY-ID-${String(resident.id).padStart(6, '0')}`;
      idToken = (fresh && fresh.barangay_id_token) || crypto.randomBytes(16).toString('hex');
      await db.upd('residents', resident.id, { barangay_id_no: idCode, barangay_id_token: idToken });
    } catch (e) {
      idCode = idCode || `BRGY-ID-${String(resident.id).padStart(6, '0')}`;
    }
  } else if (!idCode) {
    idCode = `BRGY-ID-${String(resident.id).padStart(6, '0')}`;
  }

  const sig = u.signVerifyCode('resident', resident.id, idCode);
  const verifyUrl = `${baseUrl}/verify?no=${encodeURIComponent(idCode)}&sig=${encodeURIComponent(sig)}`;
  const qrSrc = await u.qrDataUrl(verifyUrl, { width: 240, margin: 1 });
  const extra = fields.extraOf(resident);

  const card = await idCardRequestState(resident);
  const validity = require('../lib/validity');
  let issuedDate = resident.id_issued_on;
  let validUntil = resident.id_valid_until;
  if (!issuedDate) {
    const idv = validity.idValidity(settings || {});
    issuedDate = u.today();
    validUntil = validity.addPeriod(issuedDate, idv.value, idv.unit);
    await db.q('UPDATE residents SET id_issued_on=$1, id_valid_until=$2 WHERE id=$3', [issuedDate, validUntil, resident.id]);
  }

  return {
    idCode,
    verifyUrl,
    qrSrc,
    secretCode: u.fmtSecret(sig),
    isActivated: resident.status === 'active',
    physicalRequested: Boolean(resident.e_id_requested),
    cardBlocked: card.blocked,
    cardStatus: card.status,
    photoId: resident.photo_id || null,
    lastName: (resident.last_name || '').toUpperCase(),
    firstName: (resident.first_name || '').toUpperCase(),
    middleName: (resident.middle_name || '').toUpperCase(),
    suffix: (resident.suffix || '').toUpperCase(),
    fullName: u.fullName(resident).toUpperCase(),
    birthdate: u.fmtDate(resident.birthdate).toUpperCase() || 'N/A',
    sex: (resident.sex || 'N/A').toUpperCase(),
    civilStatus: (resident.civil_status || 'N/A').toUpperCase(),
    citizenship: (resident.citizenship || 'FILIPINO').toUpperCase(),
    address: [
      resident.address,
      resident.sitio ? `Sitio ${resident.sitio}` : '',
      settings && settings.barangay ? `Brgy. ${settings.barangay}` : '',
      settings && settings.municipality,
      settings && settings.province,
    ].filter(Boolean).join(', ').toUpperCase(),
    householdNo: (resident.family_hh_no || resident.household_no || 'N/A').toUpperCase(),
    bloodType: (resident.blood_type || extra._blood_type || extra.blood_type || 'N/A').toUpperCase(),
    emergencyContact: require('../lib/emergency').contactLine(require('../lib/emergency').contactOf(extra, resident)) || 'Barangay Hall Hotline',
    contact: require('../lib/emergency').contactOf(extra, resident),
    issuedDate: u.fmtDate(issuedDate).toUpperCase(),
    validUntil: u.fmtDate(validUntil).toUpperCase(),
  };
}

async function submitTemplateRequest(req, resident, template, application) {
  const result = await db.transaction(async () => {
    await db.one('SELECT id FROM residents WHERE id=$1 FOR UPDATE', [resident.id]);
    const existing = await db.one(`SELECT id FROM requests WHERE resident_id=$1 AND template_id=$2
      AND coalesce(kind,'document')=$3 AND purpose=$4 AND status IN ('pending','approved') ORDER BY id DESC LIMIT 1`,
    [resident.id, template.id, application.kind, application.purpose]);
    if (existing) return { id: existing.id, duplicate: true };
    const row = await db.ins('requests', {
      resident_id: resident.id, template_id: template.id, ...application, status: 'pending',
    });
    await u.audit(req, 'requested', 'request', row.id, template.name);
    return row;
  });
  if (result.duplicate) {
    u.flash(req, 'info', `Request #${result.id} is already being handled. You can track it under My Requests.`);
    return;
  }
  try {
    await u.notifyResident(resident.id, `We received your request for ${template.name} (request no. ${result.id}). We will let you know when it is ready.`);
    u.flash(req, 'success', `Your request for ${template.name} was submitted.`);
  } catch {
    u.flash(req, 'warning', `Request #${result.id} was submitted. The confirmation could not be sent; you can track it here.`);
  }
}

router.get('/', async (req, res) => {
  const portalConfig = getPortalConfig(res.locals.settings);
  const resident = await myResident(req);
  const rid = resident ? resident.id : 0;
  const baseUrl = `${req.protocol}://${req.get('host')}`;

  const [requests, legacyPermits, notifications, allTemplates, concerns, incidents, issuedDocuments, activeFieldDefs, eidCard] = await Promise.all([
    db.q(`SELECT r.*, CASE WHEN r.kind='barangay_id' THEN 'Printed Barangay ID card'
        ELSE coalesce(d.template_name,p.type,t.name,'Unavailable template') END AS template_name,
        coalesce(d.amount,p.fee,t.fee,0) AS fee FROM requests r LEFT JOIN templates t ON t.id=r.template_id
      LEFT JOIN documents d ON d.id=r.document_id LEFT JOIN permits p ON p.id=r.permit_id
      WHERE r.resident_id=$1 ORDER BY r.id DESC`, [rid]),
    db.q('SELECT * FROM permits WHERE resident_id=$1 AND id NOT IN (SELECT permit_id FROM requests WHERE permit_id IS NOT NULL) ORDER BY id DESC', [rid]),
    db.q('SELECT * FROM notifications WHERE user_id=$1 ORDER BY id DESC LIMIT 30', [req.user.id]),
    db.q('SELECT id, name, category, fee, form_scope FROM templates WHERE active ORDER BY category, name'),
    db.q('SELECT tracking_no, type, subject, status, anonymous, created_at FROM feedback WHERE user_id=$1 ORDER BY id DESC', [req.user.id]),
    db.q('SELECT id, case_no, type, status, incident_date FROM incidents WHERE reported_by=$1 ORDER BY id DESC', [req.user.id]),
    portalConfig.show_doc_history
      ? db.q('SELECT id, control_no, template_name, purpose, issued_at FROM documents WHERE resident_id=$1 ORDER BY id DESC LIMIT 30', [rid])
      : Promise.resolve([]),
    portalConfig.show_custom_fields
      ? db.q('SELECT id, label, type, unit FROM resident_fields WHERE active=true ORDER BY group_name, sort, id')
      : Promise.resolve([]),
    buildPortalEidCard(resident, res.locals.settings, baseUrl),
  ]);

  const seenAt = ((await db.one('SELECT alerts_seen_at FROM users WHERE id=$1', [req.user.id])) || {}).alerts_seen_at;
  const mySitio = resident && resident.sitio_id ? String(resident.sitio_id) : '';
  const alerts = (await db.q('SELECT id, title, body_html, urgent, sitio_ids, created_at FROM portal_alerts ORDER BY id DESC LIMIT 40'))
    .filter((a) => !a.sitio_ids || String(a.sitio_ids).split(',').includes(mySitio))
    .map((a) => ({ ...a, isNew: !seenAt || new Date(a.created_at) > new Date(seenAt) }));

  const templates = allTemplates.filter((t) => canRequestTemplate(t, portalConfig));

  const customRecordFields = [];
  if (resident && portalConfig.show_custom_fields) {
    const extra = fields.extraOf(resident);
    for (const def of activeFieldDefs) {
      const val = extra[def.id];
      if (val === undefined || val === null || val === '' || (Array.isArray(val) && !val.length)) continue;
      const formatted = Array.isArray(val)
        ? val.join(', ')
        : (def.unit ? `${val} ${def.unit}` : String(val));
      customRecordFields.push({ label: def.label, value: formatted });
    }
    if (Array.isArray(extra._orgs) && extra._orgs.length) {
      const roles = extra._org_roles || {};
      const orgList = extra._orgs.map((org) => (roles[org] ? `${org} (${roles[org]})` : org)).join(', ');
      customRecordFields.push({ label: 'Organizations', value: orgList });
    }
  }

  const familyHead = resident && resident.fh_first
    ? u.fullName({ first_name: resident.fh_first, middle_name: resident.fh_middle, last_name: resident.fh_last, suffix: resident.fh_suffix })
    : null;

  res.render('portal', {
    officialRoles:resident && resident.status==='active' ? await db.q("SELECT data->>'position' AS position FROM content WHERE type='official' AND official_resident_id=$1",[resident.id]) : [],
    title: 'Resident portal',
    resident,
    familyHead,
    eidCard,
    requests,
    permits: legacyPermits,
    notifications,
    alerts,
    templates,
    concerns,
    incidents,
    issuedDocuments,
    customRecordFields,
    portalConfig,
    types: FEEDBACK_TYPES,
    incidentTypes: INCIDENT_TYPES,
    today: u.today(),
    tab: String(req.query.tab || ''),
    preselect: u.toInt(req.query.template || req.query.tpl) || 0,
  });
});

// Request printed PVC/laminated Barangay ID card pickup (Digital e-ID is already available automatically)
router.post('/request-eid', async (req, res) => {
  const resident = await myResident(req);
  if (notVerified(req, resident)) return res.redirect('/portal');

  await require('../lib/numbering').syncResidents([resident.id]);
  const numbered = await db.one('SELECT barangay_id_no FROM residents WHERE id=$1', [resident.id]);
  const idNo = (numbered && numbered.barangay_id_no) || `BRGY-ID-${String(resident.id).padStart(6, '0')}`;
  const token = resident.barangay_id_token || crypto.randomBytes(16).toString('hex');

  await db.upd('residents', resident.id, {
    barangay_id_no: idNo,
    barangay_id_token: token,
    e_id_requested: true,
  });

  const state = await idCardRequestState(resident);
  if (state.blocked) {
    u.flash(req, 'warning', `You already requested a printed ID card (${state.status}). If your card was lost, please ask the barangay office to allow a new request.`);
    return res.redirect('/portal?tab=id');
  }
  await db.ins('requests', {
    resident_id: resident.id,
    kind: 'barangay_id',
    purpose: `Official Printed Barangay ID Card (${idNo})${state.allowed ? ' - replacement' : ''}`,
  });
  if (state.allowed) {
    const ex = fields.extraOf(resident);
    delete ex._id_reissue_allowed;
    await db.q('UPDATE residents SET extra=$1 WHERE id=$2', [JSON.stringify(ex), resident.id]);
  }
  await u.audit(req, 'requested printed ID', 'resident', resident.id, idNo);
  await u.notifyResident(resident.id, `We received your request for a printed Barangay ID card (${idNo}). We will let you know when it is ready.`);
  u.flash(req, 'success', `Your request for a printed Barangay ID card (${idNo}) has been submitted.`);

  res.redirect('/portal?tab=id');
});

// Unified online request submission for certificates, clearances, and permits.
router.post('/requests', async (req, res) => {
  const portalConfig = getPortalConfig(res.locals.settings);
  if (!portalConfig.allow_requests) {
    u.flash(req, 'danger', 'Online document and permit requests are currently disabled by the barangay.');
    return res.redirect('/portal');
  }
  const resident = await myResident(req);
  if (notVerified(req, resident)) return res.redirect('/portal');

  const templateId = req.body.template_id;
  if (templateId === 'other') {
    // Handle "Other" document request
    const customTitle = u.clean(req.body.custom_title, 120);
    const customPurpose = u.clean(req.body.purpose, 500);
    if (!customTitle) {
      u.flash(req, 'danger', 'Please specify the document title.');
      return res.redirect('/portal?tab=request');
    }
    if (!customPurpose) {
      u.flash(req, 'danger', 'Please state the purpose of the document.');
      return res.redirect('/portal?tab=request');
    }
    await db.q(
      `INSERT INTO requests (resident_id, kind, template_id, purpose, status, created_at)
       VALUES ($1, 'document', NULL, $2, 'pending', now())`,
      [resident.id, customTitle + ' — ' + customPurpose]
    );
    u.flash(req, 'success', 'Your request for "' + customTitle + '" has been submitted. The barangay will review and classify it.');
    return res.redirect('/portal?tab=request');
  }

  const template = await db.one('SELECT * FROM templates WHERE id=$1 AND active', [u.toInt(templateId)]);
  if (!canRequestTemplate(template, portalConfig)) {
    u.flash(req, 'danger', 'That document or permit is not available for online portal requests.');
    return res.redirect('/portal?tab=request');
  }

  const isPermit = String(template.category || '').toLowerCase() === 'permit';
  if (!isPermit) {
    const purpose = u.clean(req.body.purpose);
    if (!purpose) {
      u.flash(req, 'danger', 'Please state the purpose of the document.');
      return res.redirect('/portal?tab=request');
    }
    await submitTemplateRequest(req, resident, template, { kind: 'document', purpose });
  } else {
    const address = u.clean(req.body.address);
    if (!address) {
      u.flash(req, 'danger', 'Please give the location for the permit.');
      return res.redirect('/portal?tab=request');
    }
    const businessName = u.clean(req.body.business_name);
    const details = u.clean(req.body.details || req.body.purpose);
    await submitTemplateRequest(req, resident, template, {
      kind: 'permit', purpose: [businessName, address, details].filter(Boolean).join(' — '),
      business_name: businessName, address, details,
    });
  }
  res.redirect('/portal?tab=request');
});

// Concerns, minor incidents/disturbances, custom categories, and anonymous/minor protected reports
router.post('/complaints', async (req, res) => {
  const portalConfig = getPortalConfig(res.locals.settings);
  if (!portalConfig.allow_complaints) {
    u.flash(req, 'danger', 'Online complaint submissions are currently disabled by the barangay.');
    return res.redirect('/portal');
  }
  try {
    const payload = { ...req.body };
    const selectedType = String(payload.type || '').trim();
    const customType = u.clean(payload.custom_type, 80);
    if (selectedType.toLowerCase() === 'other') {
      if (!customType) {
        u.flash(req, 'danger', 'Please specify the custom complaint or concern type.');
        return res.redirect('/portal?tab=complaint');
      }
      payload.type = customType;
      payload.custom_type = customType;
    }
    if (payload.anonymous_minor || payload.is_minor) {
      payload.anonymous = true;
      payload.subject = `[Minor / Protected] ${u.clean(payload.subject || 'Confidential Minor Report', 140)}`;
    }
    const no = await feedback.create(req, payload, { userId: req.user.id });
    u.flash(req, 'success', `Submitted. Your tracking number is ${no}.` + (payload.anonymous ? ' Barangay staff will not see your name.' : ''));
  } catch (e) {
    if (!(e instanceof u.UserError)) throw e;
    u.flash(req, 'danger', e.message);
  }
  res.redirect('/portal?tab=complaint');
});

// Formal Barangay Blotter incident reports (requires verified resident complainant; never anonymous)
router.post("/renew-document/:id", async (req, res) => {
  const resident = await myResident(req);
  if (notVerified(req, resident)) return res.redirect('/portal');
  const doc = await db.one('SELECT template_id, control_no, template_name FROM documents WHERE id=$1 AND resident_id=$2', [u.toInt(req.params.id), resident.id]);
  const template = doc?.template_id && await db.one('SELECT * FROM templates WHERE id=$1 AND active', [doc.template_id]);
  if (!canRequestTemplate(template, getPortalConfig(res.locals.settings)) || String(template.category).toLowerCase() === 'permit') {
    u.flash(req, 'warning', 'This document is not available for online renewal.');
    return res.redirect('/portal?tab=record');
  }
  await submitTemplateRequest(req, resident, template, { kind: 'document', purpose: `Renewal of ${doc.control_no || doc.template_name}` });
  res.redirect('/portal?tab=requests');
});
router.post('/incidents', async (req, res) => {
  const portalConfig = getPortalConfig(res.locals.settings);
  if (!portalConfig.allow_incidents) {
    u.flash(req, 'danger', 'Online incident reporting is currently disabled by the barangay.');
    return res.redirect('/portal');
  }
  const resident = await myResident(req);
  if (notVerified(req, resident)) return res.redirect('/portal?tab=incident');
  const b = req.body;
  if (!u.clean(b.details) || !u.clean(b.location)) {
    u.flash(req, 'danger', 'Please give the location and describe what happened.');
    return res.redirect('/portal?tab=incident');
  }

  const rawType = u.clean(b.custom_type || b.type, 80);
  const resolvedType = (String(b.type || '').trim().toLowerCase() === 'other' && u.clean(b.custom_type))
    ? u.clean(b.custom_type, 80)
    : (INCIDENT_TYPES.includes(b.type) ? b.type : (rawType || 'Other'));

  let inc = await db.ins('incidents', {
    type: resolvedType,
    complainant: resident ? u.fullName(resident) : (req.user.full_name || req.user.username),
    respondent: u.clean(b.respondent),
    location: u.clean(b.location),
    incident_date: /^\d{4}-\d{2}-\d{2}$/.test(b.incident_date || '') ? b.incident_date : null,
    incident_time: u.clean(b.incident_time),
    details: u.clean(b.details),
    status: 'reported',
    source: 'online',
    reported_by: req.user.id,
  });
  inc = await db.upd('incidents', inc.id, { case_no: `CASE-${year()}-${pad(inc.id)}` });
  await db.ins('incident_logs', {
    incident_id: inc.id,
    action: 'reported online',
    note: null,
    username: req.user.username,
  });
  await u.audit(req, 'reported', 'incident', inc.id, inc.case_no);
  u.flash(req, 'success', `Incident report ${inc.case_no} submitted. The barangay will review it and may contact you.`);
  res.redirect('/portal?tab=incident');
});

// The resident opened the alerts: everything up to now counts as seen.
router.post('/alerts/seen', async (req, res) => {
  await db.q('UPDATE users SET alerts_seen_at=now() WHERE id=$1', [req.user.id]);
  if (req.get('accept') && req.get('accept').includes('application/json')) return res.json({ ok: true });
  res.redirect('/portal?tab=alerts');
});

// The resident uploads a 2x2 / profile photo.
router.post('/photo', require('../lib/files').upload, async (req, res) => {
  const files = require('../lib/files');
  const resident = await myResident(req);
  if (!resident) { u.flash(req, 'danger', 'Your account is not linked to a resident record yet.'); return res.redirect('/portal'); }
  if (req.body.cancel) {
    if (resident.photo_pending_id) { await db.q('UPDATE residents SET photo_pending_id=NULL, photo_pending_at=NULL WHERE id=$1', [resident.id]); await files.remove(resident.photo_pending_id); }
    u.flash(req, 'success', 'Photo removed.');
    return res.redirect('/portal?tab=record#myPhoto');
  }
  const up = (req.files || []).find((f) => f.fieldname === 'photo');
  if (!up) { u.flash(req, 'danger', 'Choose a photo first.'); return res.redirect('/portal?tab=record#myPhoto'); }
  try {
    const id = await files.save(up, { kind: 'image', isPublic: false });
    if (resident.photo_pending_id) await files.remove(resident.photo_pending_id);
    await db.q('UPDATE residents SET photo_pending_id=$1, photo_pending_at=now() WHERE id=$2', [id, resident.id]);
    await u.audit(req, 'uploaded photo', 'resident', resident.id, 'waiting for approval');
    u.flash(req, 'success', 'Photo sent. The barangay will check it and use it on your record and Barangay ID.');
  } catch (e) {
    if (!(e instanceof u.UserError)) throw e;
    u.flash(req, 'danger', e.message);
  }
  res.redirect('/portal?tab=record#myPhoto');
});

// The resident's signature for their printed Barangay ID.
router.post('/signature', async (req, res) => {
  const files = require('../lib/files');
  const resident = await myResident(req);
  if (!resident) { u.flash(req, 'danger', 'Your account is not linked to a resident record yet.'); return res.redirect('/portal'); }
  if (req.body.cancel) {
    if (resident.signature_pending_id) { await db.q('UPDATE residents SET signature_pending_id=NULL WHERE id=$1', [resident.id]); await files.remove(resident.signature_pending_id); }
    u.flash(req, 'success', 'Signature removed.');
    return res.redirect('/portal?tab=record#mySignature');
  }
  try {
    const id = await require('../lib/signatures').saveDataUrl(req.body.signature_data, `signature-resident-${resident.id}.png`);
    if (resident.signature_pending_id) await files.remove(resident.signature_pending_id);
    await db.q('UPDATE residents SET signature_pending_id=$1 WHERE id=$2', [id, resident.id]);
    await u.audit(req, 'sent signature', 'resident', resident.id, 'waiting for approval');
    u.flash(req, 'success', 'Signature sent. The barangay will check it before printing it on your Barangay ID.');
  } catch (e) {
    if (!(e instanceof u.UserError)) throw e;
    u.flash(req, 'danger', e.message);
  }
  res.redirect('/portal?tab=record#mySignature');
});

router.post('/notifications/read', async (req, res) => {
  await db.q('UPDATE notifications SET is_read=true WHERE user_id=$1', [req.user.id]);
  res.redirect('/portal?tab=notifications');
});

module.exports = router;
