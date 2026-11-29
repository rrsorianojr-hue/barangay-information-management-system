// Administrator pages: user accounts, granular RBAC, barangay settings, newsletter, blotter statutes, and audit log.
const router = require('express').Router();
const bcrypt = require('bcryptjs');
const db = require('../db');
const u = require('../lib/util');
const files = require('../lib/files');
const content = require('../lib/content');
const letterhead = require('../lib/letterhead');
const ai = require('../lib/ai');

router.use(['/users', '/settings', '/newsletter'], u.requireAdmin);
router.use('/audit', u.requireModule('audit', 'view'));
router.use(['/resident-fields', '/resident-orgs'], (req, res, next) => u.requireModule('resident_fields', req.method === 'GET' ? 'view' : 'edit')(req, res, next));

/* ---------- Granular Sub-Section Definitions ---------- */

const SUBSECTION_MODULES = [
  { key: 'residents', label: 'Residents Directory & Profiles' },
  { key: 'pending_residents', label: 'New Resident Registration Approvals' },
  { key: 'households', label: 'Households & Multi-Family Links' },
  { key: 'documents', label: 'Issued Certificates & Barangay IDs' },
  { key: 'requests', label: 'Pending Document Requests' },
  { key: 'permits', label: 'Business & Barangay Permits' },
  { key: 'incidents', label: 'Barangay Blotter & KP Forms' },
  { key: 'health', label: 'Confidential Health Registry' },
  { key: 'bdrrmc', label: 'BDRRMC & Evacuation' },
  { key: 'inventory', label: 'Supplies & Equipment Inventory' },
  { key: 'events', label: 'Events & Attendance' },
  { key: 'events_all_sitios', label: 'Events: Scan & Record Attendance Across Any Sitio' },
  { key: 'messages', label: 'Text & Email Messages (Send to Residents)' },
  { key: 'schedules', label: 'Scheduled & Recurring Messages' },
  { key: 'inbox', label: 'SMS & Email Inbox (Read & Reply)' },
  { key: 'concerns', label: 'Community Concerns & Feedback' },
  { key: 'printing', label: 'Centralized Printing & Reports' },
  { key: 'cms', label: 'Website & Announcements CMS' },
  { key: 'committees', label: 'Committees & Organizational Charts' },
  { key: 'resident_fields', label: 'Custom Resident Fields, Sectors & Orgs' },
  { key: 'audit', label: 'System Audit Trail & Activity Logs' },
];

// Supports both legacy flat array ["residents"] and new granular object { residents: { view, edit, print } }
function parseGranularPermissions(raw) {
  if (raw == null || raw === '') return null; // null = unrestricted (all subsections)
  let parsed = raw;
  if (typeof raw === 'string') {
    try { parsed = JSON.parse(raw); } catch (e) { return {}; }
  }
  if (Array.isArray(parsed)) {
    const out = {};
    for (const k of parsed) out[k] = { view: true, edit: true, print: true };
    return out;
  }
  if (parsed && typeof parsed === 'object') return parsed;
  return {};
}

// Permit/certificate classification helpers
function permitCategory(type) {
  const lower = String(type || '').toLowerCase();
  if (lower.includes('permit')) return 'permit';
  if (lower.includes('certificate')) return 'certificate';
  return 'other';
}

function granularPermissionsJson(body) {
  if (body.all_modules) return null;
  const matrix = {};
  for (const mod of SUBSECTION_MODULES) {
    const v = !!body[`perm_${mod.key}_view`];
    const e = !!body[`perm_${mod.key}_edit`];
    const p = !!body[`perm_${mod.key}_print`];
    if (mod.key === 'events_all_sitios' && body.perm_scan_all_sitios) {
      matrix[mod.key] = { view: true, edit: true, print: true };
      continue;
    }
    if (v || e || p) {
      matrix[mod.key] = {
        view: v || e || p, // edit/print implies view
        edit: e,
        print: p,
      };
    }
  }
  return JSON.stringify(matrix);
}

/* ---------- Extra resident fields, Sectoral Classifications & Organization Categories ---------- */

const fields = require('../lib/resident-fields');

const PORTAL_STANDARD_FIELDS = [
  { key: 'birthdate', label: 'Birthdate & Age' },
  { key: 'sex', label: 'Sex' },
  { key: 'civil_status', label: 'Civil Status' },
  { key: 'citizenship', label: 'Citizenship' },
  { key: 'occupation', label: 'Occupation' },
  { key: 'sitio', label: 'Sitio / Purok' },
  { key: 'address', label: 'Address / Landmark' },
  { key: 'household_no', label: 'Permanent Household No.' },
  { key: 'family_head', label: 'Family Head & Relationship' },
  { key: 'phone', label: 'Mobile Number' },
  { key: 'email', label: 'Email Address' },
  { key: 'voter', label: 'Registered Voter Status' },
  { key: 'sectors', label: 'Sectoral Tags (Senior, PWD, 4Ps)' },
];

const DEFAULT_PORTAL_CONFIG = {
  layout: 'cards',
  accent: 'navy',
  welcome_note: '',
  show_stats_link: true,
  allow_requests: true,
  allow_complaints: true,
  allow_incidents: true,
  allow_eid_request: true,
  allowed_template_ids: null,
  visible_fields: [
    'birthdate', 'sex', 'civil_status', 'citizenship', 'occupation',
    'sitio', 'address', 'household_no', 'family_head', 'phone', 'email',
  ],
  show_custom_fields: true,
  show_doc_history: true,
};

function parsePortalConfig(raw) {
  if (!raw) return { ...DEFAULT_PORTAL_CONFIG };
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_PORTAL_CONFIG };
    return {
      ...DEFAULT_PORTAL_CONFIG,
      ...parsed,
      visible_fields: Array.isArray(parsed.visible_fields)
        ? parsed.visible_fields.map((x) => String(x))
        : [...DEFAULT_PORTAL_CONFIG.visible_fields],
      allowed_template_ids: Array.isArray(parsed.allowed_template_ids)
        ? parsed.allowed_template_ids.map(Number).filter((n) => Number.isInteger(n) && n > 0)
        : null,
    };
  } catch (e) {
    return { ...DEFAULT_PORTAL_CONFIG };
  }
}

function parsePortalConfigFromBody(b) {
  const validFieldKeys = new Set(PORTAL_STANDARD_FIELDS.map((f) => f.key));
  const visibleFields = [].concat(b.portal_visible_fields || [])
    .map((k) => String(k).trim())
    .filter((k) => validFieldKeys.has(k));

  const allowAllTemplates = String(b.portal_all_templates || '') === '1';
  const allowedTemplateIds = allowAllTemplates
    ? null
    : [].concat(b.portal_template_ids || [])
        .map(Number)
        .filter((n) => Number.isInteger(n) && n > 0);

  return {
    layout: ['cards', 'tabs', 'compact'].includes(b.portal_layout) ? b.portal_layout : 'cards',
    accent: ['navy', 'emerald', 'slate'].includes(b.portal_accent) ? b.portal_accent : 'navy',
    welcome_note: (u.clean(b.portal_welcome_note) || '').slice(0, 500),
    show_stats_link: String(b.portal_show_stats_link || '') === '1',
    allow_requests: String(b.portal_allow_requests || '') === '1',
    allow_complaints: String(b.portal_allow_complaints || '') === '1',
    allow_incidents: String(b.portal_allow_incidents || '') === '1',
    allow_eid_request: String(b.portal_allow_eid_request || '') === '1',
    allowed_template_ids: allowedTemplateIds,
    visible_fields: visibleFields,
    show_custom_fields: String(b.portal_show_custom_fields || '') === '1',
    show_doc_history: String(b.portal_show_doc_history || '') === '1',
  };
}

function fieldFromBody(b) {
  const type = Object.keys(fields.TYPES).includes(b.type) ? b.type : 'text';
  const group_name = Object.keys(fields.GROUPS).includes(b.group_name) ? b.group_name : 'general';
  return {
    label: u.clean(b.label),
    group_name,
    type,
    options: (type === 'select' || type === 'multiselect') ? fields.parseOptions(b.options).join('\n') : null,
    unit: type === 'number' ? u.clean(b.unit) : null,
    sort: u.toInt(b.sort) || 0,
    active: !!b.active,
  };
}

function parseOrgCategories(settingsObj) {
  if (!settingsObj || !settingsObj.org_categories) return [];
  try {
    const arr = JSON.parse(settingsObj.org_categories);
    return Array.isArray(arr) ? arr.map((x) => String(x || '').trim()).filter(Boolean) : [];
  } catch (e) {
    return String(settingsObj.org_categories).split(/[\n,]+/).map((x) => x.trim()).filter(Boolean);
  }
}

async function saveOrgCategories(list) {
  const unique = [...new Set(list.map((x) => String(x || '').trim()).filter(Boolean))];
  await db.q(
    "INSERT INTO settings (key, value) VALUES ('org_categories', $1) ON CONFLICT (key) DO UPDATE SET value = $1",
    [JSON.stringify(unique)]
  );
  u.clearSettingsCache();
  return unique;
}

router.get('/resident-fields', async (req, res) => {
  const used = {};
  const orgUsed = {};
  for (const r of await db.q("SELECT extra FROM residents WHERE extra IS NOT NULL AND extra <> '{}'")) {
    const ex = fields.extraOf(r);
    for (const k of Object.keys(ex)) used[k] = (used[k] || 0) + 1;
    if (Array.isArray(ex._orgs)) {
      ex._orgs.forEach((o) => { orgUsed[o] = (orgUsed[o] || 0) + 1; });
    }
  }
  const orgCategories = parseOrgCategories(res.locals.settings);
  res.render('resident-fields', {
    title: 'Resident fields, sectors & organizations',
    rows: await fields.all(),
    types: fields.TYPES,
    groups: fields.GROUPS,
    used,
    orgCategories,
    orgUsed,
  });
});

router.post('/resident-orgs', async (req, res) => {
  const name = u.clean(req.body.name);
  if (!name) {
    u.flash(req, 'danger', 'Please enter an organization category name.');
    return res.redirect('/resident-fields');
  }
  const list = parseOrgCategories(res.locals.settings);
  if (list.some((x) => x.toLowerCase() === name.toLowerCase())) {
    u.flash(req, 'warning', `"${name}" is already in the organization categories list.`);
  } else {
    list.push(name);
    await saveOrgCategories(list);
    await u.audit(req, 'added', 'organization category', null, name);
    u.flash(req, 'success', `Organization category "${name}" added.`);
  }
  res.redirect('/resident-fields');
});

router.post('/resident-orgs/edit', async (req, res) => {
  const oldName = String(req.body.old_name || '').trim();
  const newName = u.clean(req.body.new_name);
  if (!oldName || !newName) {
    u.flash(req, 'danger', 'Organization name cannot be empty.');
    return res.redirect('/resident-fields');
  }
  const list = parseOrgCategories(res.locals.settings).map((x) => (x === oldName ? newName : x));
  await saveOrgCategories(list);

  if (oldName !== newName) {
    for (const r of await db.q('SELECT id, extra FROM residents WHERE extra LIKE $1', ['%' + oldName + '%'])) {
      const ex = fields.extraOf(r);
      if (Array.isArray(ex._orgs) && ex._orgs.includes(oldName)) {
        ex._orgs = ex._orgs.map((o) => (o === oldName ? newName : o));
        if (ex._org_roles && ex._org_roles[oldName] !== undefined) {
          ex._org_roles[newName] = ex._org_roles[oldName];
          delete ex._org_roles[oldName];
        }
        await db.upd('residents', r.id, { extra: JSON.stringify(ex) });
      }
    }
  }
  await u.audit(req, 'updated', 'organization category', null, `${oldName} → ${newName}`);
  u.flash(req, 'success', `Organization category updated to "${newName}".`);
  res.redirect('/resident-fields');
});

router.post('/resident-orgs/delete', async (req, res) => {
  const name = String(req.body.name || '').trim();
  const list = parseOrgCategories(res.locals.settings).filter((x) => x !== name);
  await saveOrgCategories(list);
  await u.audit(req, 'deleted', 'organization category', null, name);
  u.flash(req, 'success', `Organization category "${name}" removed from the form list.`);
  res.redirect('/resident-fields');
});

router.post('/resident-fields', async (req, res) => {
  const data = fieldFromBody({ ...req.body, active: '1' });
  if (!data.label) u.flash(req, 'danger', 'Please enter the field name.');
  else if ((data.type === 'select' || data.type === 'multiselect') && !data.options) u.flash(req, 'danger', 'Enter the choices, one per line.');
  else {
    const f = await db.ins('resident_fields', data);
    await u.audit(req, 'added', 'resident field', f.id, `${f.label} (${data.group_name})`);
    u.flash(req, 'success', `Field "${f.label}" added. It now appears on the resident form, dynamic Excel import template, and population reports.`);
  }
  res.redirect('/resident-fields');
});

router.post('/resident-fields/:id', async (req, res) => {
  const id = u.toInt(req.params.id);
  const data = fieldFromBody(req.body);
  if (!data.label) u.flash(req, 'danger', 'Please enter the field name.');
  else if ((data.type === 'select' || data.type === 'multiselect') && !data.options) u.flash(req, 'danger', 'Enter the choices, one per line.');
  else {
    await db.upd('resident_fields', id, data);
    await u.audit(req, 'updated', 'resident field', id, data.label);
    u.flash(req, 'success', 'Field saved.');
  }
  res.redirect('/resident-fields');
});

router.post('/resident-fields/:id/delete', async (req, res) => {
  const id = u.toInt(req.params.id);
  const f = await db.one('SELECT * FROM resident_fields WHERE id=$1', [id]);
  if (f) {
    await db.q('DELETE FROM resident_fields WHERE id=$1', [id]);
    for (const r of await db.q('SELECT id, extra FROM residents WHERE extra LIKE $1', ['%"' + id + '"%'])) {
      const x = fields.extraOf(r);
      delete x[id];
      await db.upd('residents', r.id, { extra: JSON.stringify(x) });
    }
    await u.audit(req, 'deleted', 'resident field', id, f.label);
    u.flash(req, 'success', `Field "${f.label}" and its saved values were deleted.`);
  }
  res.redirect('/resident-fields');
});

/* ---------- User Accounts & Granular Permissions ---------- */

router.get('/users', async (req, res) => {
  const tab = req.query.tab === 'residents' ? 'residents' : 'staff';
  const qRes = String(req.query.rq || '').trim();
  const rows = await db.q("SELECT id, username, full_name, role, role_label, active, sitio_ids, permissions, created_at FROM users WHERE role <> 'resident' ORDER BY role, username");
  const residentUsers = await db.q(
    `SELECT u.id, u.username, u.full_name, u.active, u.created_at, r.id AS resident_id, r.status AS resident_status, s.name AS sitio
     FROM users u
     LEFT JOIN residents r ON r.id = u.resident_id
     LEFT JOIN sitios s ON s.id = r.sitio_id
     WHERE u.role = 'resident'
       AND ($1 = '' OR u.username ILIKE '%'||$1||'%' OR coalesce(u.full_name,'') ILIKE '%'||$1||'%')
     ORDER BY u.username LIMIT 300`,
    [qRes]
  );
  const existingRoles = [...new Set(rows.map((r) => r.role_label).filter(Boolean))];
  res.render('users', {
    title: 'User accounts',
    tab,
    rows,
    residentUsers,
    qRes,
    existingRoles,
    permissionModules: SUBSECTION_MODULES,
    parsePermissions: parseGranularPermissions,
    residentAccounts: (await db.one("SELECT count(*)::int n FROM users WHERE role='resident'")).n,
    sitios: await db.q('SELECT id, name FROM sitios ORDER BY coalesce(nullif(regexp_replace(sitio_no, \'\\D\', \'\', \'g\'), \'\'), \'999999\')::numeric, sitio_no NULLS LAST, name'),
  });
});

async function sitioAccess(body) {
  if (body.all_sitios) return null;
  const valid = (await db.q('SELECT id FROM sitios')).map((s) => s.id);
  return [].concat(body.sitio_ids || []).map(Number).filter((id) => valid.includes(id)).join(',');
}

router.post('/users/:id/sitios', async (req, res) => {
  const id = u.toInt(req.params.id);
  const row = await db.one("SELECT * FROM users WHERE id=$1 AND role='staff'", [id]);
  if (!row) u.flash(req, 'danger', 'Sitio & sub-section permissions apply to staff/custom role accounts only. Administrators have full access.');
  else {
    const access = await sitioAccess(req.body);
    const permsJson = granularPermissionsJson(req.body);
    const roleLabel = (u.clean(req.body.role_label) || '').slice(0, 60) || null;
    await db.upd('users', id, { sitio_ids: access, permissions: permsJson, role_label: roleLabel });
    await u.audit(req, 'updated permissions', 'user', id, `${row.username}: role=${roleLabel || 'Staff'}, sitios=${access === null ? 'all' : access || 'none'}`);
    u.flash(req, 'success', `Role and granular permissions updated for ${row.username}.`);
  }
  res.redirect('/users?tab=staff');
});

router.post('/users', async (req, res) => {
  const username = String(req.body.username || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const role = req.body.role === 'admin' ? 'admin' : 'staff';
  const rawRoleLabel = u.clean(req.body.role_label) || u.clean(req.body.existing_role);
  const roleLabel = role === 'admin' ? null : (rawRoleLabel ? rawRoleLabel.slice(0, 60) : null);
  if (!/^[a-z0-9._]{4,30}$/.test(username)) u.flash(req, 'danger', 'Username must be 4-30 characters: letters, numbers, dot or underscore.');
  else if (password.length < 8) u.flash(req, 'danger', 'Password must be at least 8 characters.');
  else if (await db.one('SELECT id FROM users WHERE username=$1', [username])) u.flash(req, 'danger', 'That username is already taken.');
  else {
    const row = await db.ins('users', {
      username,
      password_hash: bcrypt.hashSync(password, 10),
      full_name: u.clean(req.body.full_name),
      role,
      role_label: roleLabel,
      sitio_ids: role === 'staff' ? await sitioAccess(req.body) : null,
      permissions: role === 'staff' ? granularPermissionsJson(req.body) : null,
    });
    await u.audit(req, 'added', 'user', row.id, `${username} (${roleLabel || role})`);
    u.flash(req, 'success', 'Account created.');
  }
  res.redirect('/users?tab=staff');
});

router.post('/users/bulk-resident-accounts', async (req, res) => {
  const accounts = require('../lib/accounts');
  const sid = u.toInt(req.body.sitio_id) || null;
  const rows = await db.q(`SELECT r.* FROM residents r WHERE r.status='active' AND ($1::int IS NULL OR r.sitio_id=$1)
EOF
    AND NOT EXISTS (SELECT 1 FROM users u WHERE u.resident_id=r.id AND u.role='resident')
    ORDER BY r.last_name, r.first_name`, [sid]);
  const people = [];
  for (const r of rows) {
    const creds = await accounts.create(r);
    people.push({ name: u.fullName(r), idNo: r.barangay_id_no, ...creds, sent: '' });
  }
EOF
  if (!people.length) {
    u.flash(req, 'warning', 'All active residents in the selected scope already have online accounts.');
    return res.redirect('/users?tab=residents');
  }
  await u.audit(req, 'bulk created portal accounts', 'user', null, `${people.length} resident account(s)`);
  const settings = await u.getSettings();
EOF
  const base = `${req.protocol}://${req.get('host')}`;
  const qr = await u.qrDataUrl(base + '/login', { width: 220, margin: 1 }).catch(() => null);
  res.render('residents/login-slips', { title: 'Portal login slips', people, back: '/users?tab=residents', loginUrl: base + '/login', appUrl: base + '/download-app', qr, settings, bare: true });
});
router.post('/users/:id/toggle', async (req, res) => {
  const id = u.toInt(req.params.id);
  const tab = req.body.tab === 'residents' ? 'residents' : 'staff';
  const row = await db.one('SELECT * FROM users WHERE id=$1', [id]);
  if (!row || row.id === req.user.id) u.flash(req, 'danger', 'You cannot disable your own account.');
  else if (row.active && row.role === 'admin' && (await db.one("SELECT count(*)::int n FROM users WHERE role='admin' AND active")).n <= 1) {
    u.flash(req, 'danger', 'The last active administrator account cannot be disabled.');
  } else {
    await db.upd('users', id, { active: !row.active });
    await u.audit(req, row.active ? 'disabled' : 'enabled', 'user', id, row.username);
    u.flash(req, 'success', `Account ${row.active ? 'disabled' : 'enabled'}.`);
  }
  res.redirect('/users?tab=' + tab);
});

router.post('/users/:id/delete', async (req, res) => {
  const id = u.toInt(req.params.id);
  const row = await db.one("SELECT * FROM users WHERE id=$1 AND role <> 'resident'", [id]);
  if (!row) u.flash(req, 'danger', 'Account not found.');
  else if (row.id === req.user.id) u.flash(req, 'danger', 'You cannot delete your own account.');
  else if (row.role === 'admin' && (await db.one("SELECT count(*)::int n FROM users WHERE role='admin'")).n <= 1) u.flash(req, 'danger', 'The last administrator account cannot be deleted.');
  else {
    await db.execScript(`
      UPDATE documents SET issued_by=NULL WHERE issued_by=${row.id};
      UPDATE requests SET handled_by=NULL WHERE handled_by=${row.id};
      UPDATE permits SET created_by=NULL WHERE created_by=${row.id};
      UPDATE incidents SET created_by=NULL WHERE created_by=${row.id};
      DELETE FROM users WHERE id=${row.id};`);
    await u.audit(req, 'deleted', 'user', id, `${row.username} (${row.role})`);
    u.flash(req, 'success', `Account ${row.username} deleted.`);
  }
  res.redirect('/users?tab=staff');
});

router.post('/users/:id/password', async (req, res) => {
  const id = u.toInt(req.params.id);
  const tab = req.body.tab === 'residents' ? 'residents' : 'staff';
  const row = await db.one('SELECT * FROM users WHERE id=$1', [id]);
  const password = String(req.body.password || '');
  if (!row) u.flash(req, 'danger', 'Account not found.');
  else if (password.length < 8) u.flash(req, 'danger', 'Password must be at least 8 characters.');
  else {
    await db.upd('users', id, { password_hash: bcrypt.hashSync(password, 10) });
    await u.audit(req, 'reset password', 'user', id, row.username);
    u.flash(req, 'success', `Password reset for ${row.username}.`);
  }
  res.redirect('/users?tab=' + tab);
});

/* ---------- Barangay Settings, Control Numbers, Blotter Statutes & Reset ---------- */

const TEXT_KEYS = [
  'barangay', 'municipality', 'province', 'captain', 'secretary', 'treasurer',
  'lupon_chairman', 'lupon_secretary', 'contact', 'tagline', 'address', 'hotline',
  'email', 'office_hours', 'dpo_name', 'dpo_contact', 'id_validity_value', 'id_validity_unit',
  'hh_control_format', 'id_control_format',
  'smtp_host', 'smtp_port', 'smtp_user', 'smtp_from',
  'sms_provider', 'sms_url', 'sms_prefix', 'sms_device_id', 'sms_sim',
];
const LOGO_KEYS = ['logo_barangay', 'logo_municipal'];

/* ---------- Barangay information from a file (AI reads it, admin confirms) ---------- */

const brgyImport = require('../lib/brgy-import');
const importFields = () => [
  ...brgyImport.SETTING_FIELDS.map(([k, l]) => [k, l, false]),
  ...brgyImport.PAGE_FIELDS.map(([k, l]) => [k, l, k !== 'land_area']),
];
const officialGroup = (position) => {
  const p = String(position || '').toLowerCase();
  if (/punong|captain|chairman of the barangay/.test(p)) return 'Punong Barangay';
  if (/\bsk\b|kabataan/.test(p)) return 'Sangguniang Kabataan';
  if (/kagawad|councilor|sangguniang barangay|member/.test(p)) return 'Sangguniang Barangay';
  if (/secretary|treasurer/.test(p)) return 'Barangay Secretary and Treasurer';
  if (/health|bhw|midwife|nurse/.test(p)) return 'Barangay Health Workers';
  if (/tanod|peace/.test(p)) return 'Barangay Tanod';
  return 'Office Staff';
};

router.get('/settings/import-info', (req, res) => {
  res.render('admin/import-info', { title: 'Barangay information from a file' });
});

router.post('/settings/import-info', files.upload, async (req, res) => {
  const ups = (req.files || []).filter((f) => f.fieldname === 'info_files');
  if (!ups.length) {
    u.flash(req, 'danger', 'Please choose at least one file.');
    return res.redirect('/settings/import-info');
  }
  let proposal;
  try {
    proposal = await brgyImport.propose(ups);
  } catch (e) {
    u.flash(req, 'danger', e instanceof u.UserError ? e.message : 'The file could not be read: ' + e.message);
    return res.redirect('/settings/import-info');
  }
  const current = { ...(await u.getSettings()) };
  const existingOfficials = (await content.list('official', { all: true })).map((o) => String(o.name || '').trim().toLowerCase());
  const existingSitios = (await db.q('SELECT name FROM sitios')).map((x) => String(x.name).trim().toLowerCase());
  res.render('admin/import-info', { title: 'Review barangay information', proposal, current, fields: importFields(), existingOfficials, existingSitios });
});

router.post('/settings/import-info/apply', async (req, res) => {
  const save = (key, value) => db.q('INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=$2', [key, value]);
  const toHtml = (t) => String(t || '').trim().split(/\n{2,}/).map((p) => `<p>${u.esc(p).replace(/\n/g, '<br>')}</p>`).join('');
  const chosen = [].concat(req.body.apply || []);
  let n = 0;
  for (const [k, , long] of importFields()) {
    if (!chosen.includes(k)) continue;
    const v = String(req.body['v_' + k] || '').trim();
    if (!v) continue;
    await save(k, long ? toHtml(v) : v.slice(0, 400));
    n += 1;
  }
  const existing = (await content.list('official', { all: true })).map((o) => String(o.name || '').trim().toLowerCase());
  for (let i = 0; i < u.toInt(req.body.off_count); i++) {
    if (!req.body['off_' + i]) continue;
    const name = u.clean(req.body['off_name_' + i]);
    if (!name || existing.includes(name.toLowerCase())) continue;
    const position = u.clean(req.body['off_pos_' + i]) || '';
    await content.add('official', { name, position, group: officialGroup(position), sort: i + 1 });
    n += 1;
  }
  for (let i = 0; i < u.toInt(req.body.sit_count); i++) {
    if (!req.body['sit_' + i]) continue;
    const name = u.clean(req.body['sit_name_' + i]);
    if (!name) continue;
    const added = await db.one('INSERT INTO sitios (name, sitio_no) VALUES ($1,$2) ON CONFLICT (name) DO NOTHING RETURNING id', [name.slice(0, 60), u.clean(req.body['sit_no_' + i]) || null]);
    if (added) n += 1;
  }
  if (u.clearSettingsCache) u.clearSettingsCache();
  await u.audit(req, 'imported', 'barangay information', null, `${n} item(s) saved from an uploaded file`);
  u.flash(req, 'success', `${n} item(s) saved.`);
  res.redirect('/settings');
});

// AI keys: add as many as needed; they are tried from top to bottom.
const AI_KEYS = '_ai_keys';
async function readAiKeys() { return require('../lib/ai').savedKeys(); }
async function writeAiKeys(list) { await saveSetting(AI_KEYS, JSON.stringify(list)); }

router.post('/settings/ai-keys/add', async (req, res) => {
  const ai = require('../lib/ai');
  const provider = Object.keys(ai.PROVIDERS).includes(req.body.provider) ? req.body.provider : 'other';
  const key = String(req.body.key || '').trim();
  const base = String(req.body.base || '').trim();
  if (!key) { u.flash(req, 'danger', 'Paste the key first.'); return res.redirect('/settings#ai-keys'); }
  if (provider === 'other' && !/^https:\/\/[\w.-]+/.test(base)) { u.flash(req, 'danger', 'For "Other", give the service address (https://...).'); return res.redirect('/settings#ai-keys'); }
  const list = await readAiKeys();
  if (list.some((k) => k.key === key)) { u.flash(req, 'warning', 'That key is already in the list.'); return res.redirect('/settings#ai-keys'); }
  list.push({ id: require('crypto').randomBytes(6).toString('hex'), provider, key, label: u.clean(req.body.label) || '', model: u.clean(req.body.model) || '', base: provider === 'other' ? base : '' });
  await writeAiKeys(list);
  await u.audit(req, 'added', 'AI key', null, `${ai.PROVIDERS[provider].name}${req.body.label ? ' - ' + req.body.label : ''}`);
  u.flash(req, 'success', 'Key added. Click "Test all keys" to check it.');
  res.redirect('/settings#ai-keys');
});

router.post('/settings/ai-keys/:id/remove', async (req, res) => {
  const list = (await readAiKeys()).filter((k) => k.id !== req.params.id);
  await writeAiKeys(list);
  await u.audit(req, 'removed', 'AI key', null, req.params.id);
  u.flash(req, 'success', 'Key removed.');
  res.redirect('/settings#ai-keys');
});

router.post('/settings/ai-keys/:id/move', async (req, res) => {
  const list = await readAiKeys();
  const i = list.findIndex((k) => k.id === req.params.id);
  const j = req.body.dir === 'up' ? i - 1 : i + 1;
  if (i >= 0 && j >= 0 && j < list.length) [list[i], list[j]] = [list[j], list[i]];
  await writeAiKeys(list);
  res.redirect('/settings#ai-keys');
});

router.post('/settings/ai-test', async (req, res) => {
  res.json({ ok: true, results: await require('../lib/ai').testKeys() });
});

// AI Suggest Document Edits & AI FAQ Generator endpoints
router.post('/ai/suggest-edits', async (req, res) => {
  try {
    const out = await ai.suggestDocumentEdits({
      title: req.body.title,
      body: req.body.body,
      instruction: req.body.instruction,
    });
    res.json({ ok: true, ...out });
  } catch (e) {
    res.status(e instanceof u.UserError ? 400 : 500).json({ ok: false, error: e.message });
  }
});

router.post('/ai/generate-faqs', async (req, res) => {
  try {
    const ai = require('../lib/ai');
    const faqs = await ai.generateFaqsFromInfo({
      topic: req.body.topic,
      notes: req.body.notes,
      count: req.body.count,
    });
    res.json({ ok: true, faqs });
  } catch (e) {
    res.status(e instanceof u.UserError ? 400 : 500).json({ ok: false, error: e.message });
  }
});

router.get('/settings', async (req, res) => {
  const next = Number((await db.one("SELECT value FROM settings WHERE key='control_next'") || {}).value) || 1;
  const { formatControl } = require('../lib/docs');
  const rawLh = await letterhead.getGlobal();
  const lh = letterhead.resolveConfig(rawLh, res.locals.settings, 'auto');
  const portalTemplates = await db.q('SELECT id, name, category, fee, active FROM templates ORDER BY category, name');
  const portalConfig = parsePortalConfig(res.locals.settings.portal_config);
  const sitios = await db.q("SELECT id, name, sitio_no, hh_next, notes FROM sitios ORDER BY coalesce(nullif(regexp_replace(sitio_no, '\\D', '', 'g'), ''), '999999')::numeric, sitio_no NULLS LAST, name");
  // The number the next new household in each sitio will get (numbers of deleted households are reused).
  for (const st of sitios) st.next_hh = await require('../lib/households').nextNo(st.id);
  const statutes = await db.q('SELECT * FROM blotter_statutes ORDER BY code NULLS LAST, title');

  const hasPrivate = async (k) => Boolean(((await db.one('SELECT value FROM settings WHERE key=$1', [k])) || {}).value);
  const aiList = (await require('../lib/ai').savedKeys()).map((k) => ({ ...k, key: undefined, hint: '...' + String(k.key).slice(-4) }));
  const aiProviders = require('../lib/ai').PROVIDERS;
  const aiKeys = {
    gemini: (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY) ? 'env' : await hasPrivate('_gemini_api_key'),
    groq: process.env.GROQ_API_KEY ? 'env' : await hasPrivate('_ai_api_key'),
  };
  res.render('settings', {
    title: 'Barangay settings',
    aiKeys,
    aiList,
    aiProviders,
    controlNext: next,
    controlSample: formatControl(res.locals.settings.control_format, next),
    lh,
    lhFonts: letterhead.FONT_OPTIONS,
    lhSizes: letterhead.SIZE_OPTIONS,
    portalConfig,
    portalTemplates,
    portalStandardFields: PORTAL_STANDARD_FIELDS,
    sitios,
    statutes,
  });
});

router.post('/settings', async (req, res) => {
  const save = (key, value) => db.q('INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=$2', [key, value]);
  for (const key of TEXT_KEYS) {
    if (Object.prototype.hasOwnProperty.call(req.body, key)) {
      await save(key, String(req.body[key] || '').trim());
    }
  }
  for (const key of LOGO_KEYS) {
    const v = String([].concat(req.body[key] || '').pop());
    if (v === 'remove') await save(key, '');
    else if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v) && v.length < 700000) await save(key, v);
  }
  const format = String(req.body.control_format || '').trim();
  if (format) {
    if (/\{N+\}/.test(format) && format.length <= 40) await save('control_format', format);
    else u.flash(req, 'warning', 'The document control number format was not changed: it must contain {NNNNN} for the running number.');
  }

  // Save Permanent Sitio Numbers & Next HH Sequence
  const allSitios = await db.q('SELECT id, name, sitio_no, hh_next FROM sitios');
  const seenSitioNos = new Map();
  let dupSitioNo = null;
  const pendingSitioUpdates = [];
  for (const s of allSitios) {
    const fieldKey = `sitio_no_${s.id}`;
    const nextKey = `sitio_hh_next_${s.id}`;
    if (Object.prototype.hasOwnProperty.call(req.body, fieldKey)) {
      const val = (u.clean(req.body[fieldKey]) || '').slice(0, 30) || null;
      const nextSeq = Math.max(1, u.toInt(req.body[nextKey]) || s.hh_next || 1);
      if (val) {
        const norm = val.toLowerCase();
        if (seenSitioNos.has(norm)) dupSitioNo = val;
        else seenSitioNos.set(norm, s.id);
      }
      pendingSitioUpdates.push({ id: s.id, sitio_no: val, hh_next: nextSeq });
    }
  }
  if (dupSitioNo) {
    u.flash(req, 'warning', `Duplicate permanent sitio number "${dupSitioNo}" was not saved. Each sitio must have a unique number.`);
  } else {
    for (const item of pendingSitioUpdates) {
      await db.upd('sitios', item.id, { sitio_no: item.sitio_no, hh_next: item.hh_next });
    }
  }

  await letterhead.saveGlobal(letterhead.parseFromBody(req.body));
  await save('portal_config', JSON.stringify(parsePortalConfigFromBody(req.body)));

  u.clearSettingsCache();
  await u.audit(req, 'updated', 'settings', null, 'Barangay settings, sitio numbers & resident portal configuration');
  if (!req.session.flash) u.flash(req, 'success', 'Settings saved.');
  res.redirect('/settings');
});

router.post('/settings/control-number', async (req, res) => {
  const n = u.toInt([].concat(req.body.next).pop());
  if (!n || n < 1) u.flash(req, 'danger', 'Please enter a number of 1 or more.');
  else {
    await db.q("INSERT INTO settings (key, value) VALUES ('control_next',$1) ON CONFLICT (key) DO UPDATE SET value=$1", [String(n)]);
    u.clearSettingsCache();
    await u.audit(req, 'reset', 'control number', null, 'Next number set to ' + n);
    u.flash(req, 'success', `The next control number will use ${n}.`);
  }
  res.redirect('/settings#control');
});

// Admin-configurable Blotter Statutes
router.post('/settings/statutes', async (req, res) => {
  const code = (u.clean(req.body.code) || '').slice(0, 40) || null;
  const title = (u.clean(req.body.title) || '').slice(0, 150);
  const description = (u.clean(req.body.description) || '').slice(0, 500) || null;
  if (!title) {
    u.flash(req, 'danger', 'Please enter a blotter statute or offense title.');
  } else {
    const row = await db.ins('blotter_statutes', { code, title, description, active: true });
    await u.audit(req, 'added', 'blotter statute', row.id, `${code ? code + ' - ' : ''}${title}`);
    u.flash(req, 'success', `Blotter statute "${title}" added.`);
  }
  res.redirect('/settings#blotter');
});

router.post('/settings/statutes/:id/delete', async (req, res) => {
  const id = u.toInt(req.params.id);
  const row = await db.one('SELECT * FROM blotter_statutes WHERE id=$1', [id]);
  if (row) {
    await db.q('DELETE FROM blotter_statutes WHERE id=$1', [id]);
    await u.audit(req, 'deleted', 'blotter statute', id, row.title);
    u.flash(req, 'success', `Blotter statute "${row.title}" deleted.`);
  }
  res.redirect('/settings#blotter');
});

/* ---------- Barangay Newsletter, connected email and Facebook Page ---------- */

// Secrets are stored under keys starting with "_" so they never reach any page.
const privateSetting = async (key) => ((await db.one('SELECT value FROM settings WHERE key=$1', [key])) || {}).value || '';
const saveSetting = (key, value) => db.q('INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=$2', [key, value]);

const mailer = require('../lib/mailer');
const mailConfig = (settings) => mailer.config(settings);

const newsletterHtml = (settings, subject, message, isHtml) => `<div style="font-family:Arial,sans-serif;line-height:1.6;max-width:640px;margin:auto;">
  <h2 style="margin-bottom:8px;">${u.esc(subject)}</h2>
  <div${isHtml ? '' : ' style="white-space:pre-line;"'}>${isHtml ? message : u.esc(message)}</div>
  <hr style="margin-top:24px;border:none;border-top:1px solid #ddd;">
  <small style="color:#666;">Official newsletter of Barangay ${u.esc(settings.barangay || '')}, ${u.esc(settings.municipality || '')}.
  You receive this because your email is in the barangay resident records.</small>
</div>`;

const postToFacebook = (message, link) => require('../lib/facebook').postToPage(message, link);

// The secret shared with the barangay's Gmail relay script (made once, kept private).
async function relaySecret() {
  let sec = await privateSetting('_gmail_relay_secret');
  if (!sec) {
    sec = require('crypto').randomBytes(18).toString('hex');
    await saveSetting('_gmail_relay_secret', sec);
  }
  return sec;
}

router.post('/newsletter/gmail-relay', async (req, res) => {
  if (req.body.remove) {
    await db.q("DELETE FROM settings WHERE key='_gmail_relay_url'");
    u.flash(req, 'success', 'Gmail relay disconnected.');
    return res.redirect('/settings/connections');
  }
  const url = String(req.body.relay_url || '').trim();
  if (!/^https:\/\/script\.google(usercontent)?\.com\/.+/.test(url)) {
    u.flash(req, 'danger', 'Paste the "Web app" link from Google Apps Script. It starts with https://script.google.com/macros/s/');
    return res.redirect('/settings/connections#gmailRelay');
  }
  await saveSetting('_gmail_relay_url', url);
  if (req.body.sender_name !== undefined) await saveSetting('mail_sender_name', String(req.body.sender_name || '').trim());
  try {
    const d = await mailer.relay({ url, secret: await relaySecret() }, { action: 'quota' });
    if (d.email) await saveSetting('gmail_relay_email', d.email);
    if (u.clearSettingsCache) u.clearSettingsCache();
    u.flash(req, 'success', `Connected to Gmail (${d.email || 'barangay account'}). Emails left today: ${d.remaining}. Click "Send test" to try it.`);
  } catch (err) {
    u.flash(req, 'warning', `Saved, but the relay did not answer correctly: ${mailer.explain(err)}`);
  }
  await u.audit(req, 'updated', 'settings', null, 'Gmail relay email connection');
  res.redirect('/settings/connections#gmailRelay');
});

router.post('/newsletter/alerts/:id/delete', async (req, res) => {
  await db.q('DELETE FROM portal_alerts WHERE id=$1', [u.toInt(req.params.id)]);
  u.flash(req, 'success', 'Alert removed from the residents portal.');
  res.redirect('/newsletter#alertsList');
});

router.post('/newsletter/queue/run', async (req, res) => {
  const out = await require('../lib/email-queue').run();
  const left = out.reduce((n, r) => n + r.waiting, 0);
  u.flash(req, out.some((r) => r.error) ? 'warning' : 'success', out.length
    ? `Sent what today's allowance permits. ${left ? left + ' email(s) still waiting.' : 'Nothing is waiting.'} ${out.map((r) => r.error).filter(Boolean)[0] || ''}`
    : 'Nothing is waiting to be sent.');
  res.redirect('/newsletter#queueList');
});

// ---------- Extra Gmail accounts assigned to sitios ----------
const senders = require('../lib/senders');
// A sitio belongs to one Gmail account only: taking it here removes it from the others.
async function claimSitios(id, ids) {
  for (const o of await senders.list()) {
    if (o.id === id) continue;
    const keep = senders.sitiosOf(o).filter((x) => !ids.includes(x));
    if (keep.length !== senders.sitiosOf(o).length) await db.q('UPDATE email_senders SET sitio_ids=$1 WHERE id=$2', [keep.join(',') || null, o.id]);
  }
}
const pickedSitios = async (body) => {
  const valid = (await db.q('SELECT id FROM sitios')).map((x) => x.id);
  return [...new Set([].concat(body.sitio_ids || []).map(Number).filter((x) => valid.includes(x)))];
};

// Officials' signatures: drawn or uploaded (background removed in the browser), printed above their names.
router.get('/settings/signatures', async (req, res) => {
  const sigs = require('../lib/signatures');
  const settings = res.locals.settings || {};
  const saved = await sigs.list();
  const byKey = Object.fromEntries(saved.map((x) => [sigs.keyOf(x.name), x]));
  const people = [];
  const add = (name, position) => {
    const k = sigs.keyOf(name);
    if (!k || people.some((p) => p.key === k)) return;
    people.push({ key: k, name: String(name).trim(), position, sig: byKey[k] || null });
  };
  add(settings.captain, 'Punong Barangay');
  add(settings.secretary, 'Barangay Secretary');
  add(settings.treasurer, 'Barangay Treasurer');
  add(settings.lupon_chairman, 'Lupon Chairman');
  add(settings.lupon_secretary, 'Lupon Secretary');
  try {
    for (const o of await require('../lib/content').list('official')) add(o.name || o.title, o.position || o.subtitle || 'Barangay Official');
  } catch (e) { /* website officials not set up */ }
  for (const x of saved) add(x.name, x.position || '');
  res.render('settings-signatures', { title: 'Signatures', people });
});
router.post('/settings/signatures', async (req, res) => {
  const sigs = require('../lib/signatures');
  const name = u.clean(req.body.name);
  if (!name) { u.flash(req, 'danger', 'Type the name of the official.'); return res.redirect('/settings/signatures'); }
  const old = (await sigs.list()).find((x) => sigs.keyOf(x.name) === sigs.keyOf(name));
  if (req.body.remove) {
    if (old) { await db.q('DELETE FROM signatures WHERE id=$1', [old.id]); if (old.file_id) await files.remove(old.file_id); }
    await u.audit(req, 'removed signature', 'settings', null, name);
    u.flash(req, 'success', `Signature of ${name} removed.`);
    return res.redirect('/settings/signatures');
  }
  try {
    const fileId = await sigs.saveDataUrl(req.body.signature_data, `signature-${sigs.keyOf(name).replace(/ /g, '-')}.png`);
    if (old) {
      await db.q('UPDATE signatures SET file_id=$1, position=$2, name=$3, updated_by=$4, updated_at=now() WHERE id=$5', [fileId, u.clean(req.body.position) || old.position, name, req.user.id, old.id]);
      if (old.file_id) await files.remove(old.file_id);
    } else {
      await db.ins('signatures', { name, position: u.clean(req.body.position), file_id: fileId, updated_by: req.user.id });
    }
    await u.audit(req, 'saved signature', 'settings', null, name);
    u.flash(req, 'success', `Signature of ${name} saved. It now prints above the name on documents, KP forms and IDs.`);
  } catch (e) {
    if (!(e instanceof u.UserError)) throw e;
    u.flash(req, 'danger', e.message);
  }
  res.redirect('/settings/signatures');
});

router.post('/settings/email-notify', async (req, res) => {
  await saveSetting('email_notify_requests', req.body.email_notify_requests ? '1' : '0');
  if (u.clearSettingsCache) u.clearSettingsCache();
  u.flash(req, 'success', req.body.email_notify_requests ? 'Residents will also get request updates by email.' : 'Request updates by email turned off.');
  res.redirect('/settings/connections#gmailRelay');
});

router.post('/settings/email-senders', async (req, res) => {
  const ids = await pickedSitios(req.body);
  const row = await db.ins('email_senders', { label: u.clean(req.body.label) || 'Sitio Gmail', secret: senders.newSecret(), sitio_ids: ids.join(',') || null });
  await claimSitios(row.id, ids);
  await u.audit(req, 'added', 'settings', row.id, `Gmail account for sitios: ${row.label}`);
  u.flash(req, 'success', `"${row.label}" added. Now set up its Gmail script (steps below) and paste its Web app link.`);
  res.redirect('/settings/connections#sender' + row.id);
});

router.post('/settings/email-senders/:id', async (req, res) => {
  const s = await senders.get(req.params.id);
  if (!s) return res.redirect('/settings/connections#gmailRelay');
  if (req.body.remove) {
    await db.q('DELETE FROM email_senders WHERE id=$1', [s.id]);
    // anything still waiting for this account goes out from the main barangay Gmail
    await db.q('UPDATE email_queue SET sender_id=NULL WHERE sender_id=$1 AND done_at IS NULL', [s.id]);
    await u.audit(req, 'removed', 'settings', s.id, `Gmail account for sitios: ${s.label}`);
    u.flash(req, 'success', `"${s.label}" removed. Its sitios use the main barangay Gmail again.`);
    return res.redirect('/settings/connections#gmailRelay');
  }
  const ids = await pickedSitios(req.body);
  const url = String(req.body.url || '').trim();
  if (url && !/^https:\/\/script\.google(usercontent)?\.com\/.+/.test(url)) {
    u.flash(req, 'danger', 'Paste the "Web app" link from Google Apps Script. It starts with https://script.google.com/macros/s/');
    return res.redirect('/settings/connections#sender' + s.id);
  }
  await db.upd('email_senders', s.id, { label: u.clean(req.body.label) || s.label, sitio_ids: ids.join(',') || null, ...(url ? { url } : {}) });
  await claimSitios(s.id, ids);
  const fresh = await senders.get(s.id);
  if (fresh.url) {
    try {
      const d = await mailer.relay({ url: fresh.url, secret: fresh.secret }, { action: 'quota' });
      if (d.email) await db.q('UPDATE email_senders SET email=$1 WHERE id=$2', [d.email, s.id]);
      u.flash(req, 'success', `Saved. Connected to ${d.email || 'the Gmail account'}; emails left today: ${d.remaining}.`);
    } catch (err) {
      u.flash(req, 'warning', `Saved, but the Gmail script did not answer correctly: ${mailer.explain(err)}`);
    }
  } else u.flash(req, 'success', 'Saved. Paste the Web app link to start using this Gmail.');
  await u.audit(req, 'updated', 'settings', s.id, `Gmail account for sitios: ${fresh.label}`);
  res.redirect('/settings/connections#sender' + s.id);
});


router.post('/settings/birthdays', async (req, res) => {
  const mode = ['both', 'sms', 'email', 'off'].includes(req.body.birthday_greeting_mode)
    ? req.body.birthday_greeting_mode
    : 'both';
  const tpl = String(req.body.birthday_greeting_template || '').trim();
  for (const [k, v] of [['birthday_greeting_mode', mode], ['birthday_greeting_template', tpl]]) {
    await db.q(
      'INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value',
      [k, v]
    );
  }
  await u.audit(req, 'updated', 'settings', 0, 'Automated birthday greeting settings (' + mode + ')');
  u.flash(req, 'success', 'Birthday greeting settings saved.');
  res.redirect('/settings/connections#birthdays');
});

router.post('/settings/birthdays/run', async (req, res) => {
  const out = await require('../lib/birthdays').run({ force: true });
  if (out.note && !out.sent) {
    u.flash(req, 'warning', out.note);
  } else {
    u.flash(req, 'success', `Birthday check complete: ${out.sent} greeting(s) queued/sent, ${out.skipped} already sent or without contact details.`);
  }
  res.redirect('/settings/connections#birthdays');
});

router.get('/settings/connections', async (req, res) => {
  const settings = res.locals.settings || {};
  const cfg = await mailConfig(settings);
  const callsMod = require('./calls');
  await callsMod.ensureCallTables();
  const callRelayToken = await callsMod.getCallRelayToken();
  const pendingCalls = await db.q("SELECT * FROM call_queue WHERE status='pending' ORDER BY created_at DESC LIMIT 10");
  const birthdaysMod = require('../lib/birthdays');
  const todayBirthdays = await birthdaysMod.todaysCelebrants();
  const birthdayDefaultTemplate = birthdaysMod.DEFAULT_TEMPLATE;
  res.render('settings-connections', {
    title: 'Connections',
    callRelayToken,
    pendingCalls,
    todayBirthdays,
    birthdayDefaultTemplate,
    smtpReady: !!cfg,
    mailProvider: (cfg || {}).provider || '',
    relaySet: !!(await privateSetting('_gmail_relay_url')),
    relayScript: mailer.relayScript(await relaySecret()),
    fbPageId: await privateSetting('_fb_page_id'),
    fbReady: !!((await privateSetting('_fb_page_id')) && (await privateSetting('_fb_page_token'))),
    ...(await require('./sms').setupData(settings)),
    emailSenders: (await senders.list()).map((x) => ({ ...x, script: mailer.relayScript(x.secret), sitios: senders.sitiosOf(x) })),
    allSitios: await db.q('SELECT id, name, sitio_no FROM sitios ORDER BY name'),
  });
});

router.get('/newsletter', async (req, res) => {
  const sitios = await db.q('SELECT id, name, sitio_no FROM sitios ORDER BY name');
  const emailCount = (await db.one("SELECT count(DISTINCT lower(trim(email)))::int n FROM residents WHERE status='active' AND email LIKE '%_@_%'")).n;
  const bySitio = await db.q("SELECT sitio_id, count(DISTINCT lower(trim(email)))::int n FROM residents WHERE status='active' AND email LIKE '%_@_%' GROUP BY sitio_id");
  res.render('admin/newsletter', {
    title: 'Newsletter',
    sitios,
    emailCount,
    sitioCounts: Object.fromEntries(bySitio.map((r) => [r.sitio_id, r.n])),
    smtpReady: !!(await mailConfig(res.locals.settings || {})),
    mailProvider: ((await mailConfig(res.locals.settings || {})) || {}).provider || '',
    brevoSet: !!(await privateSetting('_brevo_api_key')),
    smtpPassSet: !!(await privateSetting('_smtp_pass')),
    relaySet: !!(await privateSetting('_gmail_relay_url')),
    smsReady: !!(await require('../lib/sms').config(res.locals.settings || {})),
    phoneCount: (await db.one("SELECT count(*)::int n FROM residents WHERE status='active' AND regexp_replace(phone, '[^0-9]', '', 'g') ~ '9[0-9]{9}$'")).n,
    relayScript: mailer.relayScript(await relaySecret()),
    queue: await db.q('SELECT id, subject, sent_count, total, last_error, created_at, done_at FROM email_queue ORDER BY id DESC LIMIT 8'),
    alerts: await db.q('SELECT a.*, us.username FROM portal_alerts a LEFT JOIN users us ON us.id=a.created_by ORDER BY a.id DESC LIMIT 10'),
    fbPageId: await privateSetting('_fb_page_id'),
    fbReady: !!((await privateSetting('_fb_page_id')) && (await privateSetting('_fb_page_token'))),
    audienceOrgs: await require('../lib/audience').orgNames(),
  });
});

router.post('/newsletter/email-settings', async (req, res) => {
  for (const key of ['smtp_host', 'smtp_port', 'smtp_user', 'smtp_from']) {
    await saveSetting(key, String(req.body[key] || '').trim());
  }
  const pass = String(req.body.smtp_pass || '');
  if (pass.trim()) await saveSetting('_smtp_pass', pass.replace(/\s+/g, ''));
  if (req.body.clear_pass) await db.q("DELETE FROM settings WHERE key='_smtp_pass'");
  u.clearSettingsCache && u.clearSettingsCache();
  await u.audit(req, 'updated', 'settings', null, 'Newsletter email connection');
  u.flash(req, 'success', 'Email connection saved.');
  res.redirect('/settings/connections');
});

router.post('/newsletter/brevo', async (req, res) => {
  if (req.body.remove) {
    await db.q("DELETE FROM settings WHERE key='_brevo_api_key'");
    u.flash(req, 'success', 'Brevo disconnected.');
    return res.redirect('/settings/connections');
  }
  const key = String(req.body.brevo_key || '').trim();
  if (key) await saveSetting('_brevo_api_key', key);
  await saveSetting('mail_sender_email', String(req.body.sender_email || '').trim());
  await saveSetting('mail_sender_name', String(req.body.sender_name || '').trim());
  if (u.clearSettingsCache) u.clearSettingsCache();
  await u.audit(req, 'updated', 'settings', null, 'Brevo email connection');
  u.flash(req, 'success', 'Brevo saved. Click "Send test" to check it.');
  res.redirect('/settings/connections');
});

router.post('/newsletter/test-email', async (req, res) => {
  const settings = await u.getSettings();
  const cfg = await mailConfig(settings);
  if (!cfg) {
    u.flash(req, 'danger', 'Connect an email first: the Gmail relay (recommended), Brevo, or an email server.');
    return res.redirect('/settings/connections');
  }
  const to = String(req.body.to || '').trim() || cfg.senderEmail;
  try {
    await mailer.send(cfg, { noRecord: true, to: [to], subject: 'Test email from the barangay system', text: 'The barangay newsletter email connection works.', html: '<p>The barangay newsletter email connection works.</p>' });
    const via = { gmail: 'the barangay Gmail', brevo: 'Brevo' }[cfg.provider] || 'the email server';
    u.flash(req, 'success', `Test email sent to ${to} using ${via}. Check the inbox (and spam folder).`);
  } catch (err) {
    console.error('Test email failed: ' + err.message);
    u.flash(req, 'danger', `The test email failed: ${mailer.explain(err)} (details: ${String(err.message).slice(0, 160)})`);
  }
  res.redirect('/settings/connections');
});

router.post('/newsletter/facebook', async (req, res) => {
  if (req.body.disconnect) {
    await db.q("DELETE FROM settings WHERE key IN ('_fb_page_id','_fb_page_token')");
    u.flash(req, 'success', 'Facebook Page disconnected.');
    return res.redirect('/settings/connections');
  }
  const pageId = String(req.body.fb_page_id || '').trim();
  const token = String(req.body.fb_page_token || '').trim();
  if (pageId) await saveSetting('_fb_page_id', pageId);
  if (token) await saveSetting('_fb_page_token', token);
  if (token || pageId) {
    try {
      const id = await privateSetting('_fb_page_id');
      const tk = await privateSetting('_fb_page_token');
      const r = await fetch(`https://graph.facebook.com/v19.0/${encodeURIComponent(id)}?fields=name&access_token=${encodeURIComponent(tk)}`);
      const data = await r.json().catch(() => ({}));
      if (!r.ok || data.error) throw new Error((data.error && data.error.message) || `Facebook returned ${r.status}`);
      u.flash(req, 'success', `Connected to the Facebook Page "${data.name}".`);
    } catch (err) {
      u.flash(req, 'warning', `Saved, but Facebook did not accept the connection: ${err.message}`);
    }
  }
  await u.audit(req, 'updated', 'settings', null, 'Facebook Page connection');
  res.redirect('/settings/connections');
});

router.post('/newsletter', files.upload, async (req, res) => {
  const subject = u.clean(req.body.subject);
  const messageHtml = u.sanitizeHtml(String(req.body.message || ''), { allowCid: true });
  const message = messageHtml.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim();
  const uploads = req.files || [];
  const inline = uploads.filter((f) => f.fieldname === 'inline_images').map((f, i) => ({ filename: f.originalname, content: f.buffer, contentType: f.mimetype, cid: `inline${i}@newsletter` }));
  const attached = uploads.filter((f) => f.fieldname === 'attachments').map((f) => ({ filename: f.originalname, content: f.buffer, contentType: f.mimetype }));
  // the portal post's sitios (older forms: sitio_ids)
  const sitioIds = [].concat(req.body.portal_sitio_ids || req.body.sitio_ids || []).map(Number).filter(Boolean);
  const sendEmail = !!req.body.send_email;
  const sendFacebook = !!req.body.send_facebook;
  const sendPortal = !!req.body.send_portal;
  const sendSms = !!req.body.send_sms;
  const settings = await u.getSettings();
  // Optional filters (sex, age, sectors, household heads, organizations) for the text and email.
  // Who receives what: the portal post goes to its sitios; the text and the email each have their own
  // sitios / chosen residents / filters, or the same people for both ("same people get both").
  const audienceLib = require('../lib/audience');
  const ids = (k) => [].concat(req.body[k] || []).map(Number).filter(Boolean);
  const samePeople = !(sendSms && sendEmail) || req.body.same_people !== '0';
  const smsFilters = audienceLib.parse(req.body, 'sms_');
  const smsMatched = sendSms || (sendEmail && samePeople && sendSms) ? await audienceLib.find(ids('sms_sitio_ids'), smsFilters) : [];
  const emPrefix = sendSms && samePeople ? 'sms_' : 'em_';
  const emFilters = audienceLib.parse(req.body, emPrefix);
  const emMatched = sendEmail ? (emPrefix === 'sms_' ? smsMatched : await audienceLib.find(ids('em_sitio_ids'), emFilters)) : [];
  const matched = smsMatched;
  const nlFilters = smsFilters;
  const filtered = !audienceLib.isEmpty(smsFilters) || !audienceLib.isEmpty(emFilters);

  if (!subject || (!message && !inline.length)) {
    u.flash(req, 'danger', 'Please provide both a subject and a message.');
    return res.redirect('/newsletter');
  }
  if (!sendEmail && !sendFacebook && !sendPortal && !sendSms) {
    u.flash(req, 'danger', 'Choose at least one way to send: residents portal, text message, email or Facebook.');
    return res.redirect('/newsletter');
  }

  const results = [];
  let failed = false;

  if (sendPortal) {
    // Shown in every resident account's portal (or only the chosen sitios); pictures become public links.
    let portalHtml = messageHtml;
    for (const part of inline) {
      const id = await files.save({ originalname: part.filename, mimetype: part.contentType, size: part.content.length, buffer: part.content }, { kind: 'image', isPublic: true });
      portalHtml = portalHtml.split(`cid:${part.cid}`).join(`/files/${id}`);
    }
    for (const a of attached) {
      try {
        const id = await files.save({ originalname: a.filename, mimetype: a.contentType, size: a.content.length, buffer: a.content }, { kind: 'any', isPublic: true });
        portalHtml += `<p><a href="/files/${id}" target="_blank" rel="noopener">&#128206; ${u.esc(a.filename)}</a></p>`;
      } catch (e) {
        results.push(`"${a.filename}" was not added to the portal post (only pictures and PDF files can be shown there).`);
      }
    }
    await db.ins('portal_alerts', { title: subject, body_html: portalHtml, urgent: !!req.body.urgent, sitio_ids: sitioIds.length ? sitioIds.join(',') : null, created_by: req.user.id });
    const n = (await db.one(
      `SELECT count(*)::int n FROM users us LEFT JOIN residents r ON r.id = us.resident_id
       WHERE us.role='resident' AND (cardinality($1::int[]) = 0 OR r.sitio_id = ANY($1::int[]))`, [sitioIds])).n;
    results.push(`Posted in the residents portal${req.body.urgent ? ' as URGENT' : ''} (${n} resident account(s) will see it).`);
    await u.audit(req, 'posted portal alert', 'newsletter', null, `"${subject}"`);
  }

  if (sendEmail) {
    const cfg = await mailConfig(settings);
    if (!cfg) {
      failed = true;
      results.push('Email not sent: connect the barangay email first.');
    } else {
      const recipients = [...new Set(emMatched.map((r) => String(r.email || '').trim().toLowerCase()).filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)))].map((email) => ({ email }));
      if (!recipients.length) {
        results.push('No active residents with an email address matched.');
      } else {
        let bodyHtml = messageHtml;
        let inlineParts = inline;
        if (cfg.provider === 'brevo' && inline.length) {
          // Brevo: pictures are shown from the website instead of being attached inside the email.
          const base = `${req.protocol}://${req.get('host')}`;
          for (const part of inline) {
            const id = await files.save({ originalname: part.filename, mimetype: part.contentType, size: part.content.length, buffer: part.content }, { kind: 'image', isPublic: true });
            bodyHtml = bodyHtml.split(`cid:${part.cid}`).join(`${base}/files/${id}`);
          }
          inlineParts = [];
        }
        // formal opening for everyone (blind copies): "Dear Residents of Barangay …,"
        const G = require('../lib/greet');
        const gl = G.langOf(req.body.greet_lang || settings.kp_lang);
        bodyHtml = `<p>${u.esc(G.W[gl].dear)} ${u.esc({ fil: 'mga Residente ng Barangay', en: 'Residents of Barangay', ceb: 'mga Residente sa Barangay' }[gl])} ${u.esc(settings.barangay || '')},</p>` + bodyHtml
          + `<p>${u.esc(G.W[gl].regards)}<br>Office of the Punong Barangay</p>`;
        const html = newsletterHtml(settings, subject, bodyHtml, true);
        // Into the waiting list, then send what today's allowance permits (the rest goes out automatically later).
        const queue = require('../lib/email-queue');
        const out = await queue.sendNow({ subject, html, text: message, attachments: [...inlineParts, ...attached], recipients: recipients.map((r) => r.email) });
        const sent = out.sent;
        results.push(`Email sent to ${sent} of ${recipients.length} resident address(es).`);
        if (out.waiting && !out.error) results.push(`${out.waiting} more will be sent automatically when the daily email allowance resets.`);
        if (out.error) {
          failed = true;
          results.push(`${out.waiting} not sent yet: ${out.error}`);
        }
        await u.audit(req, 'sent newsletter', 'newsletter', null, `"${subject}" emailed to ${sent} of ${recipients.length}`);
      }
    }
  }

  if (sendSms) {
    // Text message to residents' mobile numbers (same sitios as chosen above).
    const sms = require('../lib/sms');
    try {
      const smsBody = String(req.body.sms_text || '').trim() || `${subject}: ${message}`.replace(/[ \t]+/g, ' ').trim();
      // one formal text per number, greeting each person by name (shared numbers: one text naming everyone)
      const greet = require('../lib/greet');
      const r = await greet.sendPersonal({ rows: matched, text: (req.body.urgent ? 'URGENT: ' : '') + smsBody, lang: greet.langOf(req.body.greet_lang || settings.kp_lang), kind: 'newsletter', userId: req.user.id });
      results.push(greet.summary(r));
      if (r.error) failed = true;
      await u.audit(req, 'sent text message', 'newsletter', null, `"${subject}" to ${r.total} number(s)`);
    } catch (err) {
      failed = true;
      results.push(`Text message not sent: ${err.message}`);
    }
  }

  if (sendFacebook) {
    try {
      const base = `${req.protocol}://${req.get('host')}`;
      await postToFacebook(`${subject}\n\n${message}`, req.body.fb_link ? base + '/news' : '');
      results.push('Posted to the Facebook Page.');
      await u.audit(req, 'posted to Facebook', 'newsletter', null, `"${subject}"`);
    } catch (err) {
      failed = true;
      results.push(`Facebook post failed: ${err.message}`);
    }
  }

  if (sendSms) results.unshift(`Text: ${smsMatched.length} resident(s)${audienceLib.isEmpty(smsFilters) ? '' : ' (' + audienceLib.describe(smsFilters) + ')'}.`);
  if (sendEmail && !(sendSms && samePeople)) results.unshift(`Email: ${emMatched.length} resident(s)${audienceLib.isEmpty(emFilters) ? '' : ' (' + audienceLib.describe(emFilters) + ')'}.`);
  if (sendSms && sendEmail && samePeople) results.unshift('Same people for text and email.');
  u.flash(req, failed ? 'warning' : 'success', results.join(' '));
  res.redirect('/newsletter');
});

/* ---------- Complete Data & Template Wipe ---------- */

const RESET_PHRASE = 'DELETE ALL DATA';
const RECORD_SEQUENCES = [
  'residents', 'households', 'families', 'documents', 'requests', 'permits', 'permit_logs',
  'incidents', 'incident_logs', 'feedback', 'feedback_logs', 'notifications', 'audit_log', 'health_cases',
];


router.get('/settings/db-health', async (req, res) => {
  const schemaSql = require('fs').readFileSync(require('path').join(__dirname, '..', 'schema.sql'), 'utf8');
  const repaired = [];
  const errors = [];

  // Run schema.sql idempotently so any missing tables/columns/indexes are created automatically
  try {
    await db.execScript(schemaSql);
    repaired.push('Executed schema.sql idempotent table & column checks.');
  } catch (e) {
    errors.push('Schema sync warning: ' + e.message);
  }

  // Gather live table stats & integrity checks
  const tables = await db.q("SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY table_name");
  const stats = [];
  for (const t of tables) {
    const c = await db.one(`SELECT count(*)::int AS n FROM "${t.table_name}"`);
    stats.push({ table: t.table_name, rows: c ? c.n : 0 });
  }

  // Check for orphaned foreign keys and clean up safely if ?fix=1
  const orphanSitios = (await db.one('SELECT count(*)::int AS n FROM residents r WHERE r.sitio_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM sitios s WHERE s.id = r.sitio_id)')).n;
  const orphanHh = (await db.one('SELECT count(*)::int AS n FROM residents r WHERE r.household_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM households h WHERE h.id = r.household_id)')).n;
  const orphanAtt = (await db.one('SELECT count(*)::int AS n FROM event_attendance a WHERE NOT EXISTS (SELECT 1 FROM events e WHERE e.id = a.event_id) OR NOT EXISTS (SELECT 1 FROM residents r WHERE r.id = a.resident_id)')).n;
  const pendingSms = (await db.one('SELECT count(*)::int AS n FROM sms_queue WHERE done_at IS NULL')).n;
  const pendingEmail = (await db.one('SELECT count(*)::int AS n FROM email_queue WHERE done_at IS NULL')).n;

  if (req.query.fix === '1') {
    if (orphanSitios > 0) {
      await db.q('UPDATE residents SET sitio_id=NULL WHERE sitio_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM sitios s WHERE s.id = residents.sitio_id)');
      repaired.push(`Cleared ${orphanSitios} invalid sitio reference(s) on residents.`);
    }
    if (orphanHh > 0) {
      await db.q('UPDATE residents SET household_id=NULL, family_id=NULL WHERE household_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM households h WHERE h.id = residents.household_id)');
      repaired.push(`Cleared ${orphanHh} invalid household reference(s) on residents.`);
    }
    if (orphanAtt > 0) {
      await db.q('DELETE FROM event_attendance a WHERE NOT EXISTS (SELECT 1 FROM events e WHERE e.id = a.event_id) OR NOT EXISTS (SELECT 1 FROM residents r WHERE r.id = a.resident_id)');
      repaired.push(`Removed ${orphanAtt} orphaned attendance row(s).`);
    }
  }

  res.json({
    ok: errors.length === 0,
    repaired,
    errors,
    integrity: {
      orphan_sitio_refs: orphanSitios,
      orphan_household_refs: orphanHh,
      orphan_attendance_rows: orphanAtt,
      pending_sms_queue: pendingSms,
      pending_email_queue: pendingEmail,
    },
    tables: stats,
  });
});

router.get('/settings/reset', async (req, res) => {
  const n = async (sql) => (await db.one(sql)).n;
  const counts = {
    residents: await n('SELECT count(*)::int n FROM residents'),
    households: await n('SELECT count(*)::int n FROM households'),
    documents: await n('SELECT count(*)::int n FROM documents'),
    templates: await n('SELECT count(*)::int n FROM templates'),
    requests: await n('SELECT count(*)::int n FROM requests') + await n('SELECT count(*)::int n FROM permits'),
    incidents: await n('SELECT count(*)::int n FROM incidents') + await n('SELECT count(*)::int n FROM feedback'),
    residentAccounts: await n("SELECT count(*)::int n FROM users WHERE role='resident'"),
    staff: await n("SELECT count(*)::int n FROM users WHERE role='staff'"),
    admins: await n("SELECT count(*)::int n FROM users WHERE role='admin'"),
    content: await n('SELECT count(*)::int n FROM content'),
    committees: await n('SELECT count(*)::int n FROM committees'),
    sitios: await n('SELECT count(*)::int n FROM sitios'),
    events: await n('SELECT count(*)::int n FROM events'),
    fields: await n('SELECT count(*)::int n FROM resident_fields'),
    statutes: await n('SELECT count(*)::int n FROM blotter_statutes'),
  };
  res.render('reset', { title: 'Wipe data', counts, phrase: RESET_PHRASE });
});

// What "Wipe data" can delete (everything is ticked by default). Administrator accounts and
// Settings (barangay name, logos, officials, letterhead, AI/Gmail/SMS/Facebook connections) are always kept.
const WIPE_GROUPS = {
  records: ['disaster_evacuations', 'disaster_relief', 'disaster_events', 'event_attendance', 'events', 'inventory_logs', 'inventory_items', 'notifications', 'portal_alerts', 'feedback_logs', 'feedback',
    'incident_logs', 'incidents', 'permit_logs', 'permits', 'requests', 'documents', 'health_cases', 'offline_sync_receipts',
    'email_queue', 'sms_queue', 'sms_usage', 'audit_log'],
  residents: ['residents', 'families', 'households'],
  staff: [],
  website: ['org_chart_nodes', 'org_charts', 'committee_members', 'committees', 'content'],
  // Templates (certificate/permit templates) are always preserved, like administrator accounts and settings
  templates: [],
  sitios: ['sitios'],
  lists: ['resident_fields', 'blotter_statutes'],
};

router.post('/settings/reset', async (req, res) => {
  const me = await db.one('SELECT password_hash FROM users WHERE id=$1', [req.user.id]);
  if (String(req.body.phrase || '').trim() !== RESET_PHRASE) {
    u.flash(req, 'danger', `Nothing was deleted. Type ${RESET_PHRASE} exactly to confirm.`);
    return res.redirect('/settings/reset');
  }
  if (!bcrypt.compareSync(String(req.body.password || ''), me.password_hash)) {
    u.flash(req, 'danger', 'Nothing was deleted. Your password was incorrect.');
    return res.redirect('/settings/reset');
  }
  const pick = (k) => !!req.body['include_' + k];
  const chosen = { records: true, residents: true, staff: pick('staff'), website: pick('website'), templates: false, sitios: pick('sitios'), lists: pick('lists') };
  const exists = async (t) => !!(await db.one('SELECT to_regclass($1) AS t', [t])).t;

  const tables = [];
  for (const [group, list] of Object.entries(WIPE_GROUPS)) if (chosen[group]) tables.push(...list);
  const sql = [];
  // First, clear foreign key references from tables that reference users
  sql.push(
    "UPDATE permits SET created_by=NULL WHERE created_by IN (SELECT id FROM users WHERE role IN ('resident','staff'));",
    "UPDATE requests SET handled_by=NULL WHERE handled_by IN (SELECT id FROM users WHERE role IN ('resident','staff'));",
    "UPDATE incidents SET created_by=NULL WHERE created_by IN (SELECT id FROM users WHERE role IN ('resident','staff'));",
    "UPDATE incidents SET reported_by=NULL WHERE reported_by IN (SELECT id FROM users WHERE role IN ('resident','staff'));",
    "UPDATE documents SET issued_by=NULL WHERE issued_by IN (SELECT id FROM users WHERE role IN ('resident','staff'));",
  );
  // Then delete users
  sql.push("DELETE FROM users WHERE role = 'resident';");
  if (chosen.staff) sql.push("DELETE FROM users WHERE role = 'staff';");
  for (const t of tables) {
    if (!(await exists(t))) continue;
    sql.push(`DELETE FROM ${t};`, `ALTER SEQUENCE IF EXISTS ${t}_id_seq RESTART WITH 1;`);
  }
  // Files: residents' photos and private uploads always; public website files too when website content goes.
  // Keep every file that Settings or the letterhead still uses (logos, seals, signatures, org chart).
  const used = (await db.q('SELECT value FROM settings')).map((r) => r.value || '').join(' ')
    + ' ' + ((await exists('print_letterhead_config')) ? (await db.q('SELECT data::text AS d FROM print_letterhead_config')).map((r) => r.d).join(' ') : '');
  const keepFiles = [...new Set([...used.matchAll(/\/files\/(\d+)/g)].map((m) => Number(m[1])))];
  const orgChart = u.toInt(res.locals.settings.org_chart);
  if (orgChart) keepFiles.push(orgChart);
  sql.push(`DELETE FROM files WHERE ${chosen.website ? 'true' : 'is_public = false'}${keepFiles.length ? ` AND id NOT IN (${keepFiles.join(',')})` : ''};`);
  sql.push("UPDATE settings SET value = '1' WHERE key = 'control_next';");
  if (!chosen.sitios) sql.push('UPDATE sitios SET hh_next = 1;');
  if (chosen.website) sql.push("INSERT INTO settings (key, value) VALUES ('_content_seeded', '1') ON CONFLICT (key) DO UPDATE SET value = '1';");
  await db.execScript(sql.join('\n'));
  u.clearSettingsCache();
  const labels = { staff: 'staff accounts', website: 'website content and committees', templates: 'templates and forms', sitios: 'sitios', lists: 'custom resident fields and blotter offense list' };
  const extra = Object.keys(labels).filter((k) => chosen[k]).map((k) => labels[k]);
  await u.audit(req, 'wiped data', 'system', null, ['all records', ...extra].join(', '));
  u.flash(req, 'success', `Data wiped: all residents and records${extra.length ? ', ' + extra.join(', ') : ''}. Administrator accounts and Settings were kept.`);
  res.redirect('/dashboard');
});

router.get('/audit', async (req, res) => {
  const search = String(req.query.q || '').trim();
  const rows = await db.q(
    `SELECT * FROM audit_log WHERE $1='' OR coalesce(username,'') ILIKE '%'||$1||'%' OR coalesce(entity,'') ILIKE '%'||$1||'%'
       OR coalesce(action,'') ILIKE '%'||$1||'%' OR coalesce(detail,'') ILIKE '%'||$1||'%'
     ORDER BY id DESC LIMIT 500`,
    [search]
  );
  res.render('audit', { title: 'Audit log', rows, search });
});


router.post('/website/ai/generate-faqs', async (req, res) => {
  try {
    const { topic, count, autoSave } = req.body || {};
    const settings = res.locals.settings || {};
    let servicesContext = '';
    try {
      const svc = await db.q("SELECT title, fee, requirements FROM cms_items WHERE type = 'service' AND active = true LIMIT 15");
      if (svc.rows.length) {
        servicesContext = svc.rows.map((s) => `- ${s.title} (Fee: ${s.fee || 'Free'})`).join('\n');
      }
    } catch (e) {}

    const faqs = await ai.generateBarangayFaqs({
      topic,
      servicesContext,
      count: Number(count) || 5,
      barangayName: settings.barangay,
    });

    if (autoSave && faqs.length) {
      for (let i = 0; i < faqs.length; i++) {
        await db.q(
          `INSERT INTO cms_items (type, title, body, published, sort_order, created_at, updated_at)
           VALUES ('faq', $1, $2, true, $3, NOW(), NOW())`,
          [faqs[i].question, `<p>${faqs[i].answer}</p>`, (i + 1) * 10]
        ).catch(async () => {
          await db.q(
            `INSERT INTO cms_items (type, data, published, sort_order, created_at, updated_at)
             VALUES ('faq', $1::jsonb, true, $2, NOW(), NOW())`,
            [JSON.stringify({ question: faqs[i].question, answer: faqs[i].answer, title: faqs[i].question }), (i + 1) * 10]
          );
        });
      }
    }

    res.json({ ok: true, faqs, saved: !!autoSave });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message || 'Could not generate FAQs.' });
  }
});

router.post('/website/ai/suggest-edits', async (req, res) => {
  try {
    const { text, mode, instruction, isHtml, contextLabel } = req.body || {};
    if (!text || !String(text).trim()) {
      return res.status(400).json({ ok: false, error: 'Please enter or select some text first.' });
    }
    const result = await ai.suggestDocumentEdits({
      text: String(text),
      mode: mode || 'simplify',
      instruction: instruction || '',
      isHtml: !!isHtml,
      contextLabel: contextLabel || '',
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message || 'Could not generate edit suggestions.' });
  }
});

module.exports = router;