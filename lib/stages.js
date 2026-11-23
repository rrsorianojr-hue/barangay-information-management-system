// Progress of a requested or issued document, told to the resident (portal, text, email).
const STAGES = [
  ['received', 'Received', 'We received your request and are checking it.'],
  ['processing', 'Being prepared', 'Your document is being prepared.'],
  ['signature', 'Waiting for signature', 'Your document is waiting for the signature of the barangay official.'],
  ['needs_info', 'Needs more information', 'We need more information or a requirement from you. Please contact or visit the barangay hall.'],
  ['ready', 'Ready for pickup', 'Your document is ready for pickup at the barangay hall.'],
  ['released', 'Released', 'Your document has been released. Thank you.'],
];
const LABEL = Object.fromEntries(STAGES.map(([k, l]) => [k, l]));
const TEXT = Object.fromEntries(STAGES.map(([k, , t]) => [k, t]));
const valid = (k) => !!LABEL[k];
// "Update on your Barangay Clearance (request no. 12): ready for pickup at the barangay hall. Bring your ID."
const message = (docName, ref, stage, note, fee) =>
  `Update on your ${docName}${ref ? ` (${ref})` : ''}: ${TEXT[stage]}${stage === 'ready' && Number(fee) > 0 ? ` Fee: PHP ${Number(fee).toFixed(2)}.` : ''}${note ? ' ' + note : ''}`;
module.exports = { STAGES, LABEL, TEXT, valid, message };
