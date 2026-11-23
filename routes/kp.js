// Katarungang Pambarangay (KP) Official Forms Generator (KP Forms 1 to 25, including 20-A & 20-B)
// Based on the official DILG Katarungang Pambarangay Forms manual.
const router = require('express').Router();
const db = require('../db');
const u = require('../lib/util');

const KP_ADMIN_FORMS = {
  'kp-1': {
    code: 'KP Form No. 1',
    title: 'Notice to Constitute the Lupon',
    subtitle: 'Posting notice of 25 proposed Lupong Tagapamayapa members',
    icon: 'fa-bullhorn',
  },
  'kp-2': {
    code: 'KP Form No. 2',
    title: 'Appointment (Lupon Member)',
    subtitle: 'Official appointment letter signed by Punong Barangay & attested by Secretary',
    icon: 'fa-award',
  },
  'kp-3': {
    code: 'KP Form No. 3',
    title: 'Notice of Appointment',
    subtitle: 'Notice to appointee to take oath of office before the Punong Barangay',
    icon: 'fa-envelope-open-text',
  },
  'kp-4': {
    code: 'KP Form No. 4',
    title: 'List of Appointed Lupon Members',
    subtitle: 'Public posting list of up to 20 duly appointed Lupong Tagapamayapa members',
    icon: 'fa-list-ol',
  },
  'kp-5': {
    code: 'KP Form No. 5',
    title: 'Oath of Office',
    subtitle: 'Sworn oath / affirmation of appointed Lupong Tagapamayapa member',
    icon: 'fa-hand-holding-heart',
  },
  'kp-6': {
    code: 'KP Form No. 6',
    title: 'Withdrawal of Appointment',
    subtitle: 'Withdrawal of Lupon membership with ground/s and Conforme signatures',
    icon: 'fa-user-xmark',
  },
};

const KP_CASE_FORMS = {
  'kp-7': {
    code: 'KP Form No. 7',
    title: 'Complaint',
    group: 'Filing & Summons',
    subtitle: 'Official Katarungang Pambarangay complaint form',
  },
  'kp-8': {
    code: 'KP Form No. 8',
    title: 'Notice of Hearing (Mediation Proceedings)',
    group: 'Filing & Summons',
    subtitle: 'Notice to complainant/s for mediation hearing before Punong Barangay',
  },
  'kp-9': {
    code: 'KP Form No. 9',
    title: 'Summons (with Officer’s Return)',
    group: 'Filing & Summons',
    subtitle: 'Summons to respondent/s + Page 2 Officer’s Return of Service',
  },
  'kp-10': {
    code: 'KP Form No. 10',
    title: 'Notice for Constitution of Pangkat',
    group: 'Pangkat & Conciliation',
    subtitle: 'Notice to parties to constitute Pangkat ng Tagapagkasundo',
  },
  'kp-11': {
    code: 'KP Form No. 11',
    title: 'Notice to Chosen Pangkat Member',
    group: 'Pangkat & Conciliation',
    subtitle: 'Official notice to chosen member of Pangkat ng Tagapagkasundo',
  },
  'kp-12': {
    code: 'KP Form No. 12',
    title: 'Notice of Hearing (Conciliation Proceeding)',
    group: 'Pangkat & Conciliation',
    subtitle: 'Notice to complainant/s and respondent/s for Pangkat conciliation hearing',
  },
  'kp-13': {
    code: 'KP Form No. 13',
    title: 'Subpoena',
    group: 'Pangkat & Conciliation',
    subtitle: 'Subpoena commanding witness/es to appear and testify at hearing',
  },
  'kp-14': {
    code: 'KP Form No. 14',
    title: 'Agreement for Arbitration',
    group: 'Arbitration & Settlement',
    subtitle: 'Written agreement submitting dispute to Punong Barangay / Pangkat arbitration',
  },
  'kp-15': {
    code: 'KP Form No. 15',
    title: 'Arbitration Award',
    group: 'Arbitration & Settlement',
    subtitle: 'Official Arbitration Award decision & attestation',
  },
  'kp-16': {
    code: 'KP Form No. 16',
    title: 'Amicable Settlement',
    group: 'Arbitration & Settlement',
    subtitle: 'Binding written terms of amicable settlement & attestation',
  },
  'kp-17': {
    code: 'KP Form No. 17',
    title: 'Repudiation',
    group: 'Arbitration & Settlement',
    subtitle: 'Sworn repudiation of settlement/arbitration on ground of fraud, violence, or intimidation',
  },
  'kp-18': {
    code: 'KP Form No. 18',
    title: 'Notice of Hearing (Re: Failure to Appear — Complainant)',
    group: 'Non-Appearance & Certifications',
    subtitle: 'Show-cause notice to complainant for willful failure to appear',
  },
  'kp-19': {
    code: 'KP Form No. 19',
    title: 'Notice of Hearing (Re: Failure to Appear — Respondent)',
    group: 'Non-Appearance & Certifications',
    subtitle: 'Show-cause notice to respondent for willful failure to appear',
  },
  'kp-20': {
    code: 'KP Form No. 20',
    title: 'Certification to File Action (Repudiated Settlement)',
    group: 'Non-Appearance & Certifications',
    subtitle: 'CFA issued after sworn repudiation of amicable settlement / arbitration agreement',
  },
  'kp-20a': {
    code: 'KP Form No. 20-A',
    title: 'Certification to File Action (Failed Mediation & Pangkat Conciliation)',
    group: 'Non-Appearance & Certifications',
    subtitle: 'CFA issued by Pangkat Chairman & Secretary when mediation and conciliation both failed',
  },
  'kp-20b': {
    code: 'KP Form No. 20-B',
    title: 'Certification to File Action (Respondent Willful Failure to Appear)',
    group: 'Non-Appearance & Certifications',
    subtitle: 'CFA issued when respondent willfully failed/refused to appear before the Pangkat',
  },
  'kp-21': {
    code: 'Revised KP Form No. 21',
    title: 'Certification to Bar Action',
    group: 'Non-Appearance & Certifications',
    subtitle: 'Bars complainant from filing action in court due to willful failure to appear',
  },
  'kp-22': {
    code: 'KP Form No. 22',
    title: 'Certification to Bar Counterclaim',
    group: 'Non-Appearance & Certifications',
    subtitle: 'Bars respondent from filing counterclaim in court due to willful failure to appear',
  },
  'kp-23': {
    code: 'KP Form No. 23',
    title: 'Motion for Execution',
    group: 'Execution of Settlement / Award',
    subtitle: 'Motion requesting writ of execution after lapse of 10-day repudiation period',
  },
  'kp-24': {
    code: 'KP Form No. 24',
    title: 'Notice of Hearing (Re: Motion for Execution)',
    group: 'Execution of Settlement / Award',
    subtitle: 'Notice to parties for hearing on Motion for Execution',
  },
  'kp-25': {
    code: 'KP Form No. 25',
    title: 'Notice of Execution',
    group: 'Execution of Settlement / Award',
    subtitle: 'Official notice of execution after 5-day non-compliance period',
  },
};

function formatLongDateParts(dateStr) {
  const clean = String(dateStr || '').trim();
  const d = /^\d{4}-\d{2}-\d{2}$/.test(clean) ? new Date(clean + 'T00:00:00') : new Date();
  if (Number.isNaN(d.getTime())) {
    return { dayOrdinal: '____', month: '____________', yearShort: '____', full: '____________________' };
  }
  const day = d.getDate();
  const mod100 = day % 100;
  let suffix = 'th';
  if (mod100 < 11 || mod100 > 13) {
    if (day % 10 === 1) suffix = 'st';
    else if (day % 10 === 2) suffix = 'nd';
    else if (day % 10 === 3) suffix = 'rd';
  }
  const months = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];
  const month = months[d.getMonth()];
  const yearFull = String(d.getFullYear());
  const yearShort = yearFull.slice(-2);
  return {
    dayOrdinal: `${day}${suffix}`,
    month,
    yearShort,
    yearFull,
    full: `${month} ${day}, ${yearFull}`,
  };
}

function formatTime12(timeStr) {
  const clean = String(timeStr || '').trim();
  if (!clean) return { clock: '______', period: 'morning/afternoon' };
  const m = clean.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return { clock: clean, period: 'morning/afternoon' };
  let h = parseInt(m[1], 10);
  const min = m[2];
  const period = h >= 12 ? 'afternoon' : 'morning';
  if (h === 0) h = 12;
  else if (h > 12) h -= 12;
  return { clock: `${h}:${min}`, period };
}

// Signatory names typed on a KP form are remembered for the whole barangay.
const SIG_KEYS = ['captain', 'secretary', 'lupon_secretary', 'pangkat_chairman', 'pangkat_secretary'];
function kpSignatories(settings) {
  try {
    const o = JSON.parse((settings && settings.kp_signatories) || '{}');
    return o && typeof o === 'object' ? o : {};
  } catch (e) {
    return {};
  }
}

router.post('/barangay-forms/kp-signatories', require('express').json(), async (req, res) => {
  const key = String((req.body && req.body.key) || '');
  if (!SIG_KEYS.includes(key)) return res.status(400).json({ ok: false, error: 'Unknown signatory.' });
  const settings = await u.getSettings();
  const sigs = kpSignatories(settings);
  sigs[key] = String(req.body.value || '').trim().slice(0, 120);
  await db.q("INSERT INTO settings (key, value) VALUES ('kp_signatories', $1) ON CONFLICT (key) DO UPDATE SET value=$1", [JSON.stringify(sigs)]);
  if (u.clearSettingsCache) u.clearSettingsCache();
  await u.audit(req, 'updated', 'kp signatory', null, `${key}: ${sigs[key]}`);
  res.json({ ok: true });
});

function defaultDatePlusDays(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

// ============================================================================
// BARANGAY FORMS TAB (/barangay-forms) — KP Forms 1 to 6 (Lupon Administration)
// ============================================================================
router.get('/barangay-forms', async (req, res) => {
  const settings = await u.getSettings();
  const residents = await db.q(
    "SELECT id, first_name, middle_name, last_name, suffix, address FROM residents WHERE status='active' ORDER BY last_name, first_name LIMIT 2000"
  );
  res.render('barangay-forms/index', {
    title: 'Barangay Forms (KP Forms 1–6)',
    adminForms: KP_ADMIN_FORMS,
    caseForms: KP_CASE_FORMS,
    settings,
    residents,
    today: u.today(),
  });
});

router.get('/barangay-forms/kp/:formKey', async (req, res, next) => {
  const formKey = String(req.params.formKey || '').toLowerCase();
  const meta = KP_ADMIN_FORMS[formKey];
  if (!meta) return next();

  const settings = await u.getSettings();
  const q = req.query;
  const issueDate = q.issue_date || u.today();
  const targetDate = q.target_date || defaultDatePlusDays(15);

  const membersRaw = Array.isArray(q.members)
    ? q.members
    : typeof q.members === 'string'
      ? q.members.split('\n')
      : [];
  const members = membersRaw.map((x) => String(x || '').trim()).filter(Boolean);

  const data = {
    issueDate,
    issueParts: formatLongDateParts(issueDate),
    targetDate,
    targetParts: formatLongDateParts(targetDate),
    appointeeName: String(q.appointee_name || '').trim(),
    appointeeAddress: String(q.appointee_address || '').trim(),
    members,
    groundType: String(q.ground_type || '').trim(), // 'incapacity' | 'unsuitability'
    groundDetails: String(q.ground_details || '').trim(),
    conformeNames: (typeof q.conforme_names === 'string' ? q.conforme_names.split('\n') : [])
      .map((x) => String(x || '').trim())
      .filter(Boolean),
    captainName: String(q.captain_name || settings.captain || '').trim(),
    secretaryName: String(q.secretary_name || settings.secretary || '').trim(),
  };

  if (req.user && req.user.role !== 'resident' && req.query.log === '1') {
    await u.audit(req, 'generated', 'barangay_form', null, `${meta.code} (${meta.title})`);
  }

  res.render('incidents/kp-official', {
    sigs: kpSignatories(settings),
    esigs: await require('../lib/signatures').byName(),
    title: `${meta.code} — ${meta.title}`,
    mode: 'admin',
    formKey,
    meta,
    inc: null,
    settings,
    data,
    backUrl: '/barangay-forms',
    printAction: `/barangay-forms/kp/${formKey}`,
  });
});

// ============================================================================
// INCIDENT / CASE KP FORMS (KP Forms 7 to 25, including 20-A and 20-B)
// ============================================================================
router.get('/incidents/:id/kp/:formKey', async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const formKey = String(req.params.formKey || '').toLowerCase();
  const meta = KP_CASE_FORMS[formKey];
  if (!meta) return next();

  const inc = await db.one(
    `SELECT i.*, r.first_name AS res_first, r.middle_name AS res_middle, r.last_name AS res_last, r.suffix AS res_suffix,
            r.address AS res_address, r.phone AS res_phone, s.name AS res_sitio
     FROM incidents i
     LEFT JOIN residents r ON r.id = i.respondent_resident_id
     LEFT JOIN sitios s ON s.id = r.sitio_id
     WHERE i.id = $1`,
    [id]
  );
  if (!inc) return next();

  const settings = await u.getSettings();
  const respondentName = inc.respondent
    || (inc.res_first ? u.fullName({ first_name: inc.res_first, middle_name: inc.res_middle, last_name: inc.res_last, suffix: inc.res_suffix }) : '');
  const respondentAddress = [inc.res_address, inc.res_sitio ? `Sitio ${inc.res_sitio}` : ''].filter(Boolean).join(', ') || inc.location || '';

  const q = req.query;
  // The Pangkat chosen for this case (Lupon members) fills the Pangkat names on the forms.
  const pk = await require('../lib/kp-people').pangkatNames(inc);
  // The officer's return (KP 9 page 2) comes from the recorded service of this summons.
  const svcRow = await db.one("SELECT * FROM kp_service WHERE incident_id=$1 AND form=$2 AND status='done' ORDER BY served_date DESC, id DESC LIMIT 1", [id, formKey]);
  const issueDate = q.issue_date || u.today();
  const hearingDate = q.hearing_date || inc.hearing_date || defaultDatePlusDays(5);
  const hearingTime = q.hearing_time || '09:00';
  const priorDate = q.prior_date || u.fmtDate(inc.incident_date) || u.today();

  const data = {
    caseNo: inc.case_no || `CASE-${inc.id}`,
    caseFor: String(q.case_for || inc.type || '').trim(),
    complainant: String(q.complainant || inc.complainant || '').trim(),
    respondent: String(q.respondent || respondentName || '').trim(),
    respondentAddress: String(q.respondent_address || respondentAddress || '').trim(),
    complaintFacts: String(q.complaint_facts || inc.details || '').trim(),
    reliefSought: String(q.relief_sought || '').trim(),
    issueDate,
    issueParts: formatLongDateParts(issueDate),
    hearingDate,
    hearingParts: formatLongDateParts(hearingDate),
    hearingTime,
    hearingTimeParts: formatTime12(hearingTime),
    priorDate,
    priorParts: formatLongDateParts(priorDate),
    witnessNames: String(q.witness_names || '').trim(),
    pangkatMemberName: String(q.pangkat_member_name || pk.member || pk.secretary || '').trim(),
    arbitrationBody: String(q.arbitration_body || 'Punong Barangay').trim(), // 'Punong Barangay' | 'Pangkat ng Tagapagkasundo'
    settlementTerms: String(q.settlement_terms || '').trim(),
    awardText: String(q.award_text || '').trim(),
    repudiationGround: String(q.repudiation_ground || '').trim(), // 'fraud' | 'violence' | 'intimidation'
    repudiationDetails: String(q.repudiation_details || '').trim(),
    repudiatedBy: String(q.repudiated_by || '').trim(),
    obligedParty: String(q.obliged_party || '').trim(),
    executionAmount: String(q.execution_amount || '').trim(),
    movantParty: String(q.movant_party || 'Complainant/s').trim(),
    pangkatChair: String(q.pangkat_chair || pk.chair || '').trim(),
    pangkatSec: String(q.pangkat_sec || pk.secretary || '').trim(),
    pangkatMember1: String(q.pangkat_member1 || pk.secretary || '').trim(),
    pangkatMember2: String(q.pangkat_member2 || pk.member || '').trim(),
    captainName: String(q.captain_name || settings.captain || '').trim(),
    service: svcRow ? { name: svcRow.served_to_name || '', how: svcRow.how, receivedBy: svcRow.received_by || '', relation: svcRow.relation || '', servedBy: svcRow.served_by || '', parts: formatLongDateParts(svcRow.served_date) } : null,
    secretaryName: String(q.secretary_name || settings.secretary || '').trim(),
  };

  if (req.user && req.user.role !== 'resident' && req.query.log === '1') {
    await db.ins('incident_logs', {
      incident_id: inc.id,
      action: `generated ${meta.code}`,
      note: `${meta.title}${data.hearingDate ? ` (date: ${data.hearingDate})` : ''}`,
      username: req.user.username,
    });
    await u.audit(req, 'generated', 'kp_form', inc.id, `${meta.code} for ${data.caseNo}`);
  }

  res.render('incidents/kp-official', {
    sigs: kpSignatories(settings),
    esigs: await require('../lib/signatures').byName(),
    title: `${meta.code} — ${meta.title} (${data.caseNo})`,
    mode: 'case',
    formKey,
    meta,
    inc,
    settings,
    data,
    backUrl: `/incidents/${inc.id}`,
    printAction: `/incidents/${inc.id}/kp/${formKey}`,
  });
});

module.exports = router;
module.exports.KP_ADMIN_FORMS = KP_ADMIN_FORMS;
module.exports.KP_CASE_FORMS = KP_CASE_FORMS;