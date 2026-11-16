// Committees, officials' committee roles, and organizational charts.
const db = require('../db');
const u = require('./util');
const content = require('./content');

const ROLES = ['Chairman', 'Vice Chairman', 'Co-Chairman', 'Member', 'Other'];
const ROLE_LEVEL = { Chairman: 1, 'Vice Chairman': 2, 'Co-Chairman': 2, Member: 3, Other: 3 };
// Where each group sits on the whole-barangay chart (1 = top row).
const GROUP_LEVEL = {
  'Punong Barangay': 1, 'Sangguniang Barangay': 2, 'Barangay Secretary and Treasurer': 3,
  'Sangguniang Kabataan': 3, 'Barangay Health Workers': 4, 'Barangay Tanod': 4, 'Office Staff': 4,
};
const LEVEL_NAMES = ['', 'Top', 'Second row', 'Third row', 'Fourth row', 'Fifth row', 'Sixth row'];

const roleLabel = (m) => (m.role === 'Other' ? m.role_other || 'Other' : m.role);
const clampLevel = (v, fallback) => { const n = parseInt(v, 10); return n >= 1 && n <= 6 ? n : fallback; };

function cleanMembership(b) {
  const role = ROLES.includes(b.role) ? b.role : null;
  if (!role) return { error: 'Choose a committee role.' };
  const role_other = role === 'Other' ? u.clean(b.role_other) : null;
  if (role === 'Other' && !role_other) return { error: 'Please specify the role when choosing "Other".' };
  return { role, role_other: role_other && role_other.slice(0, 60), level: clampLevel(b.level, ROLE_LEVEL[role]) };
}

const list = () => db.q(`SELECT c.*, (SELECT count(*)::int FROM committee_members m WHERE m.committee_id=c.id) AS members
  FROM committees c ORDER BY c.sort, c.name`);

async function members(committeeId) {
  const officials = Object.fromEntries((await content.list('official')).map((o) => [o.id, o]));
  return (await db.q('SELECT * FROM committee_members WHERE committee_id=$1 ORDER BY level, sort, id', [committeeId]))
    .filter((m) => officials[m.official_id])
    .map((m) => ({ ...m, official: officials[m.official_id], label: roleLabel(m) }))
    .sort((a, b) => a.level - b.level || ROLES.indexOf(a.role) - ROLES.indexOf(b.role) || a.sort - b.sort);
}

// { officialId: [{ committee, role label }] } for showing committees beside officials.
async function byOfficial() {
  const rows = await db.q(`SELECT m.*, c.name AS committee FROM committee_members m JOIN committees c ON c.id=m.committee_id
    ORDER BY c.sort, c.name`);
  const map = {};
  for (const m of rows) (map[m.official_id] = map[m.official_id] || []).push({ committee: m.committee, committee_id: m.committee_id, label: roleLabel(m), role: m.role });
  for (const k of Object.keys(map)) map[k].sort((a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role));
  return map;
}

// Builds chart rows. view: 'all' | 'group' | 'committee'.
async function chart(view, key) {
  const officials = await content.list('official');
  const node = (o, title) => ({ id: o.id, name: o.name, title, photo: o.photo || null });
  let title, subtitle, rows = {};
  const put = (level, n) => { (rows[level] = rows[level] || []).push(n); };

  if (view === 'committee') {
    const c = await db.one('SELECT * FROM committees WHERE id=$1', [u.toInt(key)]);
    if (!c) return null;
    title = c.name;
    subtitle = c.description || '';
    for (const m of await members(c.id)) put(m.level, node(m.official, m.label));
  } else if (view === 'group') {
    if (!content.OFFICIAL_GROUPS.includes(key)) return null;
    title = key;
    const inGroup = officials.filter((o) => o.group === key);
    // Without a chosen row, heads of the group (chairperson, chief, punong barangay...) go on top.
    const isLead = (o) => /chair|punong|chief|head|president|captain|kapitan|coordinator/i.test(o.position || '');
    const hasLead = inGroup.some(isLead);
    inGroup.forEach((o, i) => put(clampLevel(o.level, (hasLead ? isLead(o) : i === 0) ? 1 : 2), node(o, o.position)));
  } else {
    title = 'Barangay Organizational Structure';
    officials.forEach((o) => put(clampLevel(o.level, GROUP_LEVEL[o.group] || 4), node(o, o.position)));
  }
  const levels = Object.keys(rows).map(Number).sort((a, b) => a - b).map((l) => rows[l]);
  return { title, subtitle, levels };
}

module.exports = { ROLES, ROLE_LEVEL, GROUP_LEVEL, LEVEL_NAMES, roleLabel, cleanMembership, clampLevel, list, members, byOfficial, chart };
