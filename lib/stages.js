// Progress of a requested or issued document, told to the resident (portal, text, email) in English, Filipino, or Cebuano.
const STAGES_BY_LANG = {
  en: [
    ['received', 'Received', 'We received your request and are checking it.'],
    ['processing', 'Being prepared', 'Your document is being prepared.'],
    ['signature', 'Waiting for signature', 'Your document is waiting for the signature of the barangay official.'],
    ['needs_info', 'Needs more information', 'We need more information or a requirement from you. Please contact or visit the barangay hall.'],
    ['ready', 'Ready for pickup', 'Your document is ready for pickup at the barangay hall.'],
    ['released', 'Released', 'Your document has been released. Thank you.'],
  ],
  fil: [
    ['received', 'Natanggap na', 'Natanggap na namin ang inyong kahilingan at kasalukuyang sinusuri ito.'],
    ['processing', 'Inihahanda na', 'Kasalukuyan nang inihahanda ang inyong dokumento.'],
    ['signature', 'Naghihintay ng pirma', 'Naghihintay na lamang ng pirma ng opisyal ng barangay ang inyong dokumento.'],
    ['needs_info', 'Kailangan ng karagdagang impormasyon', 'Kailangan namin ng karagdagang impormasyon o dokumento mula sa inyo. Mangyaring makipag-ugnayan o pumunta sa barangay hall.'],
    ['ready', 'Handa nang kunin', 'Handa nang kunin ang inyong dokumento sa barangay hall.'],
    ['released', 'Naibigay na', 'Naibigay na ang inyong dokumento. Maraming salamat po.'],
  ],
  ceb: [
    ['received', 'Nadawat na', 'Nadawat na namo ang imong hangyo ug gisusi na kini.'],
    ['processing', 'Giandam na', 'Giandam na karon ang imong dokumento.'],
    ['signature', 'Nagpaabot og pirma', 'Nagpaabot na lang og pirma sa opisyal sa barangay ang imong dokumento.'],
    ['needs_info', 'Nagkinahanglan og dugang impormasyon', 'Nagkinahanglan kami og dugang impormasyon o rekisitos gikan kanimo. Palihug kontaka o adtoa ang barangay hall.'],
    ['ready', 'Andam na kuhaon', 'Andam na kuhaon ang imong dokumento sa barangay hall.'],
    ['released', 'Nahatag na', 'Nahatag na ang imong dokumento. Daghang salamat.'],
  ],
};

const STAGES = STAGES_BY_LANG.en;
const LABEL = Object.fromEntries(STAGES.map(([k, l]) => [k, l]));
const TEXT = Object.fromEntries(STAGES.map(([k, , t]) => [k, t]));

const TEXT_BY_LANG = Object.fromEntries(
  Object.entries(STAGES_BY_LANG).map(([lang, list]) => [lang, Object.fromEntries(list.map(([k, , t]) => [k, t]))])
);
const PREFIX_BY_LANG = {
  en: { update: 'Update on your', fee: 'Fee: PHP' },
  fil: { update: 'Update sa inyong', fee: 'Bayarin: PHP' },
  ceb: { update: 'Update sa imong', fee: 'Bayranan: PHP' },
};

const valid = (k) => Object.hasOwn(LABEL, k);

function allowedForRequest(status, stage) {
  if (!valid(stage)) return false;
  if (status === 'pending') return ['received', 'processing', 'needs_info'].includes(stage);
  return status === 'approved' && stage !== 'received';
}

function message(docName, ref, stage, note, fee, lang = 'en') {
  const l = TEXT_BY_LANG[lang] ? lang : 'en';
  const p = PREFIX_BY_LANG[l];
  const body = (TEXT_BY_LANG[l] && TEXT_BY_LANG[l][stage]) || TEXT[stage] || '';
  return `${p.update} ${docName}${ref ? ` (${ref})` : ''}: ${body}${stage === 'ready' && Number(fee) > 0 ? ` ${p.fee} ${Number(fee).toFixed(2)}.` : ''}${note ? ' ' + note : ''}`;
}

module.exports = { STAGES, STAGES_BY_LANG, LABEL, TEXT, valid, allowedForRequest, message };
