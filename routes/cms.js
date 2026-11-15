// Staff pages for the public website content and for community concerns.
const router = require('express').Router();
const db = require('../db');
const u = require('../lib/util');
const files = require('../lib/files');
const content = require('../lib/content');

const { COLLECTIONS, SITE_PAGES } = content;
const def = (req) => COLLECTIONS[req.params.type];

router.get('/website', async (req, res) => {
  const counts = {};
  for (const r of await db.q('SELECT type, count(*)::int n FROM content GROUP BY type')) counts[r.type] = r.n;
  res.render('admin/website', { title: 'Website', collections: COLLECTIONS, counts });
});

/* ---------- Single pages (stored in settings) ---------- */

router.get('/website/pages', (req, res) => {
  res.render('admin/site-pages', { title: 'Page content', groups: SITE_PAGES });
});

router.post('/website/pages', files.upload, async (req, res) => {
  const saveSetting = (key, value) => db.q('INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=$2', [key, value]);
  const current = await u.getSettings();
  try {
    for (const group of SITE_PAGES) {
      for (const f of group.fields) {
        const v = req.body[f.key];
        if (f.type === 'richtext') await saveSetting(f.key, u.sanitizeHtml(v).trim());
        else if (f.type === 'url') await saveSetting(f.key, /^https:\/\/[^\s"'<>]+$/i.test(String(v || '').trim()) ? String(v).trim() : '');
        else if (f.type === 'map') await saveSetting(f.key, content.cleanMapEmbed(v));
        else if (f.type === 'image') {
          const up = req.files.find((x) => x.fieldname === f.key);
          if (up) {
            await saveSetting(f.key, String(await files.save(up, { kind: 'image' })));
            await files.remove(current[f.key]);
          } else if (req.body[f.key + '_remove']) {
            await saveSetting(f.key, '');
            await files.remove(current[f.key]);
          }
        } else await saveSetting(f.key, String(v || '').trim());
      }
    }
    if (req.body.map_embed && !content.cleanMapEmbed(req.body.map_embed)) u.flash(req, 'warning', 'Saved, but the map was not recognized. Paste the embed code from Google Maps (Share → Embed a map).');
    else u.flash(req, 'success', 'Page content saved.');
  } catch (e) {
    if (!(e instanceof u.UserError)) throw e;
    u.flash(req, 'danger', e.message);
  }
  u.clearSettingsCache();
  await u.audit(req, 'updated', 'website', null, 'Page content');
  res.redirect('/website/pages');
});

/* ---------- Collections (news, officials, services, ...) ---------- */

router.get('/website/:type', async (req, res, next) => {
  const d = def(req);
  if (!d) return next();
  const fields = await content.resolveFields(req.params.type);
  res.render('admin/content-list', { title: d.label, type: req.params.type, d, fields, rows: await content.list(req.params.type, { all: true }) });
});

router.get('/website/:type/new', async (req, res, next) => {
  const d = def(req);
  if (!d) return next();
  const item = {};
  for (const f of d.fields) if (f.default !== undefined) item[f.key] = typeof f.default === 'function' ? f.default() : f.default;
  res.render('admin/content-form', { title: 'New ' + d.singular, type: req.params.type, d, fields: await content.resolveFields(req.params.type), item });
});

router.get('/website/:type/:id/edit', async (req, res, next) => {
  const d = def(req);
  const item = d && await content.get(req.params.type, req.params.id);
  if (!item) return next();
  res.render('admin/content-form', { title: 'Edit ' + d.singular, type: req.params.type, d, fields: await content.resolveFields(req.params.type), item });
});

async function saveItem(req, res, id) {
  const type = req.params.type;
  const d = COLLECTIONS[type];
  const { item, errors } = await content.save(type, id, req.body, req.files);
  if (errors.length) {
    // Show the form again with what was typed, so nothing is lost.
    return res.status(400).render('admin/content-form', {
      title: (id ? 'Edit ' : 'New ') + d.singular, type, d, fields: await content.resolveFields(type),
      item: { ...(id ? await content.get(type, id) : {}), ...req.body, id }, flash: { type: 'danger', message: errors.join(' ') },
    });
  }
  await u.audit(req, id ? 'updated' : 'added', 'website ' + d.singular, item.id, item.title || item.name || item.area || '');
  u.flash(req, 'success', `${d.singular[0].toUpperCase() + d.singular.slice(1)} saved.`);
  res.redirect(req.body.after === 'new' ? `/website/${type}/new` : `/website/${type}`);
}

router.post('/website/:type', files.upload, (req, res, next) => (def(req) ? saveItem(req, res, null) : next()));
router.post('/website/:type/:id', files.upload, async (req, res, next) => {
  if (!def(req) || !(await content.get(req.params.type, req.params.id))) return next();
  return saveItem(req, res, u.toInt(req.params.id));
});

router.post('/website/:type/:id/delete', async (req, res, next) => {
  const d = def(req);
  if (!d) return next();
  const item = await content.remove(req.params.type, req.params.id);
  if (item) {
    await u.audit(req, 'deleted', 'website ' + d.singular, item.id, item.title || item.name || item.area || '');
    u.flash(req, 'success', 'Deleted.');
  }
  res.redirect('/website/' + req.params.type);
});

/* ---------- Community concerns ---------- */

router.get('/concerns', async (req, res) => {
  const status = content.FEEDBACK_STATUSES.includes(req.query.status) ? req.query.status : '';
  const type = content.FEEDBACK_TYPES.includes(req.query.type) ? req.query.type : '';
  const rows = await db.q(
    "SELECT * FROM feedback WHERE ($1='' OR status=$1) AND ($2='' OR type=$2) ORDER BY (status='received') DESC, id DESC LIMIT 300",
    [status, type]
  );
  res.render('admin/concerns', { title: 'Community concerns', rows, status, type, statuses: content.FEEDBACK_STATUSES, types: content.FEEDBACK_TYPES });
});

router.get('/concerns/:id', async (req, res, next) => {
  const f = await db.one('SELECT * FROM feedback WHERE id=$1', [u.toInt(req.params.id)]);
  if (!f) return next();
  const logs = await db.q('SELECT * FROM feedback_logs WHERE feedback_id=$1 ORDER BY id', [f.id]);
  res.render('admin/concern', { title: f.tracking_no, f, logs, statuses: content.FEEDBACK_STATUSES });
});

router.post('/concerns/:id', async (req, res, next) => {
  const f = await db.one('SELECT * FROM feedback WHERE id=$1', [u.toInt(req.params.id)]);
  if (!f) return next();
  const status = content.FEEDBACK_STATUSES.includes(req.body.status) ? req.body.status : f.status;
  const response = u.clean(req.body.response);
  const note = u.clean(req.body.note);
  await db.upd('feedback', f.id, { status, response: response || f.response, updated_at: new Date() });
  const action = status !== f.status ? `status: ${f.status} → ${status}` : 'updated';
  await db.ins('feedback_logs', { feedback_id: f.id, action, note: [note, response && 'Reply: ' + response].filter(Boolean).join(' — ') || null, username: req.user.username });
  await u.audit(req, 'updated', 'concern', f.id, `${f.tracking_no} ${action}`);
  if (f.user_id && (status !== f.status || response)) {
    await db.ins('notifications', { user_id: f.user_id, message: `Update on ${f.tracking_no}: ${status}${response ? ' — ' + response : ''}` });
  }
  u.flash(req, 'success', 'Concern updated.');
  res.redirect('/concerns/' + f.id);
});

module.exports = router;
