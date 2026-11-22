// Starting values written to a brand new database. Everything here can be
// changed later from Settings and the Template Editor.
const settings = {
  barangay: 'Sample Barangay',
  municipality: 'Sample Municipality',
  province: 'Sample Province',
  captain: 'Juan Dela Cruz',
  secretary: '',
  treasurer: '',
  lupon_chairman: '',
  lupon_secretary: '',
  contact: '',
  tagline: 'Serbisyong Tapat, Mabilis, at Online',
  address: '',
  hotline: '',
  email: '',
  office_hours: 'Monday to Friday, 8:00 AM to 5:00 PM',
  officials: '',
  logo_barangay: '',
  logo_municipal: '',
  control_format: '{YYYY}-{NNNNN}',
  privacy_notice:
    '<p>Barangay {{barangay}} respects your right to privacy and handles personal information in accordance with the <b>Data Privacy Act of 2012 (Republic Act No. 10173)</b>.</p>' +
    '<h3>What we collect</h3><p>Information you give when you register, request documents, apply for permits, or submit a concern: your name, birthdate, address, contact details, and the details of your request.</p>' +
    '<h3>How we use it</h3><p>Only to identify you, process your requests, keep official barangay records, and contact you about your requests. We do not sell or share your information except when required by law or by a government agency with lawful authority.</p>' +
    '<h3>How we protect it</h3><p>Records can only be accessed by authorized barangay personnel, and every change is logged.</p>' +
    '<h3>Your rights</h3><p>You may ask to see or correct your information by visiting the barangay hall.</p>',
  terms_of_use:
    '<p>This is the official website of Barangay {{barangay}}. By using it you agree to provide true and correct information. ' +
    'Submitting false information or using this website to harass others may lead to the cancellation of your account and appropriate legal action.</p>' +
    '<p>Documents requested online are only valid once released by the barangay with the official seal and signature.</p>',
  accessibility:
    '<p>We want this website to be usable by everyone. It works on phones, tablets and computers, supports screen readers, and can be enlarged with your browser\'s zoom.</p>' +
    '<p>If you have difficulty using any part of this website, please call or visit the barangay hall and our staff will assist you.</p>',
};

// Starting entries for the public website; all of them can be edited or removed.
const services = [
  { name: 'Barangay Clearance', category: 'Certificates and clearances', template: 'Barangay Clearance', processing_time: '15 to 30 minutes',
    summary: 'Certifies that you are a resident with no derogatory record in the barangay. Often required for employment, loans and other applications.',
    who: 'Residents of the barangay',
    requirements: 'Any valid government-issued ID\nCommunity Tax Certificate (cedula) for the current year\nProof of residency, if you are not yet in the barangay records',
    steps: 'Request online through the resident portal, or visit the barangay hall\nWait for the notice that your clearance is ready\nPay the fee at the barangay hall and receive your official receipt\nSign and claim your clearance' },
  { name: 'Certificate of Residency', category: 'Certificates and clearances', template: 'Certificate of Residency', processing_time: '15 to 30 minutes',
    summary: 'Certifies that you live in the barangay.', who: 'Residents of the barangay',
    requirements: 'Any valid government-issued ID\nProof of address (utility bill or lease contract), if newly residing',
    steps: 'Request online or at the barangay hall\nPay the fee upon release\nClaim the certificate' },
  { name: 'Certificate of Indigency', category: 'Certificates and clearances', template: 'Certificate of Indigency', processing_time: '15 to 30 minutes',
    summary: 'Certifies that you belong to a low-income household. Used for medical, burial, educational and other assistance.',
    who: 'Residents in need of financial or social assistance',
    requirements: 'Any valid ID or proof of identity\nState the purpose (e.g. hospital bill, burial, scholarship)',
    steps: 'Request online or at the barangay hall\nA barangay staff member may verify your situation\nClaim the certificate (free of charge)' },
  { name: 'Business Clearance or Endorsement', category: 'Permits and business', template: 'Business Permit', processing_time: '1 to 2 working days',
    summary: 'Barangay clearance needed before securing or renewing a Mayor\'s Permit for a business in the barangay.',
    who: 'Business owners operating within the barangay',
    requirements: 'DTI, SEC or CDA registration\nProof of ownership or lease of the business location\nCommunity Tax Certificate (cedula)\nPrevious barangay business clearance (for renewals)',
    steps: 'Apply online or at the barangay hall\nA barangay inspection may be conducted\nPay the fee upon approval\nClaim the clearance' },
  { name: 'Certificate of Good Moral Character', category: 'Certificates and clearances', template: 'Certificate of Good Moral Character', processing_time: '15 to 30 minutes',
    summary: 'Certifies that you have no record of misconduct in the barangay.', who: 'Residents of the barangay',
    requirements: 'Any valid government-issued ID\nCommunity Tax Certificate (cedula)',
    steps: 'Request online or at the barangay hall\nPay the fee upon release\nClaim the certificate' },
  { name: 'Blotter and Incident Reporting', category: 'Peace and order', processing_time: 'Recorded immediately; hearings are scheduled by the Lupon',
    summary: 'Report incidents, disputes and complaints for recording in the barangay blotter and for mediation through the Katarungang Pambarangay.',
    who: 'Anyone with a complaint involving residents of the barangay', fee: 'Free',
    requirements: 'Valid ID of the complainant\nDetails of the incident: date, time, place and persons involved\nNames of witnesses, and any photos or documents',
    steps: 'File online through the resident portal, or go to the barangay hall\nThe complaint is recorded in the blotter\nThe parties are invited to a mediation hearing\nA certification to file action is issued if no settlement is reached' },
  { name: 'Senior Citizen and PWD Assistance', category: 'Social services', processing_time: 'Varies per program', fee: 'Free',
    summary: 'Help with Senior Citizen (OSCA) and PWD ID applications, referrals to the municipal social welfare office, and barangay assistance programs.',
    who: 'Residents aged 60 and above, and persons with disability',
    requirements: 'Birth certificate or any valid ID showing your age (senior citizens)\nMedical certificate or proof of disability (PWD)\nTwo 1x1 photos\nProof of residency',
    steps: 'Visit the barangay hall with your requirements\nThe barangay endorses your application to the municipal office\nWait for the notice to claim your ID or assistance' },
];

const hotlines = [
  { name: 'National Emergency Hotline', category: 'National hotlines', number: '911', notes: 'Police, fire and medical emergencies', featured: true, sort: 1 },
  { name: 'Philippine Red Cross', category: 'National hotlines', number: '143', notes: 'Emergency and blood services', featured: true, sort: 2 },
  { name: 'Citizens\' Complaint Hotline', category: 'National hotlines', number: '8888', notes: 'Complaints about government services', sort: 3 },
];

const cert = (name, fee, body) => ({ name, category: 'certificate', fee, body });
const permit = (name, fee, body) => ({ name, category: 'permit', fee, body });
const lupon = (name, body, layout) => ({ name, category: 'lupon', fee: 0, body, layout: JSON.stringify(layout) });
const greet = '<p><b>TO WHOM IT MAY CONCERN:</b></p>';

const kpTemplates = [
  lupon(
    'KP Form No. 9 — Summons (English)',
    '<p><b>TO: {{respondent}}</b><br>{{respondent_address}}</p>' +
    '<p style="text-indent: 2em;">You are hereby summoned to appear before me in person, together with your witnesses, on the <b>{{hearing_date}}</b> at <b>{{hearing_time}}</b>, at the Barangay Hall of {{barangay}}, {{municipality}}, {{province}}, then and there to answer to a complaint made before me, copy of which is attached hereto, for mediation/conciliation of your dispute with complainant/s <b>{{complainant}}</b>.</p>' +
    '<p style="text-indent: 2em;">You are hereby warned that if you refuse or willfully fail to appear in obedience to this summons, you may be barred from filing any counterclaim arising from said complaint.</p>' +
    '<p style="text-indent: 2em;">FAIL NOT or else face punishment as for contempt of court.</p>' +
    '<p>Issued this <b>{{date_issued}}</b>.</p>',
    {
      title: 'SUMMONS (KP FORM NO. 9)',
      office_line: 'OFFICE OF THE LUPONG TAGAPAMAYAPA',
      signatories: '{{lupon_chairman}} | Lupon Chairman / Presiding Officer',
      show_applicant_signature: false,
      show_or: false,
      show_ctc: false,
      show_amount: false,
    }
  ),
  lupon(
    'KP Form No. 9 — Tawag / Summons (Bisaya)',
    '<p><b>ALANG KANG: {{respondent}}</b><br>{{respondent_address}}</p>' +
    '<p style="text-indent: 2em;">Gipatawag ka niining pinaagi sa pag-atubang sa akong buhatan sa personal, uban sa imong mga saksi, karong <b>{{hearing_date}}</b> sa alas <b>{{hearing_time}}</b>, dinhi sa Barangay Hall sa {{barangay}}, {{municipality}}, {{province}}, aron tubagon ang reklamo nga gipasaka batok kanimo ni/nila <b>{{complainant}}</b> (kopya niini gilakip) alang sa husay o paghusay (mediation/conciliation) sa inyong panagbangi.</p>' +
    '<p style="text-indent: 2em;">Gipasidan-an ka nga kon magdumili ka o tinuyo nga dili motambong subay niining tawag, mahimo kang did-an sa pagpasaka og bisan unsang kontra-reklamo (counterclaim) nga naggikan sa maong sumbong.</p>' +
    '<p style="text-indent: 2em;">AYAW PAGPALTA aron dili ka silotan tungod sa pagsupak sa balaod (contempt of court).</p>' +
    '<p>Gihatag karong <b>{{date_issued}}</b>.</p>',
    {
      title: 'TAWAG / SUMMONS (KP FORM NO. 9)',
      office_line: 'BUHATAN SA LUPONG TAGAPAMAYAPA',
      signatories: '{{lupon_chairman}} | Lupon Chairman / Tigdumala sa Husay',
      show_applicant_signature: false,
      show_or: false,
      show_ctc: false,
      show_amount: false,
    }
  ),
  lupon(
    'KP Form No. 8 — Notice of Hearing (English)',
    '<p><b>TO: {{complainant}}</b> (Complainant/s)</p>' +
    '<p style="text-indent: 2em;">You are hereby required to appear before me on the <b>{{hearing_date}}</b> at <b>{{hearing_time}}</b> at the Barangay Hall of {{barangay}}, {{municipality}}, {{province}} for the mediation/conciliation hearing of your complaint against <b>{{respondent}}</b>.</p>' +
    '<p>Issued this <b>{{date_issued}}</b>.</p>',
    {
      title: 'NOTICE OF HEARING (KP FORM NO. 8)',
      office_line: 'OFFICE OF THE LUPONG TAGAPAMAYAPA',
      signatories: '{{lupon_chairman}} | Lupon Chairman / Presiding Officer',
      show_applicant_signature: false,
      show_or: false,
      show_ctc: false,
      show_amount: false,
    }
  ),
  lupon(
    'KP Form No. 8 — Pahibalo sa Husay / Notice of Hearing (Bisaya)',
    '<p><b>ALANG KANG: {{complainant}}</b> (Nagreklamo)</p>' +
    '<p style="text-indent: 2em;">Gikinahanglan nga moatubang ka sa akong buhatan karong <b>{{hearing_date}}</b> sa alas <b>{{hearing_time}}</b> dinhi sa Barangay Hall sa {{barangay}}, {{municipality}}, {{province}} alang sa husay (mediation/conciliation) sa imong reklamo batok kang <b>{{respondent}}</b>.</p>' +
    '<p>Gihatag karong <b>{{date_issued}}</b>.</p>',
    {
      title: 'PAHIBALO SA HUSAY (KP FORM NO. 8)',
      office_line: 'BUHATAN SA LUPONG TAGAPAMAYAPA',
      signatories: '{{lupon_chairman}} | Lupon Chairman / Tigdumala sa Husay',
      show_applicant_signature: false,
      show_or: false,
      show_ctc: false,
      show_amount: false,
    }
  ),
  lupon(
    'KP Form No. 16 — Amicable Settlement (English)',
    '<p style="text-indent: 2em;">We, complainant/s <b>{{complainant}}</b> and respondent/s <b>{{respondent}}</b> in the above-captioned case, do hereby agree to settle our dispute as follows:</p>' +
    '<div style="border:1px solid #333; padding:12px; margin:12px 0; white-space:pre-wrap;">{{resolution}}</div>' +
    '<p style="text-indent: 2em;">And bind ourselves to comply honestly and faithfully with the above terms of settlement.</p>' +
    '<p>Entered into this <b>{{date_issued}}</b> at Barangay {{barangay}}, {{municipality}}, {{province}}.</p>' +
    '<p><b>Complainant/s:</b> {{complainant}} &nbsp;&nbsp;&nbsp;&nbsp; <b>Respondent/s:</b> {{respondent}}</p>',
    {
      title: 'AMICABLE SETTLEMENT (KP FORM NO. 16)',
      office_line: 'OFFICE OF THE LUPONG TAGAPAMAYAPA',
      signatories: '{{lupon_chairman}} | Lupon Chairman / Presiding Officer',
      show_applicant_signature: false,
      show_or: false,
      show_ctc: false,
      show_amount: false,
    }
  ),
  lupon(
    'KP Form No. 16 — Kasabutan sa Panaghusay / Amicable Settlement (Bisaya)',
    '<p style="text-indent: 2em;">Kami, ang nagreklamo nga si/sila <b>{{complainant}}</b> ug ang gireklamo nga si/sila <b>{{respondent}}</b> niining maong kaso, nagkauyon sa paghusay sa among panagbangi pinaagi sa mosunod nga mga kondisyon:</p>' +
    '<div style="border:1px solid #333; padding:12px; margin:12px 0; white-space:pre-wrap;">{{resolution}}</div>' +
    '<p style="text-indent: 2em;">Ug among gipasalig sa among kaugalingon ang matinud-anon ug hingpit nga pagtuman sa tanang nasabutan sa ibabaw.</p>' +
    '<p>Gihimo ug gipirmahan karong <b>{{date_issued}}</b> dinhi sa Barangay {{barangay}}, {{municipality}}, {{province}}.</p>' +
    '<p><b>Nagreklamo:</b> {{complainant}} &nbsp;&nbsp;&nbsp;&nbsp; <b>Gireklamo:</b> {{respondent}}</p>',
    {
      title: 'KASABUTAN SA PANAGHUSAY (KP FORM NO. 16)',
      office_line: 'BUHATAN SA LUPONG TAGAPAMAYAPA',
      signatories: '{{lupon_chairman}} | Lupon Chairman / Tigdumala sa Husay',
      show_applicant_signature: false,
      show_or: false,
      show_ctc: false,
      show_amount: false,
    }
  ),
  lupon(
    'KP Form No. 20 — Certification to File Action (English)',
    '<p><b>This is to certify that:</b></p>' +
    '<ol>' +
    '<li>There has been a personal confrontation between the parties before the Lupon Chairman / Pangkat ng Tagapagkasundo, or due notice/summons was served upon the respondent/s;</li>' +
    '<li><b>{{cfa_reason}}</b></li>' +
    '<li>Therefore, the corresponding complaint for the dispute may now be filed in court or government office.</li>' +
    '</ol>' +
    '<p>Issued this <b>{{date_issued}}</b> upon request of <b>{{complainant}}</b> for whatever legal purpose it may serve.</p>',
    {
      title: 'CERTIFICATION TO FILE ACTION (KP FORM NO. 20)',
      office_line: 'OFFICE OF THE LUPONG TAGAPAMAYAPA',
      signatories: '{{lupon_secretary}} | Lupon Secretary\n{{lupon_chairman}} | Attested by: Lupon Chairman',
      show_applicant_signature: false,
      show_or: false,
      show_ctc: false,
      show_amount: false,
    }
  ),
  lupon(
    'KP Form No. 20 — Sertipikasyon sa Pagpasaka og Kaso / CFA (Bisaya)',
    '<p><b>Kini nagpamatuod nga:</b></p>' +
    '<ol>' +
    '<li>Adunay personal nga panag-atubang tali sa duha ka partido atubangan sa Lupon Chairman / Pangkat ng Tagapagkasundo, o ang tukmang tawag/summons gipadala ngadto sa gireklamo;</li>' +
    '<li><b>{{cfa_reason}}</b></li>' +
    '<li>Busa, ang tukmang sumbong alang niining maong panagbangi mahimo nang ipasaka sa hukmanan (korte) o sa tukmang buhatan sa gobyerno.</li>' +
    '</ol>' +
    '<p>Gihatag karong <b>{{date_issued}}</b> subay sa hangyo ni <b>{{complainant}}</b> alang sa bisan unsang legal nga katuyoan.</p>',
    {
      title: 'SERTIPIKASYON SA PAGPASAKA OG KASO (KP FORM NO. 20)',
      office_line: 'BUHATAN SA LUPONG TAGAPAMAYAPA',
      signatories: '{{lupon_secretary}} | Lupon Secretary\n{{lupon_chairman}} | Gipamatud-an ni: Lupon Chairman',
      show_applicant_signature: false,
      show_or: false,
      show_ctc: false,
      show_amount: false,
    }
  ),
];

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
  ...kpTemplates,
];

// Placeholders offered in the Template Editor.
const placeholders = {
  certificate: ['full_name', 'age', 'sex', 'civil_status', 'citizenship', 'occupation', 'address', 'purok', 'purpose', 'control_no', 'or_no', 'ctc_no'],
  permit: ['applicant_name', 'business_name', 'permit_address', 'details', 'permit_no', 'valid_until', 'or_no'],
  lupon: ['case_no', 'complainant', 'respondent', 'respondent_address', 'incident_type', 'incident_date', 'hearing_date', 'hearing_time', 'resolution', 'cfa_reason'],
  common: ['barangay', 'municipality', 'province', 'captain', 'secretary', 'treasurer', 'lupon_chairman', 'lupon_secretary', 'date_issued', 'day_ordinal', 'month_name', 'year', 'year_short'],
};

module.exports = { settings, templates, kpTemplates, placeholders, services, hotlines };