// Barangay ID "In case of emergency" contact: name, relationship and phone.
// The contact can be picked from the resident's household; the relationship is worked out from
// both people's "relation to household head" (e.g. a child of the head picking the head's spouse = Mother).
const db = require('../db');
const u = require('./util');

const BLOOD_TYPES = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const RELATIONSHIPS = ['Mother', 'Father', 'Spouse', 'Son', 'Daughter', 'Brother', 'Sister', 'Grandmother', 'Grandfather', 'Grandson', 'Granddaughter', 'Aunt', 'Uncle', 'Niece', 'Nephew', 'Cousin', 'Mother-in-law', 'Father-in-law', 'Son-in-law', 'Daughter-in-law', 'Guardian', 'Relative', 'Friend', 'Neighbor', 'Other'];

const norm = (v) => String(v || '').trim().toLowerCase();
function roleOf(r, headId) {
  if (headId && r.id === headId) return 'head';
  const t = norm(r.relation_to_head);
  if (!t || /^head|^puno/.test(t)) return headId ? 'other' : 'head';
  if (/spouse|wife|husband|asawa|partner|live-in/.test(t)) return 'spouse';
  if (/grand(son|daughter|child)|apo/.test(t)) return 'grandchild';
  if (/son-in-law|daughter-in-law|manugang/.test(t)) return 'childinlaw';
  if (/son|daughter|child|anak/.test(t)) return 'child';
  if (/father|mother|parent|ama|ina|nanay|tatay/.test(t)) return 'parent';
  if (/brother|sister|sibling|kapatid/.test(t)) return 'sibling';
  return 'other';
}
const bySex = (sex, male, female, neutral) => (sex === 'Male' ? male : sex === 'Female' ? female : neutral);

// How "member" is related to "me" (what goes on my ID), or '' when it can't be told.
function relationTo(me, member, headId) {
  const a = roleOf(me, headId);
  const b = roleOf(member, headId);
  const s = member.sex;
  const table = {
    head: { spouse: 'Spouse', child: bySex(s, 'Son', 'Daughter', 'Child'), parent: bySex(s, 'Father', 'Mother', 'Parent'), sibling: bySex(s, 'Brother', 'Sister', 'Sibling'), grandchild: bySex(s, 'Grandson', 'Granddaughter', 'Grandchild'), childinlaw: bySex(s, 'Son-in-law', 'Daughter-in-law', 'Relative') },
    spouse: { head: 'Spouse', child: bySex(s, 'Son', 'Daughter', 'Child'), parent: bySex(s, 'Father-in-law', 'Mother-in-law', 'Relative'), grandchild: bySex(s, 'Grandson', 'Granddaughter', 'Grandchild') },
    child: { head: bySex(s, 'Father', 'Mother', 'Parent'), spouse: bySex(s, 'Father', 'Mother', 'Parent'), child: bySex(s, 'Brother', 'Sister', 'Sibling'), parent: bySex(s, 'Grandfather', 'Grandmother', 'Grandparent'), sibling: bySex(s, 'Uncle', 'Aunt', 'Relative') },
    parent: { head: bySex(s, 'Son', 'Daughter', 'Child'), spouse: bySex(s, 'Son-in-law', 'Daughter-in-law', 'Relative'), child: bySex(s, 'Grandson', 'Granddaughter', 'Grandchild'), parent: 'Spouse', sibling: bySex(s, 'Son', 'Daughter', 'Child') },
    sibling: { head: bySex(s, 'Brother', 'Sister', 'Sibling'), sibling: bySex(s, 'Brother', 'Sister', 'Sibling'), parent: bySex(s, 'Father', 'Mother', 'Parent'), child: bySex(s, 'Nephew', 'Niece', 'Relative') },
    grandchild: { head: bySex(s, 'Grandfather', 'Grandmother', 'Grandparent'), spouse: bySex(s, 'Grandfather', 'Grandmother', 'Grandparent'), grandchild: bySex(s, 'Brother', 'Sister', 'Sibling') },
    childinlaw: { head: bySex(s, 'Father-in-law', 'Mother-in-law', 'Relative'), spouse: bySex(s, 'Father-in-law', 'Mother-in-law', 'Relative') },
  };
  return (table[a] && table[a][b]) || (a !== 'other' && b !== 'other' ? 'Relative' : '');
}

// The other members of my household, each with the worked-out relationship and phone.
async function householdOptions(resident) {
  if (!resident || !resident.household_id) return [];
  const h = await db.one('SELECT head_resident_id FROM households WHERE id=$1', [resident.household_id]);
  const headId = h ? h.head_resident_id : null;
  const rows = await db.q(
    "SELECT id, first_name, middle_name, last_name, suffix, sex, phone, relation_to_head, birthdate FROM residents WHERE household_id=$1 AND id<>$2 AND status='active' ORDER BY id",
    [resident.household_id, resident.id || 0]);
  return rows.map((m) => ({ id: m.id, name: u.fullName(m), phone: m.phone || '', relationship: relationTo(resident, m, headId) }));
}

// The saved contact (new form) or the older one-line text.
function contactOf(extra, resident) {
  const ec = extra && extra._ec;
  if (ec && (ec.name || ec.phone)) return { name: ec.name || '', relationship: ec.relationship || '', phone: ec.phone || '', residentId: ec.resident_id || null };
  const old = (extra && (extra._emergency_contact || extra.emergency_contact)) || '';
  return { name: old, relationship: '', phone: old ? '' : (resident && resident.phone) || '', residentId: null };
}
const contactLine = (c) => [c.name, c.relationship ? `(${c.relationship})` : '', c.phone].filter(Boolean).join(' ').trim();

// Puts a contact into the extra object (also keeps the one-line text for older screens).
function setContact(extra, { name, relationship, phone, residentId }) {
  const out = { ...(extra || {}) };
  const c = { name: u.clean(name) || '', relationship: u.clean(relationship) || '', phone: u.clean(phone) || '', resident_id: u.toInt(residentId) || null };
  if (!c.name && !c.phone) { delete out._ec; delete out._emergency_contact; return out; }
  out._ec = c;
  out._emergency_contact = contactLine(c).slice(0, 160);
  return out;
}

const cleanBloodType = (v) => {
  const t = String(v || '').trim().toUpperCase().replace(/\s+/g, '').replace('POSITIVE', '+').replace('NEGATIVE', '-');
  return BLOOD_TYPES.includes(t) ? t : null;
};

module.exports = { BLOOD_TYPES, RELATIONSHIPS, relationTo, householdOptions, contactOf, contactLine, setContact, cleanBloodType };
