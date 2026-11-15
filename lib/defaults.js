// Starting values written to a brand new database. Everything here can be
// changed later from Settings and the Template Editor.
const settings = {
  barangay: 'Sample Barangay',
  municipality: 'Sample Municipality',
  province: 'Sample Province',
  captain: 'Juan Dela Cruz',
  secretary: '',
  treasurer: '',
  contact: '',
  tagline: 'Serbisyong Tapat, Mabilis, at Online',
  address: '',
  hotline: '',
  email: '',
  office_hours: 'Monday to Friday, 8:00 AM to 5:00 PM',
  officials: '',
  logo_barangay: '',
  logo_municipal: '',
};

const cert = (name, fee, body) => ({ name, category: 'certificate', fee, body });
const permit = (name, fee, body) => ({ name, category: 'permit', fee, body });
const greet = '<p><b>TO WHOM IT MAY CONCERN:</b></p>';

const templates = [
  cert('Barangay Clearance', 50,
    greet +
    '<p>This is to certify that <b>{{full_name}}</b>, {{age}} years old, {{civil_status}}, {{citizenship}}, is a bona fide resident of {{address}}, Barangay {{barangay}}, {{municipality}}, {{province}}.</p>' +
    '<p>Based on the records of this office, the above-named person has no derogatory record and no pending case filed in this barangay as of this date, and is known to be of good moral character and a law-abiding citizen.</p>' +
    '<p>This clearance is issued upon the request of the above-named person for <b>{{purpose}}</b>.</p>' +
    '<p>Issued this {{date_issued}} at Barangay {{barangay}}, {{municipality}}, {{province}}.</p>'),
  cert('Certificate of Indigency', 0,
    greet +
    '<p>This is to certify that <b>{{full_name}}</b>, {{age}} years old, {{civil_status}}, is a resident of {{address}}, Barangay {{barangay}}, {{municipality}}, {{province}}.</p>' +
    '<p>This further certifies that the above-named person belongs to an indigent family in this barangay whose income is not sufficient to meet the basic needs of the household.</p>' +
    '<p>This certification is issued upon the request of the above-named person for <b>{{purpose}}</b>.</p>' +
    '<p>Issued this {{date_issued}} at Barangay {{barangay}}, {{municipality}}, {{province}}.</p>'),
  cert('Certificate of Residency', 30,
    greet +
    '<p>This is to certify that <b>{{full_name}}</b>, {{age}} years old, {{civil_status}}, {{citizenship}}, is a resident of {{address}}, Barangay {{barangay}}, {{municipality}}, {{province}}, and is personally known to this office.</p>' +
    '<p>This certification is issued upon the request of the above-named person for <b>{{purpose}}</b>.</p>' +
    '<p>Issued this {{date_issued}} at Barangay {{barangay}}, {{municipality}}, {{province}}.</p>'),
  cert('Certificate of Good Moral Character', 30,
    greet +
    '<p>This is to certify that <b>{{full_name}}</b>, {{age}} years old, a resident of {{address}}, Barangay {{barangay}}, {{municipality}}, {{province}}, is known in this community as a person of good moral character with no record of misconduct in this barangay.</p>' +
    '<p>This certification is issued upon the request of the above-named person for <b>{{purpose}}</b>.</p>' +
    '<p>Issued this {{date_issued}} at Barangay {{barangay}}, {{municipality}}, {{province}}.</p>'),
  permit('Business Permit', 300,
    '<p>Permit No. <b>{{permit_no}}</b></p>' +
    '<p>This is to certify that <b>{{business_name}}</b>, owned and operated by <b>{{applicant_name}}</b> and located at {{permit_address}}, has complied with the requirements of this barangay and is hereby granted this <b>Barangay Business Permit</b>.</p>' +
    '<p>Nature of business / remarks: {{details}}</p>' +
    '<p>This permit is valid until <b>{{valid_until}}</b> unless revoked earlier for violation of barangay ordinances.</p>' +
    '<p>Issued this {{date_issued}} at Barangay {{barangay}}, {{municipality}}, {{province}}.</p>'),
  permit('Construction Permit', 200,
    '<p>Permit No. <b>{{permit_no}}</b></p>' +
    '<p>Permission is hereby granted to <b>{{applicant_name}}</b> to undertake construction work at {{permit_address}}, within the jurisdiction of Barangay {{barangay}}, subject to existing laws, ordinances and the requirements of the municipal building official.</p>' +
    '<p>Scope of work: {{details}}</p>' +
    '<p>This permit is valid until <b>{{valid_until}}</b>.</p>' +
    '<p>Issued this {{date_issued}} at Barangay {{barangay}}, {{municipality}}, {{province}}.</p>'),
  permit('Fencing Permit', 100,
    '<p>Permit No. <b>{{permit_no}}</b></p>' +
    '<p>Permission is hereby granted to <b>{{applicant_name}}</b> to put up a fence on the property located at {{permit_address}}, Barangay {{barangay}}, provided that it stays within the property boundaries.</p>' +
    '<p>Details: {{details}}</p>' +
    '<p>This permit is valid until <b>{{valid_until}}</b>.</p>' +
    '<p>Issued this {{date_issued}} at Barangay {{barangay}}, {{municipality}}, {{province}}.</p>'),
  permit('Event Permit', 100,
    '<p>Permit No. <b>{{permit_no}}</b></p>' +
    '<p>Permission is hereby granted to <b>{{applicant_name}}</b> to hold an event at {{permit_address}}, Barangay {{barangay}}, provided that peace and order is maintained and barangay ordinances are observed.</p>' +
    '<p>Event details: {{details}}</p>' +
    '<p>This permit is valid until <b>{{valid_until}}</b>.</p>' +
    '<p>Issued this {{date_issued}} at Barangay {{barangay}}, {{municipality}}, {{province}}.</p>'),
];

// Placeholders offered in the Template Editor.
const placeholders = {
  certificate: ['full_name', 'age', 'sex', 'civil_status', 'citizenship', 'occupation', 'address', 'purok', 'purpose', 'control_no', 'or_no', 'ctc_no'],
  permit: ['applicant_name', 'business_name', 'permit_address', 'details', 'permit_no', 'valid_until', 'or_no'],
  common: ['barangay', 'municipality', 'province', 'captain', 'secretary', 'date_issued'],
};

module.exports = { settings, templates, placeholders };
