// Website content (news, officials, services, transparency documents, projects,
// emergency info, gallery, FAQs). Each item is a row in the "content" table holding
// its fields as JSON, described by the collection definitions below.
const db = require('../db');
const u = require('./util');
const files = require('./files');

const POST_CATEGORIES = ['Community announcement', 'Meeting schedule', 'Public consultation', 'Health program', 'Clean-up activity', 'Disaster and weather advisory', 'Jobs and livelihood', 'Government announcement', 'Event'];
const OFFICIAL_GROUPS = ['Punong Barangay', 'Sangguniang Barangay', 'Barangay Secretary and Treasurer', 'Sangguniang Kabataan', 'Barangay Health Workers', 'Barangay Tanod', 'Office Staff'];
const SERVICE_CATEGORIES = ['Certificates and clearances', 'Permits and business', 'Peace and order', 'Social services', 'Health', 'Other services'];
const FAQ_CATEGORIES = ['Certificates and clearances', 'Permits and business', 'Community and blotter', 'Health and social services', 'Emergency and disaster', 'General information'];
const DISCLOSURE_CATEGORIES = ['Annual Barangay Budget', 'Barangay Financial Report', 'Summary of Income and Expenditures', '20% National Tax Allotment Utilization', 'Annual Procurement Plan', 'Notices of Award', 'Other Disclosure Documents'];
const PROJECT_CATEGORIES = ['Infrastructure', 'Road and drainage', 'Health and sanitation', 'Youth development', 'Livelihood assistance', 'Environmental program', 'Other'];
const PROJECT_STATUSES = ['Ongoing', 'Planned', 'Completed'];
const HOTLINE_CATEGORIES = ['Barangay', 'Police', 'Fire', 'Ambulance and health', 'Disaster response', 'National hotlines', 'Utilities', 'Other'];
const HAZARDS = ['Flood-prone', 'Landslide-prone', 'Storm surge', 'Fire-prone', 'Other'];
const ALBUMS = ['Events and activities', 'Community projects', 'Historical photographs'];
const FEEDBACK_TYPES = ['Complaint', 'Community problem', 'Suggestion', 'Request for assistance', 'Feedback'];
const FEEDBACK_STATUSES = ['received', 'in progress', 'resolved', 'closed'];

const pos = (list, v) => { const i = list.indexOf(v); return i < 0 ? 999 : i; };
const num = (v) => (v == null || v === '' ? 9999 : Number(v));
const str = (v) => String(v || '');

const COLLECTIONS = {
  post: {
    label: 'News and announcements', singular: 'post', icon: 'fa-newspaper',
    fields: [
      { key: 'title', label: 'Title', type: 'text', required: true },
      { key: 'category', label: 'Category', type: 'select', options: POST_CATEGORIES, required: true },
      { key: 'date', label: 'Date posted', type: 'date', default: () => u.today() },
      { key: 'event_date', label: 'Event or meeting date', type: 'date', help: 'For meetings, consultations and events. They appear in the events calendar.' },
      { key: 'event_time', label: 'Time and venue', type: 'text', help: 'e.g. 9:00 AM, Barangay Covered Court' },
      { key: 'summary', label: 'Short summary', type: 'textarea', help: 'One or two sentences shown on the news list.' },
      { key: 'body', label: 'Full text', type: 'richtext' },
      { key: 'image', label: 'Photo', type: 'image' },
      { key: 'pinned', label: 'Important notice (shown at the top of the homepage)', type: 'checkbox' },
      { key: 'published', label: 'Published (visible on the website)', type: 'checkbox', default: true },
    ],
    columns: ['title', 'category', 'date'],
    sort: (a, b) => str(b.date).localeCompare(str(a.date)) || b.id - a.id,
  },
  official: {
    label: 'Officials and staff', singular: 'official', icon: 'fa-user-tie',
    fields: [
      { key: 'name', label: 'Full name', type: 'text', required: true, help: 'e.g. Hon. Juan Dela Cruz' },
      { key: 'position', label: 'Position', type: 'text', required: true, help: 'e.g. Punong Barangay, Kagawad, Barangay Tanod' },
      { key: 'group', label: 'Group', type: 'select', options: OFFICIAL_GROUPS, required: true },
      { key: 'responsibilities', label: 'Responsibilities', type: 'textarea' },
      { key: 'phone', label: 'Contact number', type: 'text' },
      { key: 'email', label: 'Email', type: 'text' },
      { key: 'photo', label: 'Photo', type: 'image' },
      { key: 'sort', label: 'Order within the group', type: 'number', help: 'Lower numbers are listed first.' },
      { key: 'level', label: 'Row on the organizational chart', type: 'select', options: ['1', '2', '3', '4', '5', '6'], help: '1 = top row. Leave empty to place by group (Punong Barangay on top, then Kagawads, then secretary, treasurer and SK, then the rest).' },
    ],
    columns: ['name', 'position', 'group'],
    sort: (a, b) => pos(OFFICIAL_GROUPS, a.group) - pos(OFFICIAL_GROUPS, b.group) || num(a.sort) - num(b.sort) || str(a.name).localeCompare(str(b.name)),
  },
  service: {
    label: 'Services', singular: 'service', icon: 'fa-hand-holding-heart',
    fields: [
      { key: 'name', label: 'Service name', type: 'text', required: true },
      { key: 'category', label: 'Category', type: 'select', options: SERVICE_CATEGORIES, required: true },
      { key: 'summary', label: 'Short description', type: 'textarea' },
      { key: 'requirements', label: 'Requirements', type: 'lines', help: 'One requirement per line.' },
      { key: 'fee', label: 'Fee', type: 'text', help: 'Leave empty to use the fee of the linked document template.' },
      { key: 'processing_time', label: 'Processing time', type: 'text', help: 'e.g. 15 to 30 minutes' },
      { key: 'who', label: 'Who may apply', type: 'text' },
      { key: 'steps', label: 'How to apply', type: 'lines', help: 'One step per line.' },
      { key: 'template', label: 'Online request form', type: 'select', options: 'templates', help: 'Link to a document template so residents can request it online.' },
      { key: 'form', label: 'Downloadable form (PDF)', type: 'pdf' },
      { key: 'sort', label: 'Display order', type: 'number' },
      { key: 'active', label: 'Shown on the website', type: 'checkbox', default: true },
    ],
    columns: ['name', 'category', 'processing_time'],
    sort: (a, b) => pos(SERVICE_CATEGORIES, a.category) - pos(SERVICE_CATEGORIES, b.category) || num(a.sort) - num(b.sort) || str(a.name).localeCompare(str(b.name)),
  },
  faq: {
    label: 'FAQs', singular: 'FAQ', icon: 'fa-circle-question',
    fields: [
      { key: 'question', label: 'Question', type: 'text', required: true, help: 'e.g. How do I request a Barangay Clearance?' },
      { key: 'category', label: 'Category', type: 'select', options: FAQ_CATEGORIES, required: true },
      { key: 'answer', label: 'Answer', type: 'richtext', required: true },
      { key: 'sort', label: 'Display order', type: 'number', help: 'Lower numbers appear first.' },
      { key: 'featured', label: 'Featured (pinned near the top of the FAQ page)', type: 'checkbox' },
      { key: 'published', label: 'Published (visible on the website)', type: 'checkbox', default: true },
    ],
    columns: ['question', 'category'],
    sort: (a, b) => (b.featured ? 1 : 0) - (a.featured ? 1 : 0) || pos(FAQ_CATEGORIES, a.category) - pos(FAQ_CATEGORIES, b.category) || num(a.sort) - num(b.sort) || a.id - b.id,
  },
  disclosure: {
    label: 'Transparency documents', singular: 'document', icon: 'fa-scale-balanced',
    fields: [
      { key: 'title', label: 'Title', type: 'text', required: true },
      { key: 'category', label: 'Category', type: 'select', options: DISCLOSURE_CATEGORIES, required: true },
      { key: 'period', label: 'Reporting period', type: 'text', required: true, help: 'e.g. CY 2026, 1st Quarter 2026, January to June 2026' },
      { key: 'year', label: 'Year', type: 'number', required: true },
      { key: 'file', label: 'PDF copy', type: 'pdf', required: true },
      { key: 'date', label: 'Date posted', type: 'date', default: () => u.today() },
    ],
    columns: ['title', 'category', 'period'],
    sort: (a, b) => num(b.year) - num(a.year) || str(b.date).localeCompare(str(a.date)) || b.id - a.id,
  },
  project: {
    label: 'Programs and projects', singular: 'project', icon: 'fa-helmet-safety',
    fields: [
      { key: 'title', label: 'Project or program name', type: 'text', required: true },
      { key: 'category', label: 'Category', type: 'select', options: PROJECT_CATEGORIES, required: true },
      { key: 'status', label: 'Status', type: 'select', options: PROJECT_STATUSES, required: true },
      { key: 'budget', label: 'Budget (PHP)', type: 'number' },
      { key: 'fund_source', label: 'Source of funds', type: 'text' },
      { key: 'location', label: 'Location', type: 'text' },
      { key: 'start_date', label: 'Start date', type: 'date' },
      { key: 'end_date', label: 'Target or completion date', type: 'date' },
      { key: 'progress', label: 'Progress (%)', type: 'number' },
      { key: 'description', label: 'Description', type: 'richtext' },
      { key: 'photos', label: 'Project photos', type: 'images' },
    ],
    columns: ['title', 'category', 'status'],
    sort: (a, b) => pos(PROJECT_STATUSES, a.status) - pos(PROJECT_STATUSES, b.status) || str(b.start_date).localeCompare(str(a.start_date)) || b.id - a.id,
  },
  hotline: {
    label: 'Emergency hotlines', singular: 'hotline', icon: 'fa-phone-volume',
    fields: [
      { key: 'name', label: 'Office or service', type: 'text', required: true },
      { key: 'category', label: 'Category', type: 'select', options: HOTLINE_CATEGORIES, required: true },
      { key: 'number', label: 'Phone number(s)', type: 'text', required: true },
      { key: 'notes', label: 'Notes', type: 'text' },
      { key: 'featured', label: 'Show on the homepage', type: 'checkbox' },
      { key: 'sort', label: 'Display order', type: 'number' },
    ],
    columns: ['name', 'category', 'number'],
    sort: (a, b) => pos(HOTLINE_CATEGORIES, a.category) - pos(HOTLINE_CATEGORIES, b.category) || num(a.sort) - num(b.sort) || str(a.name).localeCompare(str(b.name)),
  },
  evacuation: {
    label: 'Evacuation centers', singular: 'evacuation center', icon: 'fa-house-flood-water',
    fields: [
      { key: 'name', label: 'Name', type: 'text', required: true },
      { key: 'location', label: 'Location', type: 'text' },
      { key: 'capacity', label: 'Capacity', type: 'text', help: 'e.g. 80 families' },
      { key: 'contact', label: 'Contact person / number', type: 'text' },
      { key: 'notes', label: 'Notes', type: 'text' },
    ],
    columns: ['name', 'location', 'capacity'],
    sort: (a, b) => str(a.name).localeCompare(str(b.name)),
  },
  hazard: {
    label: 'Hazard-prone areas', singular: 'hazard area', icon: 'fa-triangle-exclamation',
    fields: [
      { key: 'area', label: 'Area or sitio', type: 'text', required: true },
      { key: 'hazard', label: 'Hazard', type: 'select', options: HAZARDS, required: true },
      { key: 'risk', label: 'Risk level', type: 'select', options: ['High', 'Moderate', 'Low'] },
      { key: 'notes', label: 'Notes', type: 'text' },
    ],
    columns: ['area', 'hazard', 'risk'],
    sort: (a, b) => pos(HAZARDS, a.hazard) - pos(HAZARDS, b.hazard) || str(a.area).localeCompare(str(b.area)),
  },
  photo: {
    label: 'Gallery', singular: 'photo', icon: 'fa-images',
    fields: [
      { key: 'title', label: 'Title', type: 'text', required: true },
      { key: 'album', label: 'Album', type: 'select', options: ALBUMS, required: true },
      { key: 'image', label: 'Photo', type: 'image', required: true },
      { key: 'date', label: 'Date taken', type: 'date' },
      { key: 'caption', label: 'Caption', type: 'text' },
    ],
    columns: ['title', 'album', 'date'],
    sort: (a, b) => str(b.date).localeCompare(str(a.date)) || b.id - a.id,
  },
};

// Single pages edited from "Website → Page content". Stored in settings.
const SITE_PAGES = [
  { group: 'Homepage', fields: [
    { key: 'welcome_message', label: 'Welcome message from the Punong Barangay', type: 'richtext' },
  ] },
  { group: 'About the barangay', fields: [
    { key: 'about_history', label: 'History and background', type: 'richtext' },
    { key: 'about_vision', label: 'Vision', type: 'richtext' },
    { key: 'about_mission', label: 'Mission', type: 'richtext' },
    { key: 'about_profile', label: 'Barangay profile', type: 'richtext', help: 'Economy, landmarks, schools, churches and other facts.' },
    { key: 'land_area', label: 'Land area', type: 'text', help: 'e.g. 245 hectares' },
    { key: 'about_location', label: 'Geographic location', type: 'richtext' },
    { key: 'about_boundaries', label: 'Boundaries', type: 'richtext', help: 'What lies to the north, south, east and west.' },
    { key: 'map_embed', label: 'Map', type: 'map', help: 'In Google Maps: Share → Embed a map → Copy HTML, then paste it here.' },
    { key: 'org_chart', label: 'Organizational chart (image)', type: 'image' },
  ] },
  { group: 'Emergency information', fields: [
    { key: 'bdrrmc', label: 'Barangay Disaster Risk Reduction and Management Committee', type: 'richtext' },
    { key: 'emergency_procedures', label: 'Emergency procedures', type: 'richtext' },
    { key: 'preparedness', label: 'Disaster preparedness guide', type: 'richtext' },
  ] },
  { group: 'Official social media', dynamicSocials: true, fields: [] },
  { group: 'Policies', fields: [
    { key: 'privacy_notice', label: 'Privacy notice', type: 'richtext' },
    { key: 'terms_of_use', label: 'Terms of use', type: 'richtext' },
    { key: 'accessibility', label: 'Accessibility statement', type: 'richtext' },
  ] },
];

// Accepts a pasted Google Maps or OpenStreetMap embed (link or full <iframe>) and keeps only a safe link.
function cleanMapEmbed(v) {
  const s = String(v || '').trim();
  const m = s.match(/src="([^"]+)"/) || [null, s];
  const url = m[1].replace(/&amp;/g, '&');
  return /^https:\/\/(www\.google\.com\/maps\/embed\?|www\.openstreetmap\.org\/export\/embed\.html\?)[^"'<>\s]+$/.test(url) ? url : '';
}

async function optionsFor(field) {
  if (field.options === 'templates') {
    const rows = await db.q('SELECT id, name FROM templates WHERE active ORDER BY category, name');
    return rows.map((r) => ({ value: String(r.id), label: r.name }));
  }
  return (field.options || []).map((o) => ({ value: o, label: o }));
}

async function resolveFields(type) {
  const out = [];
  for (const f of COLLECTIONS[type].fields) out.push(f.type === 'select' ? { ...f, options: await optionsFor(f) } : f);
  return out;
}

const parse = (row) => {
  // JSONB comes back as an object from node-postgres and PGlite, and as text from older drivers.
  let data = row.data;
  if (typeof data === 'string') {
    try { data = JSON.parse(data || '{}'); } catch (e) { data = {}; }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) data = {};
  return { ...data, id: row.id, created_at: row.created_at, updated_at: row.updated_at };
};

async function list(type, { all = false } = {}) {
  const def = COLLECTIONS[type];
  let rows = (await db.q('SELECT * FROM content WHERE type=$1', [type])).map(parse);
  if (!all) {
    if (type === 'post' || type === 'faq') rows = rows.filter((r) => r.published !== false);
    if (type === 'service') rows = rows.filter((r) => r.active !== false);
  }
  return rows.sort(def.sort);
}

async function get(type, id) {
  const row = await db.one('SELECT * FROM content WHERE type=$1 AND id=$2', [type, u.toInt(id)]);
  return row ? parse(row) : null;
}

function fileIds(type, data) {
  const ids = [];
  for (const f of COLLECTIONS[type].fields) {
    if (f.type === 'image' || f.type === 'pdf') ids.push(data[f.key]);
    if (f.type === 'images') ids.push(...(data[f.key] || []));
  }
  return ids.map(Number).filter(Boolean);
}

// Builds an item from a submitted form. Returns { item, errors }.
async function save(type, id, body, uploads, selection) {
  const fields = await resolveFields(type);
  const existing = id ? await get(type, id) : {};
  if (id && !existing) return { errors: ['Item not found'] };
  let resident;
  if (type === 'official' && (!id || selection !== undefined || body.name !== existing.name)) {
    resident = await require('./official-links').choose(body.name, selection);
    if (resident === false) return {errors:['Select a current resident.']};
  }
  const data = {};
  const added = [];
  const errors = [];
  try {
    for (const f of fields) {
      const v = body[f.key];
      switch (f.type) {
        case 'checkbox': data[f.key] = !!v; break;
        case 'number': { const n = parseFloat(v); data[f.key] = Number.isFinite(n) ? n : null; break; }
        case 'date': data[f.key] = /^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : null; break;
        case 'richtext': data[f.key] = u.sanitizeHtml(v).trim() || null; break;
        case 'lines': data[f.key] = String(v || '').split('\n').map((x) => x.trim()).filter(Boolean).join('\n') || null; break;
        case 'select': data[f.key] = f.options.some((o) => o.value === v) ? v : null; break;
        case 'image': case 'pdf': {
          const up = uploads.find((x) => x.fieldname === f.key);
          if (up) { data[f.key] = await files.save(up, { kind: f.type }); added.push(data[f.key]); }
          else if (body[f.key + '_remove']) data[f.key] = null;
          else data[f.key] = existing[f.key] || null;
          break;
        }
        case 'images': {
          const removed = [].concat(body[f.key + '_remove'] || []).map(Number);
          const kept = (existing[f.key] || []).filter((x) => !removed.includes(Number(x)));
          for (const up of uploads.filter((x) => x.fieldname === f.key)) { const fid = await files.save(up, { kind: 'image' }); kept.push(fid); added.push(fid); }
          data[f.key] = kept;
          break;
        }
        default: data[f.key] = u.clean(v);
      }
      const empty = data[f.key] == null || data[f.key] === '' || (Array.isArray(data[f.key]) && !data[f.key].length);
      if (f.required && empty) errors.push(`${f.label} is required.`);
    }
  } catch (e) {
    await files.remove(added);
    if (e instanceof u.UserError) return { errors: [e.message] };
    throw e;
  }
  if (errors.length) {
    await files.remove(added);
    return { errors };
  }
  let row;
  if (id) {
    if (resident !== undefined) row = await db.one('UPDATE content SET data=$1, official_resident_id=$4, updated_at=now() WHERE id=$2 AND type=$3 RETURNING *',[JSON.stringify(data),existing.id,type,resident]);
    else row = await db.one('UPDATE content SET data=$1, updated_at=now() WHERE id=$2 AND type=$3 RETURNING *', [JSON.stringify(data), existing.id, type]);
    const keep = fileIds(type, data);
    await files.remove(fileIds(type, existing).filter((x) => !keep.includes(x)));
  } else {
    row = await db.one('INSERT INTO content (type, data, official_resident_id) VALUES ($1,$2,$3) RETURNING *', [type, JSON.stringify(data),resident ?? null]);
  }
  return { item: parse(row), errors: [] };
}

async function remove(type, id) {
  const item = await get(type, id);
  if (!item) return null;
  await db.q('DELETE FROM content WHERE id=$1', [item.id]);
  await files.remove(fileIds(type, item));
  return item;
}

async function add(type, data) {
  if (type === 'official') {
    const resident = await require('./official-links').choose(data.name,'auto');
    return db.one('INSERT INTO content (type,data,official_resident_id) VALUES ($1,$2,$3) RETURNING id',[type,JSON.stringify(data),resident]);
  }
  return db.one('INSERT INTO content (type, data) VALUES ($1,$2) RETURNING id', [type, JSON.stringify(data)]);
}

function allOfficialGroups(officials=[], extra=[]){const base=Array.isArray(exports.OFFICIAL_GROUPS)?exports.OFFICIAL_GROUPS:[];const fromRows=(officials||[]).map(o=>o&&o.group).filter(Boolean);return [...new Set([...base,...(extra||[]),...fromRows])];}
module.exports = { allOfficialGroups, 
  COLLECTIONS, SITE_PAGES, POST_CATEGORIES, OFFICIAL_GROUPS, SERVICE_CATEGORIES, FAQ_CATEGORIES, DISCLOSURE_CATEGORIES,
  PROJECT_CATEGORIES, PROJECT_STATUSES, HOTLINE_CATEGORIES, HAZARDS, ALBUMS, FEEDBACK_TYPES, FEEDBACK_STATUSES,
  list, get, save, remove, add, resolveFields, cleanMapEmbed,
};