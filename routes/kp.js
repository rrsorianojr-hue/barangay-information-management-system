// Katarungang Pambarangay (RA 7160, Book III, Title I, Chapter 7) Official Forms & CFA Generator
const router = require('express').Router();
const db = require('../db');
const u = require('../lib/util');
const docs = require('../lib/docs');

const KP_FORMS = {
  summons: {
    code: 'KP Form No. 9',
    en: {
      title: 'SUMMONS',
      subtitle: 'Office of the Lupong Tagapamayapa',
      templateHints: ['KP Form No. 9 — Summons (English)', 'KP Form No. 9', 'Summons (English)'],
    },
    ceb: {
      title: 'TAWAG / SUMMONS',
      subtitle: 'Buhatan sa Lupong Tagapamayapa',
      templateHints: ['KP Form No. 9 — Tawag / Summons (Bisaya)', 'Tawag / Summons (Bisaya)', 'Summons (Bisaya)'],
    },
  },
  hearing: {
    code: 'KP Form No. 8',
    en: {
      title: 'NOTICE OF HEARING (MEDIATION PROCEEDINGS)',
      subtitle: 'Office of the Lupong Tagapamayapa',
      templateHints: ['KP Form No. 8 — Notice of Hearing (English)', 'KP Form No. 8', 'Notice of Hearing (English)'],
    },
    ceb: {
      title: 'PAHIBALO SA HUSAY (MEDIATION PROCEEDINGS)',
      subtitle: 'Buhatan sa Lupong Tagapamayapa',
      templateHints: ['KP Form No. 8 — Pahibalo sa Husay / Notice of Hearing (Bisaya)', 'Pahibalo sa Husay', 'Notice of Hearing (Bisaya)'],
    },
  },
  settlement: {
    code: 'KP Form No. 16',
    en: {
      title: 'AMICABLE SETTLEMENT',
      subtitle: 'Office of the Lupong Tagapamayapa',
      templateHints: ['KP Form No. 16 — Amicable Settlement (English)', 'KP Form No. 16', 'Amicable Settlement (English)'],
    },
    ceb: {
      title: 'KASABUTAN SA PANAGHUSAY (AMICABLE SETTLEMENT)',
      subtitle: 'Buhatan sa Lupong Tagapamayapa',
      templateHints: ['KP Form No. 16 — Kasabutan sa Panaghusay / Amicable Settlement (Bisaya)', 'Kasabutan sa Panaghusay', 'Amicable Settlement (Bisaya)'],
    },
  },
  cfa: {
    code: 'KP Form No. 20 / 20-A',
    en: {
      title: 'CERTIFICATION TO FILE ACTION (CFA)',
      subtitle: 'Office of the Lupong Tagapamayapa',
      templateHints: ['KP Form No. 20 — Certification to File Action (English)', 'KP Form No. 20', 'Certification to File Action (English)'],
    },
    ceb: {
      title: 'SERTIPIKASYON SA PAGPASAKA OG KASO (CFA)',
      subtitle: 'Buhatan sa Lupong Tagapamayapa',
      templateHints: ['KP Form No. 20 — Sertipikasyon sa Pagpasaka og Kaso / CFA (Bisaya)', 'Sertipikasyon sa Pagpasaka og Kaso', 'CFA (Bisaya)'],
    },
  },
};

async function findEditableKpTemplate(hints) {
  for (const h of hints) {
    const exact = await db.one(
      "SELECT * FROM templates WHERE active AND lower(coalesce(category,'')) IN ('lupon','kp','katarungang pambarangay') AND lower(name)=lower($1)",
      [h]
    );
    if (exact) return exact;
  }
  for (const h of hints) {
    const partial = await db.one(
      "SELECT * FROM templates WHERE active AND lower(coalesce(category,'')) IN ('lupon','kp','katarungang pambarangay') AND name ILIKE $1 ORDER BY id LIMIT 1",
      ['%' + h + '%']
    );
    if (partial) return partial;
  }
  return null;
}

router.get('/incidents/:id/kp/:form', async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const formKey = String(req.params.form || '').toLowerCase();
  const baseForm = KP_FORMS[formKey];
  if (!id || !baseForm) return next();

  const inc = await db.one('SELECT * FROM incidents WHERE id=$1', [id]);
  if (!inc) return next();

  const lang = String(req.query.lang || 'en').toLowerCase() === 'ceb' ? 'ceb' : 'en';
  const variant = baseForm[lang];
  const form = {
    code: baseForm.code,
    title: variant.title,
    subtitle: variant.subtitle,
  };

  const settings = await u.getSettings();
  const hearingDate = /^\d{4}-\d{2}-\d{2}$/.test(req.query.hearing_date || '') ? req.query.hearing_date : u.today();
  const hearingTime = String(req.query.hearing_time || '9:00 AM').trim().slice(0, 40);
  const defaultReason = lang === 'ceb'
    ? 'Walay nahitabong panaghusay o kasabutan sulod sa gitakdang panahon ubos sa RA 7160.'
    : 'No settlement or conciliation was reached within the prescribed period under RA 7160.';
  const cfaReason = String(req.query.cfa_reason || defaultReason).trim().slice(0, 500);

  const defaultLuponChairman = settings.lupon_chairman || settings.captain || '';
  const defaultLuponSecretary = settings.lupon_secretary || settings.secretary || '';
  const luponChairman = String(req.query.lupon_chairman || defaultLuponChairman).trim().slice(0, 120);
  const luponChairmanRole = String(
    req.query.lupon_chairman_role || (lang === 'ceb' ? 'Lupon Chairman / Tigdumala sa Husay' : 'Lupon Chairman / Presiding Officer')
  ).trim().slice(0, 120);
  const luponSecretary = String(req.query.lupon_secretary || defaultLuponSecretary).trim().slice(0, 120);

  // Check if an admin created/edited a matching template under Templates -> Lupon / KP Forms
  const customTemplate = await findEditableKpTemplate(variant.templateHints);
  let customBodyHtml = null;
  let customLayout = null;
  let leftOfficials = [];

  if (customTemplate) {
    customLayout = docs.layoutOf(customTemplate);
    leftOfficials = await docs.leftOfficials(customLayout, settings);
    const defaultResolution = lang === 'ceb'
      ? '1. Ang duha ka partido nagkauyon sa pagmintinar sa kalinaw, kahapsay, ug maayong panag-uban sa barangay.\n2. Ang duha ka partido mosaad sa matinud-anon nga pagtuman sa mga kondisyon nga nasabutan atol sa husay.'
      : '1. Both parties mutually agree to maintain peace, order, and harmonious relations in the barangay.\n2. Both parties agree to comply faithfully with the terms agreed upon during mediation.';

    customBodyHtml = u.fill(customTemplate.body, {
      barangay: settings.barangay,
      municipality: settings.municipality,
      province: settings.province,
      captain: settings.captain,
      secretary: settings.secretary,
      treasurer: settings.treasurer,
      lupon_chairman: luponChairman,
      lupon_secretary: luponSecretary,
      date_issued: u.fmtDate(u.today()),
      case_no: inc.case_no,
      complainant: inc.complainant,
      respondent: inc.respondent || 'Respondent',
      respondent_address: inc.location || `Barangay ${settings.barangay}, ${settings.municipality}`,
      incident_type: inc.type,
      incident_date: u.fmtDate(inc.incident_date),
      hearing_date: u.fmtDate(hearingDate),
      hearing_time: hearingTime,
      resolution: inc.resolution || defaultResolution,
      cfa_reason: cfaReason,
    });
  }

  await db.ins('incident_logs', {
    incident_id: id,
    action: `generated ${form.code} (${lang === 'ceb' ? 'Bisaya' : 'English'})`,
    note: `${form.title}${formKey === 'summons' || formKey === 'hearing' ? ` (Hearing: ${u.fmtDate(hearingDate)} at ${hearingTime})` : ''}`,
    username: req.user.username,
  });
  await u.audit(req, 'printed', 'katarungang pambarangay', id, `${inc.case_no} — ${form.code} [${lang.toUpperCase()}] (${form.title})`);

  res.render('incidents/kp-print', {
    title: `${form.code} — ${inc.case_no}`,
    inc,
    formKey,
    form,
    lang,
    hearingDate,
    hearingTime,
    cfaReason,
    luponChairman,
    luponChairmanRole,
    luponSecretary,
    customTemplate,
    customBodyHtml,
    customLayout,
    leftOfficials,
    issuedDate: u.today(),
  });
});

module.exports = router;