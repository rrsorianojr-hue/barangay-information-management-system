// What each Katarungang Pambarangay form means for the people involved, and the notice each one gets.
// Only the notices that fit the chosen form are offered (e.g. KP 9 Summons: the respondent is summoned and the
// complainant is told the summons was issued). Wording in Filipino, English and Cebuano; editable in
// Blotter › Notice texts. Also the messages sent when a served notice is recorded (who received it, how).
const db = require('../db');
const u = require('./util');

// who: the person(s) the form is addressed to (complainant | respondent | other: witnesses, Pangkat members).
// Nobody else gets a copy: e.g. KP 8 only the complainant, KP 9 only the respondent.
// serve: the form is a notice that is served (officer's return); serveTo: who receives it.
const FORMS = {
  'kp-7': { code: 'KP 7', name: 'Complaint', who: ['complainant'], serve: false },
  'kp-8': { code: 'KP 8', name: 'Notice of Hearing (Mediation)', who: ['complainant'], serve: true, serveTo: 'complainant', hearing: true },
  'kp-9': { code: 'KP 9', name: 'Summons', who: ['respondent'], serve: true, serveTo: 'respondent', hearing: true },
  'kp-10': { code: 'KP 10', name: 'Notice for Constitution of Pangkat', who: ['complainant', 'respondent'], serve: true, serveTo: 'both', hearing: true },
  'kp-11': { code: 'KP 11', name: 'Notice to Chosen Pangkat Member', who: ['other'], serve: true, serveTo: 'other', otherLabel: 'Pangkat member' },
  'kp-12': { code: 'KP 12', name: 'Notice of Hearing (Conciliation)', who: ['complainant', 'respondent'], serve: true, serveTo: 'both', hearing: true },
  'kp-13': { code: 'KP 13', name: 'Subpoena', who: ['other'], serve: true, serveTo: 'other', otherLabel: 'Witness', hearing: true },
  'kp-14': { code: 'KP 14', name: 'Agreement for Arbitration', who: ['complainant', 'respondent'], serve: false },
  'kp-15': { code: 'KP 15', name: 'Arbitration Award', who: ['complainant', 'respondent'], serve: true, serveTo: 'both' },
  'kp-16': { code: 'KP 16', name: 'Amicable Settlement', who: ['complainant', 'respondent'], serve: false },
  'kp-17': { code: 'KP 17', name: 'Repudiation', who: ['complainant', 'respondent'], serve: false },
  'kp-18': { code: 'KP 18', name: 'Notice of Hearing (Failure to Appear, Complainant)', who: ['complainant'], serve: true, serveTo: 'complainant', hearing: true },
  'kp-19': { code: 'KP 19', name: 'Notice of Hearing (Failure to Appear, Respondent)', who: ['respondent'], serve: true, serveTo: 'respondent', hearing: true },
  'kp-20': { code: 'KP 20', name: 'Certification to File Action', who: ['complainant'], serve: false },
  'kp-20a': { code: 'KP 20-A', name: 'Certification to File Action', who: ['complainant'], serve: false },
  'kp-20b': { code: 'KP 20-B', name: 'Certification to File Action', who: ['complainant'], serve: false },
  'kp-21': { code: 'KP 21', name: 'Certification to Bar Action', who: ['complainant'], serve: true, serveTo: 'complainant' },
  'kp-22': { code: 'KP 22', name: 'Certification to Bar Counterclaim', who: ['respondent'], serve: true, serveTo: 'respondent' },
  'kp-23': { code: 'KP 23', name: 'Motion for Execution', who: ['respondent'], serve: true, serveTo: 'respondent' },
  'kp-24': { code: 'KP 24', name: 'Notice of Hearing (Motion for Execution)', who: ['complainant', 'respondent'], serve: true, serveTo: 'both', hearing: true },
  'kp-25': { code: 'KP 25', name: 'Notice of Execution', who: ['respondent'], serve: true, serveTo: 'respondent' },
};

const H = { fil: 'sa {hearing_date}, {hearing_time} sa {hearing_venue}', en: 'on {hearing_date}, {hearing_time} at {hearing_venue}', ceb: 'sa {hearing_date}, {hearing_time} sa {hearing_venue}' };
// Default wording: DEFAULTS[lang][form][who]
const DEFAULTS = {
  fil: {
    'kp-7': { complainant: 'Naitala na ang inyong reklamo (KP 7) laban kay {respondent}, Kaso Blg. {case_no}.', respondent: 'May reklamong isinampa laban sa inyo si {complainant} (Kaso Blg. {case_no}). Makakatanggap kayo ng patawag.' },
    'kp-8': { complainant: `Abiso ng pagdinig (KP 8) para sa inyong reklamo, Kaso Blg. ${'{case_no}'}: ${H.fil}. Mangyaring dumalo.` },
    'kp-9': { respondent: `Patawag (Summons, KP 9): Kayo ay ipinatatawag sa pagdinig ng Kaso Blg. {case_no} na isinampa ni {complainant} ${H.fil}. Mangyaring dumalo.`, complainant: `Naipalabas na ang patawag (KP 9) kay {respondent} para sa Kaso Blg. {case_no}. Ang pagdinig ay ${H.fil}.` },
    'kp-10': { complainant: `Abiso (KP 10): Bubuuin ang Pangkat ng Tagapagkasundo para sa Kaso Blg. {case_no} ${H.fil}. Mangyaring dumalo.`, respondent: `Abiso (KP 10): Bubuuin ang Pangkat ng Tagapagkasundo para sa Kaso Blg. {case_no} ${H.fil}. Mangyaring dumalo.` },
    'kp-11': { other: 'Abiso (KP 11): Kayo ay napili bilang kasapi ng Pangkat ng Tagapagkasundo sa Kaso Blg. {case_no} ({complainant} laban kay {respondent}). Mangyaring makipag-ugnayan sa Barangay Hall.' },
    'kp-12': { complainant: `Abiso ng pagdinig ng Pangkat (KP 12), Kaso Blg. {case_no}: ${H.fil}. Mangyaring dumalo.`, respondent: `Abiso ng pagdinig ng Pangkat (KP 12), Kaso Blg. {case_no}: ${H.fil}. Mangyaring dumalo.` },
    'kp-13': { other: `Subpoena (KP 13): Kayo ay ipinatatawag bilang saksi sa Kaso Blg. {case_no} ${H.fil}. Mangyaring dumalo.` },
    'kp-14': { complainant: 'Naitala ang Kasunduan sa Arbitrasyon (KP 14) sa Kaso Blg. {case_no}.', respondent: 'Naitala ang Kasunduan sa Arbitrasyon (KP 14) sa Kaso Blg. {case_no}.' },
    'kp-15': { complainant: 'Nailabas na ang Arbitration Award (KP 15) sa Kaso Blg. {case_no}. Maaari itong kunin sa Barangay Hall.', respondent: 'Nailabas na ang Arbitration Award (KP 15) sa Kaso Blg. {case_no}. Maaari itong kunin sa Barangay Hall.' },
    'kp-16': { complainant: 'Naitala ang Amicable Settlement (KP 16) sa Kaso Blg. {case_no}. Salamat sa inyong pagkakasundo.', respondent: 'Naitala ang Amicable Settlement (KP 16) sa Kaso Blg. {case_no}. Salamat sa inyong pagkakasundo.' },
    'kp-17': { complainant: 'May naitalang Repudiation (KP 17) sa kasunduan sa Kaso Blg. {case_no}.', respondent: 'May naitalang Repudiation (KP 17) sa kasunduan sa Kaso Blg. {case_no}.' },
    'kp-18': { complainant: `Abiso (KP 18): Hindi kayo nakadalo sa pagdinig ng Kaso Blg. {case_no}. Mangyaring dumalo ${H.fil} at ipaliwanag ang dahilan.` },
    'kp-19': { respondent: `Abiso (KP 19): Hindi kayo nakadalo sa pagdinig ng Kaso Blg. {case_no}. Mangyaring dumalo ${H.fil} at ipaliwanag ang dahilan.` },
    'kp-20': { complainant: 'Naipalabas na ang Certification to File Action (KP 20) sa Kaso Blg. {case_no}. Maaari na ninyong dalhin ang kaso sa korte.', respondent: 'Naipalabas ang Certification to File Action sa Kaso Blg. {case_no}.' },
    'kp-20a': { complainant: 'Naipalabas na ang Certification to File Action (KP 20-A) sa Kaso Blg. {case_no}. Maaari na ninyong dalhin ang kaso sa korte.', respondent: 'Naipalabas ang Certification to File Action sa Kaso Blg. {case_no}.' },
    'kp-20b': { complainant: 'Naipalabas na ang Certification to File Action (KP 20-B) sa Kaso Blg. {case_no}. Maaari na ninyong dalhin ang kaso sa korte.', respondent: 'Naipalabas ang Certification to File Action sa Kaso Blg. {case_no} dahil sa hindi ninyo pagdalo.' },
    'kp-21': { complainant: 'Naipalabas ang Certification to Bar Action (KP 21) sa Kaso Blg. {case_no} dahil sa hindi ninyo pagdalo.' },
    'kp-22': { respondent: 'Naipalabas ang Certification to Bar Counterclaim (KP 22) sa Kaso Blg. {case_no} dahil sa hindi ninyo pagdalo.' },
    'kp-23': { respondent: 'May Motion for Execution (KP 23) sa Kaso Blg. {case_no}. Makakatanggap kayo ng abiso ng pagdinig.', complainant: 'Naitala ang inyong Motion for Execution (KP 23) sa Kaso Blg. {case_no}.' },
    'kp-24': { complainant: `Pagdinig sa Motion for Execution (KP 24), Kaso Blg. {case_no}: ${H.fil}.`, respondent: `Pagdinig sa Motion for Execution (KP 24), Kaso Blg. {case_no}: ${H.fil}. Mangyaring dumalo.` },
    'kp-25': { respondent: 'Abiso ng Execution (KP 25) sa Kaso Blg. {case_no}: mangyaring tuparin ang kasunduan/award sa loob ng limang (5) araw.', complainant: 'Naipalabas ang Notice of Execution (KP 25) sa Kaso Blg. {case_no}.' },
  },
  en: {
    'kp-7': { complainant: 'Your complaint (KP 7) against {respondent} is recorded, Case No. {case_no}.', respondent: 'A complaint has been filed against you by {complainant} (Case No. {case_no}). You will receive a summons.' },
    'kp-8': { complainant: `Notice of hearing (KP 8) for your complaint, Case No. {case_no}: ${H.en}. Please attend.` },
    'kp-9': { respondent: `Summons (KP 9): You are summoned to the hearing of Case No. {case_no} filed by {complainant} ${H.en}. Please attend.`, complainant: `The summons (KP 9) was issued to {respondent} for Case No. {case_no}. The hearing is ${H.en}.` },
    'kp-10': { complainant: `Notice (KP 10): the Pangkat ng Tagapagkasundo for Case No. {case_no} will be constituted ${H.en}. Please attend.`, respondent: `Notice (KP 10): the Pangkat ng Tagapagkasundo for Case No. {case_no} will be constituted ${H.en}. Please attend.` },
    'kp-11': { other: 'Notice (KP 11): you were chosen as a member of the Pangkat ng Tagapagkasundo in Case No. {case_no} ({complainant} vs. {respondent}). Please contact the Barangay Hall.' },
    'kp-12': { complainant: `Notice of Pangkat hearing (KP 12), Case No. {case_no}: ${H.en}. Please attend.`, respondent: `Notice of Pangkat hearing (KP 12), Case No. {case_no}: ${H.en}. Please attend.` },
    'kp-13': { other: `Subpoena (KP 13): you are summoned as a witness in Case No. {case_no} ${H.en}. Please attend.` },
    'kp-14': { complainant: 'The Agreement for Arbitration (KP 14) in Case No. {case_no} is recorded.', respondent: 'The Agreement for Arbitration (KP 14) in Case No. {case_no} is recorded.' },
    'kp-15': { complainant: 'The Arbitration Award (KP 15) in Case No. {case_no} has been issued. You may get it at the Barangay Hall.', respondent: 'The Arbitration Award (KP 15) in Case No. {case_no} has been issued. You may get it at the Barangay Hall.' },
    'kp-16': { complainant: 'The Amicable Settlement (KP 16) in Case No. {case_no} is recorded. Thank you for settling.', respondent: 'The Amicable Settlement (KP 16) in Case No. {case_no} is recorded. Thank you for settling.' },
    'kp-17': { complainant: 'A Repudiation (KP 17) of the settlement in Case No. {case_no} was recorded.', respondent: 'A Repudiation (KP 17) of the settlement in Case No. {case_no} was recorded.' },
    'kp-18': { complainant: `Notice (KP 18): you did not attend the hearing of Case No. {case_no}. Please appear ${H.en} and explain why.` },
    'kp-19': { respondent: `Notice (KP 19): you did not attend the hearing of Case No. {case_no}. Please appear ${H.en} and explain why.` },
    'kp-20': { complainant: 'The Certification to File Action (KP 20) for Case No. {case_no} has been issued. You may now bring the case to court.', respondent: 'A Certification to File Action was issued for Case No. {case_no}.' },
    'kp-20a': { complainant: 'The Certification to File Action (KP 20-A) for Case No. {case_no} has been issued. You may now bring the case to court.', respondent: 'A Certification to File Action was issued for Case No. {case_no}.' },
    'kp-20b': { complainant: 'The Certification to File Action (KP 20-B) for Case No. {case_no} has been issued. You may now bring the case to court.', respondent: 'A Certification to File Action was issued for Case No. {case_no} because you did not appear.' },
    'kp-21': { complainant: 'A Certification to Bar Action (KP 21) was issued in Case No. {case_no} because you did not appear.' },
    'kp-22': { respondent: 'A Certification to Bar Counterclaim (KP 22) was issued in Case No. {case_no} because you did not appear.' },
    'kp-23': { respondent: 'A Motion for Execution (KP 23) was filed in Case No. {case_no}. You will receive a notice of hearing.', complainant: 'Your Motion for Execution (KP 23) in Case No. {case_no} is recorded.' },
    'kp-24': { complainant: `Hearing on the Motion for Execution (KP 24), Case No. {case_no}: ${H.en}.`, respondent: `Hearing on the Motion for Execution (KP 24), Case No. {case_no}: ${H.en}. Please attend.` },
    'kp-25': { respondent: 'Notice of Execution (KP 25), Case No. {case_no}: please comply with the settlement/award within five (5) days.', complainant: 'The Notice of Execution (KP 25) for Case No. {case_no} has been issued.' },
  },
  ceb: {
    'kp-7': { complainant: 'Narekord na ang imong reklamo (KP 7) batok kang {respondent}, Kaso No. {case_no}.', respondent: 'Adunay reklamo nga gipasaka batok kanimo ni {complainant} (Kaso No. {case_no}). Makadawat ka og patawag.' },
    'kp-8': { complainant: `Pahibalo sa hearing (KP 8) sa imong reklamo, Kaso No. {case_no}: ${H.ceb}. Palihug tambong.` },
    'kp-9': { respondent: `Patawag (Summons, KP 9): Gipatawag ka sa hearing sa Kaso No. {case_no} nga gipasaka ni {complainant} ${H.ceb}. Palihug tambong.`, complainant: `Napagawas na ang patawag (KP 9) ngadto kang {respondent} alang sa Kaso No. {case_no}. Ang hearing kay ${H.ceb}.` },
    'kp-10': { complainant: `Pahibalo (KP 10): Tukuron ang Pangkat ng Tagapagkasundo alang sa Kaso No. {case_no} ${H.ceb}. Palihug tambong.`, respondent: `Pahibalo (KP 10): Tukuron ang Pangkat ng Tagapagkasundo alang sa Kaso No. {case_no} ${H.ceb}. Palihug tambong.` },
    'kp-11': { other: 'Pahibalo (KP 11): Napili ka isip membro sa Pangkat ng Tagapagkasundo sa Kaso No. {case_no} ({complainant} batok kang {respondent}). Palihug kontaka ang Barangay Hall.' },
    'kp-12': { complainant: `Pahibalo sa hearing sa Pangkat (KP 12), Kaso No. {case_no}: ${H.ceb}. Palihug tambong.`, respondent: `Pahibalo sa hearing sa Pangkat (KP 12), Kaso No. {case_no}: ${H.ceb}. Palihug tambong.` },
    'kp-13': { other: `Subpoena (KP 13): Gipatawag ka isip saksi sa Kaso No. {case_no} ${H.ceb}. Palihug tambong.` },
    'kp-14': { complainant: 'Narekord ang Kasabutan sa Arbitrasyon (KP 14) sa Kaso No. {case_no}.', respondent: 'Narekord ang Kasabutan sa Arbitrasyon (KP 14) sa Kaso No. {case_no}.' },
    'kp-15': { complainant: 'Napagawas na ang Arbitration Award (KP 15) sa Kaso No. {case_no}. Makuha kini sa Barangay Hall.', respondent: 'Napagawas na ang Arbitration Award (KP 15) sa Kaso No. {case_no}. Makuha kini sa Barangay Hall.' },
    'kp-16': { complainant: 'Narekord ang Amicable Settlement (KP 16) sa Kaso No. {case_no}. Salamat sa inyong pagkasabot.', respondent: 'Narekord ang Amicable Settlement (KP 16) sa Kaso No. {case_no}. Salamat sa inyong pagkasabot.' },
    'kp-17': { complainant: 'Adunay narekord nga Repudiation (KP 17) sa kasabutan sa Kaso No. {case_no}.', respondent: 'Adunay narekord nga Repudiation (KP 17) sa kasabutan sa Kaso No. {case_no}.' },
    'kp-18': { complainant: `Pahibalo (KP 18): Wala ka makatambong sa hearing sa Kaso No. {case_no}. Palihug tambong ${H.ceb} ug ipasabot ang hinungdan.` },
    'kp-19': { respondent: `Pahibalo (KP 19): Wala ka makatambong sa hearing sa Kaso No. {case_no}. Palihug tambong ${H.ceb} ug ipasabot ang hinungdan.` },
    'kp-20': { complainant: 'Napagawas na ang Certification to File Action (KP 20) sa Kaso No. {case_no}. Mahimo na nimong dad-on ang kaso sa korte.', respondent: 'Napagawas ang Certification to File Action sa Kaso No. {case_no}.' },
    'kp-20a': { complainant: 'Napagawas na ang Certification to File Action (KP 20-A) sa Kaso No. {case_no}. Mahimo na nimong dad-on ang kaso sa korte.', respondent: 'Napagawas ang Certification to File Action sa Kaso No. {case_no}.' },
    'kp-20b': { complainant: 'Napagawas na ang Certification to File Action (KP 20-B) sa Kaso No. {case_no}. Mahimo na nimong dad-on ang kaso sa korte.', respondent: 'Napagawas ang Certification to File Action sa Kaso No. {case_no} tungod sa imong dili pagtambong.' },
    'kp-21': { complainant: 'Napagawas ang Certification to Bar Action (KP 21) sa Kaso No. {case_no} tungod sa imong dili pagtambong.' },
    'kp-22': { respondent: 'Napagawas ang Certification to Bar Counterclaim (KP 22) sa Kaso No. {case_no} tungod sa imong dili pagtambong.' },
    'kp-23': { respondent: 'Adunay Motion for Execution (KP 23) sa Kaso No. {case_no}. Makadawat ka og pahibalo sa hearing.', complainant: 'Narekord ang imong Motion for Execution (KP 23) sa Kaso No. {case_no}.' },
    'kp-24': { complainant: `Hearing sa Motion for Execution (KP 24), Kaso No. {case_no}: ${H.ceb}.`, respondent: `Hearing sa Motion for Execution (KP 24), Kaso No. {case_no}: ${H.ceb}. Palihug tambong.` },
    'kp-25': { respondent: 'Pahibalo sa Execution (KP 25), Kaso No. {case_no}: palihug tumana ang kasabutan/award sulod sa lima (5) ka adlaw.', complainant: 'Napagawas ang Notice of Execution (KP 25) sa Kaso No. {case_no}.' },
  },
};

// Recorded service (officer's return): sent to the other party (and the receiver when it was left with someone).
const SERVICE = {
  fil: {
    served: 'Ang {form} para kay {served_to} sa Kaso Blg. {case_no} ay naihatid noong {served_date}{received}.',
    refused: 'Ang {form} para kay {served_to} sa Kaso Blg. {case_no} ay tinanggihang tanggapin noong {served_date}.',
    not_found: 'Hindi pa naihatid ang {form} para kay {served_to} sa Kaso Blg. {case_no} (hindi natagpuan noong {served_date}). Susubukan muli.',
    received: '; tinanggap ni {received_by}',
  },
  en: {
    served: 'The {form} for {served_to} in Case No. {case_no} was served on {served_date}{received}.',
    refused: 'The {form} for {served_to} in Case No. {case_no} was refused on {served_date}.',
    not_found: 'The {form} for {served_to} in Case No. {case_no} could not be served yet (not found on {served_date}). It will be tried again.',
    received: '; received by {received_by}',
  },
  ceb: {
    served: 'Ang {form} para kang {served_to} sa Kaso No. {case_no} naihatod niadtong {served_date}{received}.',
    refused: 'Ang {form} para kang {served_to} sa Kaso No. {case_no} gibalibaran pagdawat niadtong {served_date}.',
    not_found: 'Wala pa maihatod ang {form} para kang {served_to} sa Kaso No. {case_no} (wala makit-i niadtong {served_date}). Sulayan pag-usab.',
    received: '; gidawat ni {received_by}',
  },
};
const HOW = {
  personal: 'Personally received',
  substituted: 'Left with someone at the home (of suitable age)',
  refused: 'Refused to receive',
  not_found: 'Not found / not served yet',
  posted: 'Posted at the residence',
};

// Saved wording (settings kp_form_<lang>_<form>_<who>) or the standard one.
async function texts(lang) {
  const rows = await db.q("SELECT key, value FROM settings WHERE key LIKE 'kp_form_%'");
  const saved = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  const out = {};
  for (const [form, f] of Object.entries(FORMS)) {
    out[form] = {};
    for (const w of f.who) {
      const v = saved[`kp_form_${lang}_${form}_${w}`];
      out[form][w] = v && v.trim() ? v : (DEFAULTS[lang] && DEFAULTS[lang][form] && DEFAULTS[lang][form][w]) || DEFAULTS.en[form][w];
    }
  }
  return out;
}

// "For your information" copy to the other party, when the barangay decides they should know too.
const INFORM = {
  fil: 'Para sa inyong kaalaman: naipalabas ang {form} sa Kaso Blg. {case_no} ({complainant} laban kay {respondent}).',
  en: 'For your information: the {form} in Case No. {case_no} ({complainant} vs. {respondent}) has been issued.',
  ceb: 'Alang sa imong kasayuran: napagawas ang {form} sa Kaso No. {case_no} ({complainant} batok kang {respondent}).',
};
// The parties a form is not addressed to (they may be informed if needed).
const informOf = (f) => ['complainant', 'respondent'].filter((s) => !f.who.includes(s));

module.exports = { FORMS, DEFAULTS, SERVICE, HOW, texts, INFORM, informOf };
