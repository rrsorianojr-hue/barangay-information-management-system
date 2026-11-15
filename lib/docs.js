const db = require('../db');
const u = require('./util');

const pad = (id) => String(id).padStart(5, '0');
const year = () => u.today().slice(0, 4);

function commonData(settings) {
  return {
    barangay: settings.barangay,
    municipality: settings.municipality,
    province: settings.province,
    captain: settings.captain,
    secretary: settings.secretary,
    date_issued: u.fmtDate(u.today()),
  };
}

// Open cases where this resident is the respondent.
function unsettledCases(residentId) {
  return db.q(
    "SELECT id, case_no, type FROM incidents WHERE respondent_resident_id=$1 AND status NOT IN ('resolved','dismissed')",
    [residentId]
  );
}

// Creates an issued document from a certificate template and returns it.
async function issueDocument(req, { resident, template, purpose, or_no, ctc_no }) {
  const settings = await u.getSettings();
  let doc = await db.ins('documents', {
    template_id: template.id,
    template_name: template.name,
    resident_id: resident.id,
    purpose,
    or_no,
    ctc_no,
    amount: template.fee,
    issued_by: req.user.id,
  });
  const control_no = `${year()}-${pad(doc.id)}`;
  const body = u.fill(template.body, {
    ...commonData(settings),
    full_name: u.fullName(resident),
    age: u.age(resident.birthdate),
    sex: resident.sex || '',
    civil_status: resident.civil_status || '',
    citizenship: resident.citizenship || '',
    occupation: resident.occupation || '',
    address: [resident.address, resident.purok].filter(Boolean).join(', '),
    purok: resident.purok || '',
    purpose: purpose || '',
    control_no,
    or_no: or_no || '',
    ctc_no: ctc_no || '',
  });
  doc = await db.upd('documents', doc.id, { control_no, body });
  await u.audit(req, 'issued', 'document', doc.id, `${template.name} for ${u.fullName(resident)} (${control_no})`);
  return doc;
}

async function permitBody(permit, template) {
  const settings = await u.getSettings();
  return u.fill(template.body, {
    ...commonData(settings),
    applicant_name: permit.applicant_name,
    business_name: permit.business_name || '',
    permit_address: permit.address || '',
    details: permit.details || '',
    permit_no: permit.permit_no || '',
    valid_until: u.fmtDate(permit.valid_until),
    or_no: permit.or_no || '',
  });
}

module.exports = { issueDocument, permitBody, unsettledCases, pad, year };
