// Katarungang Pambarangay (RA 7160, Book III, Title I, Chapter 7) Official DILG Forms Generator
const router = require('express').Router();
const db = require('../db');
const u = require('../lib/util');
const docs = require('../lib/docs');

const KP_FORMS = {
  complaint: {
    code: 'KP Form No. 7',
    office: 'OFFICE OF THE LUPONG TAGAPAMAYAPA',
    hasCaption: true,
    en: { title: 'COMPLAINT', templateHints: ['KP Form No. 7', 'Complaint'] },
    ceb: { title: 'SUMBONG / COMPLAINT', templateHints: ['KP Form No. 7', 'Sumbong'] },
  },
  hearing: {
    code: 'KP Form No. 8',
    office: 'OFFICE OF THE LUPONG TAGAPAMAYAPA',
    hasCaption: false,
    en: { title: 'NOTICE OF HEARING\n(MEDIATION PROCEEDINGS)', templateHints: ['KP Form No. 8 — Notice of Hearing (English)', 'KP Form No. 8', 'Notice of Hearing (English)'] },
    ceb: { title: 'PAHIBALO SA HUSAY\n(MEDIATION PROCEEDINGS)', templateHints: ['KP Form No. 8 — Pahibalo sa Husay / Notice of Hearing (Bisaya)', 'Pahibalo sa Husay', 'Notice of Hearing (Bisaya)'] },
  },
  summons: {
    code: 'KP Form No. 9',
    office: 'OFFICE OF THE LUPONG TAGAPAMAYAPA',
    hasCaption: true,
    hasOfficersReturn: true,
    en: { title: 'S U M M O N S', templateHints: ['KP Form No. 9 — Summons (English)', 'KP Form No. 9', 'Summons (English)'] },
    ceb: { title: 'T A W A G / S U M M O N S', templateHints: ['KP Form No. 9 — Tawag / Summons (Bisaya)', 'Tawag / Summons (Bisaya)', 'Summons (Bisaya)'] },
  },
  pangkat_notice: {
    code: 'KP Form No. 10',
    office: 'DEPARTMENT OF THE INTERIOR AND LOCAL GOVERNMENT',
    hasCaption: false,
    en: { title: 'NOTICE FOR CONSTITUTION OF PANGKAT', templateHints: ['KP Form No. 10', 'Notice for Constitution of Pangkat'] },
    ceb: { title: 'PAHIBALO SA PAGPILI SA PANGKAT', templateHints: ['KP Form No. 10', 'Pahibalo sa Pagpili sa Pangkat'] },
  },
  pangkat_member: {
    code: 'KP Form No. 11',
    office: 'OFFICE OF THE LUPONG TAGAPAMAYAPA',
    hasCaption: true,
    en: { title: 'NOTICE TO CHOSEN PANGKAT MEMBER', templateHints: ['KP Form No. 11'] },
    ceb: { title: 'PAHIBALO NGADTO SA NAPILING MIYEMBRO SA PANGKAT', templateHints: ['KP Form No. 11'] },
  },
  conciliation_hearing: {
    code: 'KP Form No. 12',
    office: 'OFFICE OF THE LUPONG TAGAPAMAYAPA',
    hasCaption: false,
    en: { title: 'NOTICE OF HEARING\n(CONCILIATION PROCEEDING)', templateHints: ['KP Form No. 12'] },
    ceb: { title: 'PAHIBALO SA HUSAY\n(CONCILIATION PROCEEDING)', templateHints: ['KP Form No. 12'] },
  },
  subpoena: {
    code: 'KP Form No. 13',
    office: 'OFFICE OF THE LUPONG TAGAPAMAYAPA',
    hasCaption: true,
    en: { title: 'S U B P O E N A', templateHints: ['KP Form No. 13', 'Subpoena'] },
    ceb: { title: 'S U B P O E N A', templateHints: ['KP Form No. 13'] },
  },
  arbitration_agreement: {
    code: 'KP Form No. 14',
    office: 'OFFICE OF THE LUPONG TAGAPAMAYAPA',
    hasCaption: true,
    en: { title: 'AGREEMENT FOR ARBITRATION', templateHints: ['KP Form No. 14'] },
    ceb: { title: 'KASABUTAN SA ARBITRASYON (AGREEMENT FOR ARBITRATION)', templateHints: ['KP Form No. 14'] },
  },
  arbitration_award: {
    code: 'KP Form No. 15',
    office: 'OFFICE OF THE LUPONG TAGAPAMAYAPA',
    hasCaption: true,
    en: { title: 'ARBITRATION AWARD', templateHints: ['KP Form No. 15'] },
    ceb: { title: 'HUKOM SA ARBITRASYON (ARBITRATION AWARD)', templateHints: ['KP Form No. 15'] },
  },
  settlement: {
    code: 'KP Form No. 16',
    office: 'OFFICE OF THE LUPONG TAGAPAMAYAPA',
    hasCaption: true,
    en: { title: 'AMICABLE SETTLEMENT', templateHints: ['KP Form No. 16 — Amicable Settlement (English)', 'KP Form No. 16', 'Amicable Settlement (English)'] },
    ceb: { title: 'KASABUTAN SA PANAGHUSAY\n(AMICABLE SETTLEMENT)', templateHints: ['KP Form No. 16 — Kasabutan sa Panaghusay / Amicable Settlement (Bisaya)', 'Kasabutan sa Panaghusay', 'Amicable Settlement (Bisaya)'] },
  },
  repudiation: {
    code: 'KP Form No. 17',
    office: 'OFFICE OF THE LUPONG TAGAPAMAYAPA',
    hasCaption: true,
    en: { title: 'R E P U D I A T I O N', templateHints: ['KP Form No. 17'] },
    ceb: { title: 'PAGSALIKWAY SA KASABUTAN (REPUDIATION)', templateHints: ['KP Form No. 17'] },
  },
  failure_complainant: {
    code: 'KP Form No. 18',
    office: 'OFFICE OF THE LUPONG TAGAPAMAYAPA',
    hasCaption: true,
    en: { title: 'NOTICE OF HEARING\n(RE: FAILURE TO APPEAR)', templateHints: ['KP Form No. 18'] },
    ceb: { title: 'PAHIBALO SA HUSAY\n(RE: WALA PAG-ATUBANG SA NAGREKLAMO)', templateHints: ['KP Form No. 18'] },
  },
  failure_respondent: {
    code: 'KP Form No. 19',
    office: 'OFFICE OF THE LUPONG TAGAPAMAYAPA',
    hasCaption: true,
    en: { title: 'NOTICE OF HEARING\n(RE: FAILURE TO APPEAR)', templateHints: ['KP Form No. 19'] },
    ceb: { title: 'PAHIBALO SA HUSAY\n(RE: WALA PAG-ATUBANG SA GIREKLAMO)', templateHints: ['KP Form No. 19'] },
  },
  cfa: {
    code: 'KP Form No. 20',
    office: 'OFFICE OF THE LUPONG TAGAPAMAYAPA',
    hasCaption: true,
    en: { title: 'CERTIFICATION TO FILE ACTION', templateHints: ['KP Form No. 20 — Certification to File Action (English)', 'KP Form No. 20', 'Certification to File Action (English)'] },
    ceb: { title: 'SERTIPIKASYON SA PAGPASAKA OG KASO\n(CERTIFICATION TO FILE ACTION)', templateHints: ['KP Form No. 20 — Sertipikasyon sa Pagpasaka og Kaso / CFA (Bisaya)', 'Sertipikasyon sa Pagpasaka og Kaso', 'CFA (Bisaya)'] },
  },
  cfa_20a: {
    code: 'KP Form No. 20-A',
    office: 'OFFICE OF THE LUPONG TAGAPAMAYAPA',
    hasCaption: true,
    en: { title: 'CERTIFICATION TO FILE ACTION', templateHints: ['KP Form No. 20-A'] },
    ceb: { title: 'SERTIPIKASYON SA PAGPASAKA OG KASO (KP 20-A)', templateHints: ['KP Form No. 20-A'] },
  },
  cfa_20b: {
    code: 'KP Form No. 20-B',
    office: 'OFFICE OF THE LUPONG TAGAPAMAYAPA',
    hasCaption: true,
    en: { title: 'CERTIFICATION TO FILE ACTION', templateHints: ['KP Form No. 20-B'] },
    ceb: { title: 'SERTIPIKASYON SA PAGPASAKA OG KASO (KP 20-B)', templateHints: ['KP Form No. 20-B'] },
  },
  bar_action: {
    code: 'Revised KP Form No. 21',
    office: 'OFFICE OF THE LUPONG TAGAPAMAYAPA',
    hasCaption: true,
    en: { title: 'CERTIFICATION TO BAR ACTION', templateHints: ['KP Form No. 21'] },
    ceb: { title: 'SERTIPIKASYON SA PAGDILI SA PAGPASAKA OG KASO', templateHints: ['KP Form No. 21'] },
  },
  bar_counterclaim: {
    code: 'KP Form No. 22',
    office: 'OFFICE OF THE LUPONG TAGAPAMAYAPA',
    hasCaption: true,
    en: { title: 'CERTIFICATION TO BAR COUNTERCLAIM', templateHints: ['KP Form No. 22'] },
    ceb: { title: 'SERTIPIKASYON SA PAGDILI SA COUNTERCLAIM', templateHints: ['KP Form No. 22'] },
  },
  motion_execution: {
    code: 'KP Form No. 23',
    office: 'OFFICE OF THE LUPONG TAGAPAMAYAPA',
    hasCaption: true,
    en: { title: 'MOTION FOR EXECUTION', templateHints: ['KP Form No. 23'] },
    ceb: { title: 'MOSYON SA PAGPATUMAN (MOTION FOR EXECUTION)', templateHints: ['KP Form No. 23'] },
  },
  hearing_execution: {
    code: 'KP Form No. 24',
    office: 'OFFICE OF THE LUPONG TAGAPAMAYAPA',
    hasCaption: true,
    en: { title: 'NOTICE OF HEARING\n(RE: MOTION FOR EXECUTION)', templateHints: ['KP Form No. 24'] },
    ceb: { title: 'PAHIBALO SA HUSAY\n(RE: MOTION FOR EXECUTION)', templateHints: ['KP Form No. 24'] },
  },
  notice_execution: {
    code: 'KP Form No. 25',
    office: 'OFFICE OF THE LUPONG TAGAPAMAYAPA',
    hasCaption: true,
    en: { title: 'NOTICE OF EXECUTION', templateHints: ['KP Form No. 25'] },
    ceb: { title: 'PAHIBALO SA PAGPATUMAN (NOTICE OF EXECUTION)', templateHints: ['KP Form No. 25'] },
  },
};

const FORM_ALIASES = {
  kp7: 'complaint',
  kp8: 'hearing',
  kp9: 'summons',
  kp10: 'pangkat_notice',
  kp11: 'pangkat_member',
  kp12: 'conciliation_hearing',
  kp13: 'subpoena',
  kp14: 'arbitration_agreement',
  kp15: 'arbitration_award',
  kp16: 'settlement',
  kp17: 'repudiation',
  kp18: 'failure_complainant',
  kp19: 'failure_respondent',
  kp20: 'cfa',
  kp20a: 'cfa_20a',
  kp20b: 'cfa_20b',
  kp21: 'bar_action',
  kp22: 'bar_counterclaim',
  kp23: 'motion_execution',
  kp24: 'hearing_execution',
  kp25: 'notice_execution',
};

function dateParts(isoDate, lang = 'en') {
  const m = String(isoDate || u.today()).match(/^(\d{4})-(\d{2})-(\d{2})/);
  const monthsEn = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const monthsCeb = ['Enero', 'Pebrero', 'Marso', 'Abril', 'Mayo', 'Hunyo', 'Hulyo', 'Agosto', 'Setyembre', 'Oktubre', 'Nobyembre', 'Disyembre'];
  if (!m) return { day: '____', month: '__________', year: '20__' };
  const d = Number(m[3]);
  const suf = d % 10 === 1 && d !== 11 ? 'st' : d % 10 === 2 && d !== 12 ? 'nd' : d % 10 === 3 && d !== 13 ? 'rd' : 'th';
  const idx = Number(m[2]) - 1;
  return {
    day: lang === 'ceb' ? String(d) : `${d}${suf}`,
    month: (lang === 'ceb' ? monthsCeb : monthsEn)[idx] || m[2],
    year: m[1],
  };
}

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

router.get('/incidents/:id/kp/:form', u.requireStaff, async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const rawKey = String(req.params.form || '').toLowerCase();
  const formKey = FORM_ALIASES[rawKey] || rawKey;
  const baseForm = KP_FORMS[formKey];
  if (!id || !baseForm) return next();

  const inc = await db.one('SELECT * FROM incidents WHERE id=$1', [id]);
  if (!inc) return next();

  const lang = String(req.query.lang || 'en').toLowerCase() === 'ceb' ? 'ceb' : 'en';
  const variant = baseForm[lang];
  const form = {
    code: baseForm.code,
    office: baseForm.office,
    hasCaption: Boolean(baseForm.hasCaption),
    hasOfficersReturn: Boolean(baseForm.hasOfficersReturn),
    title: variant.title,
    subtitle: variant.title,
  };

  const settings = await u.getSettings();
  const issuedDate = /^\d{4}-\d{2}-\d{2}$/.test(req.query.issued_date || '') ? req.query.issued_date : u.today();
  const hearingDate = /^\d{4}-\d{2}-\d{2}$/.test(req.query.hearing_date || '') ? req.query.hearing_date : u.today();
  const hearingTime = String(req.query.hearing_time || '9:00 AM').trim().slice(0, 40);
  const witnessName = String(req.query.witness || '____________________________').trim().slice(0, 140);
  const pangkatMemberName = String(req.query.pangkat_member || '____________________________').trim().slice(0, 140);
  const defaultReason = lang === 'ceb'
    ? 'Walay nahitabong panaghusay o kasabutan sulod sa gitakdang panahon ubos sa RA 7160.'
    : 'No settlement or conciliation was reached within the prescribed period under RA 7160.';
  const cfaReason = String(req.query.cfa_reason || defaultReason).trim().slice(0, 500);

  const defaultLuponChairman = settings.lupon_chairman || settings.captain || '';
  const defaultLuponSecretary = settings.lupon_secretary || settings.secretary || '';
  const luponChairman = String(req.query.lupon_chairman || defaultLuponChairman).trim().slice(0, 120);
  const luponChairmanRole = String(
    req.query.lupon_chairman_role || (lang === 'ceb' ? 'Punong Barangay / Lupon Chairman' : 'Punong Barangay/Lupon Chairman')
  ).trim().slice(0, 120);
  const luponSecretary = String(req.query.lupon_secretary || defaultLuponSecretary).trim().slice(0, 120);

  const customTemplate = req.query.official === '1' ? null : await findEditableKpTemplate(variant.templateHints);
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
      date_issued: u.fmtDate(issuedDate),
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
    note: `${form.title.replace(/\n/g, ' ')}`,
    username: req.user.username,
  });
  await u.audit(req, 'printed', 'katarungang pambarangay', id, `${inc.case_no} — ${form.code} [${lang.toUpperCase()}]`);

  res.render('incidents/kp-print', {
    title: `${form.code} — ${inc.case_no}`,
    inc,
    formKey,
    form,
    allForms: KP_FORMS,
    lang,
    issuedDate,
    issuedParts: dateParts(issuedDate, lang),
    hearingDate,
    hearingParts: dateParts(hearingDate, lang),
    hearingTime,
    witnessName,
    pangkatMemberName,
    cfaReason,
    luponChairman,
    luponChairmanRole,
    luponSecretary,
    customTemplate,
    customBodyHtml,
    customLayout,
    leftOfficials,
  });
});

module.exports = router;