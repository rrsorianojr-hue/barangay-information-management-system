// What each Katarungang Pambarangay notice/action means for the people involved, and the wording each one gets.
// Only the notices that fit the chosen action are offered (e.g. Summons: the respondent is summoned and the
// complainant is told the summons was issued). Wording in English, Filipino and Cebuano; editable in
// Blotter › Notice texts. Also the messages sent when a served notice is recorded (who received it, how).
const db = require('../db');

// who: the person(s) the notice is addressed to (complainant | respondent | other: witnesses, Pangkat members).
// Nobody else gets a copy: e.g. Notice of Hearing (Mediation) only the complainant, Summons only the respondent.
// serve: the form is a notice that is served (officer's return); serveTo: who receives it.
const FORMS = {
  'kp-7': { code: '', name: 'Complaint', who: ['complainant'], serve: false },
  'kp-8': { code: '', name: 'Notice of Hearing (Mediation)', who: ['complainant'], serve: true, serveTo: 'complainant', hearing: true },
  'kp-9': { code: '', name: 'Summons', who: ['respondent'], serve: true, serveTo: 'respondent', hearing: true },
  'kp-10': { code: '', name: 'Notice for Constitution of Pangkat', who: ['complainant', 'respondent'], serve: true, serveTo: 'both', hearing: true },
  'kp-11': { code: '', name: 'Notice to Chosen Pangkat Member', who: ['other'], serve: true, serveTo: 'other', otherLabel: 'Pangkat member' },
  'kp-12': { code: '', name: 'Notice of Hearing (Conciliation)', who: ['complainant', 'respondent'], serve: true, serveTo: 'both', hearing: true },
  'kp-13': { code: '', name: 'Subpoena', who: ['other'], serve: true, serveTo: 'other', otherLabel: 'Witness', hearing: true },
  'kp-14': { code: '', name: 'Agreement for Arbitration', who: ['complainant', 'respondent'], serve: false },
  'kp-15': { code: '', name: 'Arbitration Award', who: ['complainant', 'respondent'], serve: true, serveTo: 'both' },
  'kp-16': { code: '', name: 'Amicable Settlement', who: ['complainant', 'respondent'], serve: false },
  'kp-17': { code: '', name: 'Repudiation', who: ['complainant', 'respondent'], serve: false },
  'kp-18': { code: '', name: 'Notice of Hearing (Failure to Appear, Complainant)', who: ['complainant'], serve: true, serveTo: 'complainant', hearing: true },
  'kp-19': { code: '', name: 'Notice of Hearing (Failure to Appear, Respondent)', who: ['respondent'], serve: true, serveTo: 'respondent', hearing: true },
  'kp-20': { code: '', name: 'Certification to File Action', who: ['complainant'], serve: false },
  'kp-20a': { code: '', name: 'Certification to File Action (Pangkat)', who: ['complainant'], serve: false },
  'kp-20b': { code: '', name: 'Certification to File Action (Respondent Non-Appearance)', who: ['complainant'], serve: false },
  'kp-21': { code: '', name: 'Certification to Bar Action', who: ['complainant'], serve: true, serveTo: 'complainant' },
  'kp-22': { code: '', name: 'Certification to Bar Counterclaim', who: ['respondent'], serve: true, serveTo: 'respondent' },
  'kp-23': { code: '', name: 'Motion for Execution', who: ['respondent'], serve: true, serveTo: 'respondent' },
  'kp-24': { code: '', name: 'Notice of Hearing (Motion for Execution)', who: ['complainant', 'respondent'], serve: true, serveTo: 'both', hearing: true },
  'kp-25': { code: '', name: 'Notice of Execution', who: ['respondent'], serve: true, serveTo: 'respondent' },
};

const H = {
  en: 'on {hearing_date}, {hearing_time} at {hearing_venue}',
  fil: 'sa {hearing_date}, {hearing_time} sa {hearing_venue}',
  ceb: 'sa {hearing_date}, {hearing_time} sa {hearing_venue}',
};

// Default wording: DEFAULTS[lang][form][who] (without KP form numbers)
const DEFAULTS = {
  en: {
    'kp-7': { complainant: 'Your complaint against {respondent} is recorded, Case No. {case_no}.', respondent: 'A complaint has been filed against you by {complainant} (Case No. {case_no}). You will receive a summons.' },
    'kp-8': { complainant: `Notice of hearing for your complaint, Case No. {case_no}: ${H.en}. Please attend.` },
    'kp-9': { respondent: `Summons: You are summoned to the hearing of Case No. {case_no} filed by {complainant} ${H.en}. Please attend.`, complainant: `The summons was issued to {respondent} for Case No. {case_no}. The hearing is ${H.en}.` },
    'kp-10': { complainant: `Notice: the Pangkat ng Tagapagkasundo for Case No. {case_no} will be constituted ${H.en}. Please attend.`, respondent: `Notice: the Pangkat ng Tagapagkasundo for Case No. {case_no} will be constituted ${H.en}. Please attend.` },
    'kp-11': { other: 'Notice: you were chosen as a member of the Pangkat ng Tagapagkasundo in Case No. {case_no} ({complainant} vs. {respondent}). Please contact the Barangay Hall.' },
    'kp-12': { complainant: `Notice of Pangkat hearing, Case No. {case_no}: ${H.en}. Please attend.`, respondent: `Notice of Pangkat hearing, Case No. {case_no}: ${H.en}. Please attend.` },
    'kp-13': { other: `Subpoena: you are summoned as a witness in Case No. {case_no} ${H.en}. Please attend.` },
    'kp-14': { complainant: 'The Agreement for Arbitration in Case No. {case_no} is recorded.', respondent: 'The Agreement for Arbitration in Case No. {case_no} is recorded.' },
    'kp-15': { complainant: 'The Arbitration Award in Case No. {case_no} has been issued. You may get it at the Barangay Hall.', respondent: 'The Arbitration Award in Case No. {case_no} has been issued. You may get it at the Barangay Hall.' },
    'kp-16': { complainant: 'The Amicable Settlement in Case No. {case_no} is recorded. Thank you for settling.', respondent: 'The Amicable Settlement in Case No. {case_no} is recorded. Thank you for settling.' },
    'kp-17': { complainant: 'A Repudiation of the settlement in Case No. {case_no} was recorded.', respondent: 'A Repudiation of the settlement in Case No. {case_no} was recorded.' },
    'kp-18': { complainant: `Notice: you did not attend the hearing of Case No. {case_no}. Please appear ${H.en} and explain why.` },
    'kp-19': { respondent: `Notice: you did not attend the hearing of Case No. {case_no}. Please appear ${H.en} and explain why.` },
    'kp-20': { complainant: 'The Certification to File Action for Case No. {case_no} has been issued. You may now bring the case to court.', respondent: 'A Certification to File Action was issued for Case No. {case_no}.' },
    'kp-20a': { complainant: 'The Certification to File Action for Case No. {case_no} has been issued. You may now bring the case to court.', respondent: 'A Certification to File Action was issued for Case No. {case_no}.' },
    'kp-20b': { complainant: 'The Certification to File Action for Case No. {case_no} has been issued. You may now bring the case to court.', respondent: 'A Certification to File Action was issued for Case No. {case_no} because you did not appear.' },
    'kp-21': { complainant: 'A Certification to Bar Action was issued in Case No. {case_no} because you did not appear.' },
    'kp-22': { respondent: 'A Certification to Bar Counterclaim was issued in Case No. {case_no} because you did not appear.' },
    'kp-23': { respondent: 'A Motion for Execution was filed in Case No. {case_no}. You will receive a notice of hearing.', complainant: 'Your Motion for Execution in Case No. {case_no} is recorded.' },
    'kp-24': { complainant: `Hearing on the Motion for Execution, Case No. {case_no}: ${H.en}.`, respondent: `Hearing on the Motion for Execution, Case No. {case_no}: ${H.en}. Please attend.` },
    'kp-25': { respondent: 'Notice of Execution, Case No. {case_no}: please comply with the settlement/award within five (5) days.', complainant: 'The Notice of Execution for Case No. {case_no} has been issued.' },
  },
  fil: {
    'kp-7': { complainant: 'Naitala na ang inyong reklamo laban kay {respondent}, Kaso Blg. {case_no}.', respondent: 'May reklamong isinampa laban sa inyo si {complainant} (Kaso Blg. {case_no}). Makakatanggap kayo ng patawag.' },
    'kp-8': { complainant: `Abiso ng pagdinig para sa inyong reklamo, Kaso Blg. {case_no}: ${H.fil}. Mangyaring dumalo.` },
    'kp-9': { respondent: `Patawag (Summons): Kayo ay ipinatatawag sa pagdinig ng Kaso Blg. {case_no} na isinampa ni {complainant} ${H.fil}. Mangyaring dumalo.`, complainant: `Naipalabas na ang patawag kay {respondent} para sa Kaso Blg. {case_no}. Ang pagdinig ay ${H.fil}.` },
    'kp-10': { complainant: `Abiso: Bubuuin ang Pangkat ng Tagapagkasundo para sa Kaso Blg. {case_no} ${H.fil}. Mangyaring dumalo.`, respondent: `Abiso: Bubuuin ang Pangkat ng Tagapagkasundo para sa Kaso Blg. {case_no} ${H.fil}. Mangyaring dumalo.` },
    'kp-11': { other: 'Abiso: Kayo ay napili bilang kasapi ng Pangkat ng Tagapagkasundo sa Kaso Blg. {case_no} ({complainant} laban kay {respondent}). Mangyaring makipag-ugnayan sa Barangay Hall.' },
    'kp-12': { complainant: `Abiso ng pagdinig ng Pangkat, Kaso Blg. {case_no}: ${H.fil}. Mangyaring dumalo.`, respondent: `Abiso ng pagdinig ng Pangkat, Kaso Blg. {case_no}: ${H.fil}. Mangyaring dumalo.` },
    'kp-13': { other: `Subpoena: Kayo ay ipinatatawag bilang saksi sa Kaso Blg. {case_no} ${H.fil}. Mangyaring dumalo.` },
    'kp-14': { complainant: 'Naitala ang Kasunduan sa Arbitrasyon sa Kaso Blg. {case_no}.', respondent: 'Naitala ang Kasunduan sa Arbitrasyon sa Kaso Blg. {case_no}.' },
    'kp-15': { complainant: 'Nailabas na ang Arbitration Award sa Kaso Blg. {case_no}. Maaari itong kunin sa Barangay Hall.', respondent: 'Nailabas na ang Arbitration Award sa Kaso Blg. {case_no}. Maaari itong kunin sa Barangay Hall.' },
    'kp-16': { complainant: 'Naitala ang Amicable Settlement sa Kaso Blg. {case_no}. Salamat sa inyong pagkakasundo.', respondent: 'Naitala ang Amicable Settlement sa Kaso Blg. {case_no}. Salamat sa inyong pagkakasundo.' },
    'kp-17': { complainant: 'May naitalang Repudiation sa kasunduan sa Kaso Blg. {case_no}.', respondent: 'May naitalang Repudiation sa kasunduan sa Kaso Blg. {case_no}.' },
    'kp-18': { complainant: `Abiso: Hindi kayo nakadalo sa pagdinig ng Kaso Blg. {case_no}. Mangyaring dumalo ${H.fil} at ipaliwanag ang dahilan.` },
    'kp-19': { respondent: `Abiso: Hindi kayo nakadalo sa pagdinig ng Kaso Blg. {case_no}. Mangyaring dumalo ${H.fil} at ipaliwanag ang dahilan.` },
    'kp-20': { complainant: 'Naipalabas na ang Certification to File Action sa Kaso Blg. {case_no}. Maaari na ninyong dalhin ang kaso sa korte.', respondent: 'Naipalabas ang Certification to File Action sa Kaso Blg. {case_no}.' },
    'kp-20a': { complainant: 'Naipalabas na ang Certification to File Action sa Kaso Blg. {case_no}. Maaari na ninyong dalhin ang kaso sa korte.', respondent: 'Naipalabas ang Certification to File Action sa Kaso Blg. {case_no}.' },
    'kp-20b': { complainant: 'Naipalabas na ang Certification to File Action sa Kaso Blg. {case_no}. Maaari na ninyong dalhin ang kaso sa korte.', respondent: 'Naipalabas ang Certification to File Action sa Kaso Blg. {case_no} dahil sa hindi ninyo pagdalo.' },
    'kp-21': { complainant: 'Naipalabas ang Certification to Bar Action sa Kaso Blg. {case_no} dahil sa hindi ninyo pagdalo.' },
    'kp-22': { respondent: 'Naipalabas ang Certification to Bar Counterclaim sa Kaso Blg. {case_no} dahil sa hindi ninyo pagdalo.' },
    'kp-23': { respondent: 'May Motion for Execution sa Kaso Blg. {case_no}. Makakatanggap kayo ng abiso ng pagdinig.', complainant: 'Naitala ang inyong Motion for Execution sa Kaso Blg. {case_no}.' },
    'kp-24': { complainant: `Pagdinig sa Motion for Execution, Kaso Blg. {case_no}: ${H.fil}.`, respondent: `Pagdinig sa Motion for Execution, Kaso Blg. {case_no}: ${H.fil}. Mangyaring dumalo.` },
    'kp-25': { respondent: 'Abiso ng Execution sa Kaso Blg. {case_no}: mangyaring tuparin ang kasunduan/award sa loob ng limang (5) araw.', complainant: 'Naipalabas ang Notice of Execution sa Kaso Blg. {case_no}.' },
  },
  ceb: {
    'kp-7': { complainant: 'Narekord na ang imong reklamo batok kang {respondent}, Kaso No. {case_no}.', respondent: 'Adunay reklamo nga gipasaka batok kanimo ni {complainant} (Kaso No. {case_no}). Makadawat ka og patawag.' },
    'kp-8': { complainant: `Pahibalo sa hearing sa imong reklamo, Kaso No. {case_no}: ${H.ceb}. Palihug tambong.` },
    'kp-9': { respondent: `Patawag (Summons): Gipatawag ka sa hearing sa Kaso No. {case_no} nga gipasaka ni {complainant} ${H.ceb}. Palihug tambong.`, complainant: `Napagawas na ang patawag ngadto kang {respondent} alang sa Kaso No. {case_no}. Ang hearing kay ${H.ceb}.` },
    'kp-10': { complainant: `Pahibalo: Tukuron ang Pangkat ng Tagapagkasundo alang sa Kaso No. {case_no} ${H.ceb}. Palihug tambong.`, respondent: `Pahibalo: Tukuron ang Pangkat ng Tagapagkasundo alang sa Kaso No. {case_no} ${H.ceb}. Palihug tambong.` },
    'kp-11': { other: 'Pahibalo: Napili ka isip membro sa Pangkat ng Tagapagkasundo sa Kaso No. {case_no} ({complainant} batok kang {respondent}). Palihug kontaka ang Barangay Hall.' },
    'kp-12': { complainant: `Pahibalo sa hearing sa Pangkat, Kaso No. {case_no}: ${H.ceb}. Palihug tambong.`, respondent: `Pahibalo sa hearing sa Pangkat, Kaso No. {case_no}: ${H.ceb}. Palihug tambong.` },
    'kp-13': { other: `Subpoena: Gipatawag ka isip saksi sa Kaso No. {case_no} ${H.ceb}. Palihug tambong.` },
    'kp-14': { complainant: 'Narekord ang Kasabutan sa Arbitrasyon sa Kaso No. {case_no}.', respondent: 'Narekord ang Kasabutan sa Arbitrasyon sa Kaso No. {case_no}.' },
    'kp-15': { complainant: 'Napagawas na ang Arbitration Award sa Kaso No. {case_no}. Makuha kini sa Barangay Hall.', respondent: 'Napagawas na ang Arbitration Award sa Kaso No. {case_no}. Makuha kini sa Barangay Hall.' },
    'kp-16': { complainant: 'Narekord ang Amicable Settlement sa Kaso No. {case_no}. Salamat sa inyong pagkasabot.', respondent: 'Narekord ang Amicable Settlement sa Kaso No. {case_no}. Salamat sa inyong pagkasabot.' },
    'kp-17': { complainant: 'Adunay narekord nga Repudiation sa kasabutan sa Kaso No. {case_no}.', respondent: 'Adunay narekord nga Repudiation sa kasabutan sa Kaso No. {case_no}.' },
    'kp-18': { complainant: `Pahibalo: Wala ka makatambong sa hearing sa Kaso No. {case_no}. Palihug tambong ${H.ceb} ug ipasabot ang hinungdan.` },
    'kp-19': { respondent: `Pahibalo: Wala ka makatambong sa hearing sa Kaso No. {case_no}. Palihug tambong ${H.ceb} ug ipasabot ang hinungdan.` },
    'kp-20': { complainant: 'Napagawas na ang Certification to File Action sa Kaso No. {case_no}. Mahimo na nimong dad-on ang kaso sa korte.', respondent: 'Napagawas ang Certification to File Action sa Kaso No. {case_no}.' },
    'kp-20a': { complainant: 'Napagawas na ang Certification to File Action sa Kaso No. {case_no}. Mahimo na nimong dad-on ang kaso sa korte.', respondent: 'Napagawas ang Certification to File Action sa Kaso No. {case_no}.' },
    'kp-20b': { complainant: 'Napagawas na ang Certification to File Action sa Kaso No. {case_no}. Mahimo na nimong dad-on ang kaso sa korte.', respondent: 'Napagawas ang Certification to File Action sa Kaso No. {case_no} tungod sa imong dili pagtambong.' },
    'kp-21': { complainant: 'Napagawas ang Certification to Bar Action sa Kaso No. {case_no} tungod sa imong dili pagtambong.' },
    'kp-22': { respondent: 'Napagawas ang Certification to Bar Counterclaim sa Kaso No. {case_no} tungod sa imong dili pagtambong.' },
    'kp-23': { respondent: 'Adunay Motion for Execution sa Kaso No. {case_no}. Makadawat ka og pahibalo sa hearing.', complainant: 'Narekord ang imong Motion for Execution sa Kaso No. {case_no}.' },
    'kp-24': { complainant: `Hearing sa Motion for Execution, Kaso No. {case_no}: ${H.ceb}.`, respondent: `Hearing sa Motion for Execution, Kaso No. {case_no}: ${H.ceb}. Palihug tambong.` },
    'kp-25': { respondent: 'Pahibalo sa Execution, Kaso No. {case_no}: palihug tumana ang kasabutan/award sulod sa lima (5) ka adlaw.', complainant: 'Napagawas ang Notice of Execution sa Kaso No. {case_no}.' },
  },
};

// Recorded service (officer's return): sent to the other party (and the receiver when it was left with someone).
const SERVICE = {
  en: {
    served: 'The {form} for {served_to} in Case No. {case_no} was served on {served_date}{received}.',
    refused: 'The {form} for {served_to} in Case No. {case_no} was refused on {served_date}.',
    not_found: 'The {form} for {served_to} in Case No. {case_no} could not be served yet (not found on {served_date}). It will be tried again.',
    received: '; received by {received_by}',
  },
  fil: {
    served: 'Ang {form} para kay {served_to} sa Kaso Blg. {case_no} ay naihatid noong {served_date}{received}.',
    refused: 'Ang {form} para kay {served_to} sa Kaso Blg. {case_no} ay tinanggihang tanggapin noong {served_date}.',
    not_found: 'Hindi pa naihatid ang {form} para kay {served_to} sa Kaso Blg. {case_no} (hindi natagpuan noong {served_date}). Susubukan muli.',
    received: '; tinanggap ni {received_by}',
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

// Strip legacy "(KP 9)" / "(KP 20-A)" tags from any previously saved texts in settings.
const stripKpCode = (v) => String(v || '').replace(/\s*\(\s*(?:Summons,\s*)?KP\s*\d+[A-Za-z-]*\s*\)/gi, '').replace(/\s{2,}/g, ' ').trim();

// Saved wording (settings kp_form_<lang>_<form>_<who>) or the standard one.
async function texts(lang) {
  const l = DEFAULTS[lang] ? lang : 'en';
  const rows = await db.q("SELECT key, value FROM settings WHERE key LIKE 'kp_form_%'");
  const saved = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  const out = {};
  for (const [form, f] of Object.entries(FORMS)) {
    out[form] = {};
    for (const w of f.who) {
      const v = saved[`kp_form_${l}_${form}_${w}`];
      out[form][w] = v && v.trim() ? stripKpCode(v) : (DEFAULTS[l] && DEFAULTS[l][form] && DEFAULTS[l][form][w]) || DEFAULTS.en[form][w];
    }
  }
  return out;
}

// "For your information" copy to the other party, when the barangay decides they should know too.
const INFORM = {
  en: 'For your information: the {form} in Case No. {case_no} ({complainant} vs. {respondent}) has been issued.',
  fil: 'Para sa inyong kaalaman: naipalabas ang {form} sa Kaso Blg. {case_no} ({complainant} laban kay {respondent}).',
  ceb: 'Alang sa imong kasayuran: napagawas ang {form} sa Kaso No. {case_no} ({complainant} batok kang {respondent}).',
};

// The parties a form is not addressed to (they may be informed if needed).
const informOf = (f) => ['complainant', 'respondent'].filter((s) => !f.who.includes(s));

module.exports = { FORMS, DEFAULTS, SERVICE, HOW, texts, INFORM, informOf };