// Staff pages for the public website content and Admin-only community concerns.
const express = require('express');
const router = express.Router();
const db = require('../db');
const u = require('../lib/util');
const files = require('../lib/files');
const content = require('../lib/content');
const ai = require('../lib/ai');

const { COLLECTIONS, SITE_PAGES } = content;
const def = (req) => COLLECTIONS[req.params.type];

let feedbackPublishReady = false;
async function ensureFeedbackPublishColumn() {
  if (feedbackPublishReady) return;
  try {
    await db.q('ALTER TABLE feedback ADD COLUMN IF NOT EXISTS published boolean NOT NULL DEFAULT false');
  } catch (e) {}
  feedbackPublishReady = true;
}

function parseJsonSetting(raw, fallback = []) {
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : fallback;
  } catch (e) {
    return fallback;
  }
}

async function saveSetting(key, value) {
  await db.q(
    'INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=$2',
    [key, value]
  );
  u.clearSettingsCache();
}

function cleanQuickLinkUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^\/(?!\/)[^\s"'<>]*$/.test(s)) return s.slice(0, 300);
  if (/^https?:\/\/[^\s"'<>]+$/i.test(s)) return s.slice(0, 300);
  return '';
}

function cleanFaIcon(raw) {
  const cleaned = String(raw || '').trim().toLowerCase().replace(/[^a-z0-9 -]/g, '').trim();
  if (!cleaned) return 'fa-link';
  return cleaned.startsWith('fa-') ? cleaned.slice(0, 60) : 'fa-' + cleaned.slice(0, 56);
}

router.use(async (req, res, next) => {
  res.locals.aiConfigured = await ai.hasApiKey();
  next();
});

router.get('/website', async (req, res) => {
  const counts = {};
  for (const r of await db.q('SELECT type, count(*)::int n FROM content GROUP BY type')) counts[r.type] = r.n;
  const homePhotos = parseJsonSetting(res.locals.settings.home_photos, []);
  const homeQuickLinks = parseJsonSetting(res.locals.settings.home_quick_links, []);
  let advisory = {};
  try { advisory = JSON.parse(res.locals.settings.public_advisory || '{}') || {}; } catch { /* Leave invalid legacy settings untouched. */ }
  res.render('admin/website', {
    title: 'Website',
    collections: COLLECTIONS,
    counts,
    homePhotos,
    homeQuickLinks,
    advisory,
  });
});

/* ---------- Homepage Visual Showcase & Custom Quick Links ---------- */

router.post('/website/home-photos', files.upload, async (req, res) => {
  try {
    const ups = (req.files || []).filter((x) => x.fieldname === 'photo');
    if (!ups.length) {
      u.flash(req, 'danger', 'Please choose at least one image to upload.');
      return res.redirect('/website#home-photos');
    }
    const caption = (u.clean(req.body.caption) || '').slice(0, 160);
    const list = parseJsonSetting(res.locals.settings.home_photos, []);
    for (const up of ups) {
      const fileId = await files.save(up, { kind: 'image' });
      list.push({ id: fileId, caption });
      await u.audit(req, 'added', 'website homepage photo', fileId, caption || `Photo #${fileId}`);
    }
    await saveSetting('home_photos', JSON.stringify(list));
    u.flash(req, 'success', `${ups.length} homepage photo(s) uploaded.`);
  } catch (e) {
    if (!(e instanceof u.UserError)) throw e;
    u.flash(req, 'danger', e.message);
  }
  res.redirect('/website#home-photos');
});

router.post('/website/home-photos/:id/delete', async (req, res) => {
  const id = u.toInt(req.params.id);
  const list = parseJsonSetting(res.locals.settings.home_photos, []);
  const nextList = list.filter((p) => Number(p.id) !== id);
  if (nextList.length !== list.length) {
    await saveSetting('home_photos', JSON.stringify(nextList));
    await files.remove(id);
    await u.audit(req, 'deleted', 'website homepage photo', id, `Photo #${id}`);
    u.flash(req, 'success', 'Homepage photo removed.');
  }
  res.redirect('/website#home-photos');
});

router.post('/website/home-links', async (req, res) => {
  const labels = [].concat(req.body.link_label || []);
  const urls = [].concat(req.body.link_url || []);
  const icons = [].concat(req.body.link_icon || []);
  const newTabs = [].concat(req.body.link_new_tab || []);

  const links = [];
  const invalidRows = [];
  const len = Math.max(labels.length, urls.length);

  for (let i = 0; i < len; i++) {
    const label = (u.clean(labels[i]) || '').slice(0, 80);
    const rawUrl = String(urls[i] || '').trim();
    if (!label && !rawUrl) continue;
    const url = cleanQuickLinkUrl(rawUrl);
    if (!label || !url) {
      invalidRows.push(label || rawUrl || `Row ${i + 1}`);
      continue;
    }
    links.push({
      label,
      url,
      icon: cleanFaIcon(icons[i]),
      new_tab: String(newTabs[i] || '') === '1',
    });
  }

  await saveSetting('home_quick_links', JSON.stringify(links));
  await u.audit(req, 'updated', 'website quick links', null, `${links.length} link(s)`);
  if (invalidRows.length) {
    u.flash(req, 'warning', `Saved ${links.length} quick link(s). Skipped invalid entries (use /path or https://...): ${invalidRows.join(', ')}`);
  } else {
    u.flash(req, 'success', 'Homepage quick links saved.');
  }
  res.redirect('/website#home-links');
});

/* ---------- AI Writing, Grammar & Detailed Image Prompt Endpoints ---------- */

router.post('/website/ai/key', u.requireAdmin, express.json(), async (req, res) => {
  const key = String(req.body.api_key || '').trim();
  // Groq keys start with gsk_; anything else is treated as a Google AI Studio (Gemini) key.
  const isGroq = /^gsk_/.test(key) || req.body.provider === 'groq';
  const name = isGroq ? '_ai_api_key' : '_gemini_api_key';
  if (key) {
    await db.q('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value=$2', [name, key]);
  } else {
    await db.q('DELETE FROM settings WHERE key=$1', [name]);
  }
  u.clearSettingsCache();
  await u.audit(req, 'updated', 'website', null, key ? `Configured ${isGroq ? 'Groq' : 'Gemini'} AI key` : `Cleared ${isGroq ? 'Groq' : 'Gemini'} AI key`);
  res.json({ ok: true, configured: await ai.hasApiKey(), provider: await ai.provider() });
});

router.post('/website/ai/draft', express.json(), async (req, res) => {
  try {
    const payload = { ...(req.body || {}), detailedImagePrompt: true };
    const out = await ai.generateDraft(payload);
    res.json({ ok: true, ...out });
  } catch (e) {
    res.status(e instanceof u.UserError ? 400 : 500).json({
      ok: false,
      error: e instanceof u.UserError ? e.message : 'Failed to generate AI draft.',
    });
  }
});

router.post('/website/ai/improve', express.json(), async (req, res) => {
  try {
    const out = await ai.improveText(req.body || {});
    res.json({ ok: true, ...out });
  } catch (e) {
    res.status(e instanceof u.UserError ? 400 : 500).json({
      ok: false,
      error: e instanceof u.UserError ? e.message : 'Failed to improve text.',
    });
  }
});

router.post('/website/ai/image-prompt-builder', express.json(), async (req, res) => {
  try {
    const out = await ai.buildImagePrompt(req.body || {});
    res.json({ ok: true, ...out });
  } catch (e) {
    res.status(e instanceof u.UserError ? 400 : 500).json({ ok: false, error: e instanceof u.UserError ? e.message : 'Could not build the image prompt.' });
  }
});

router.post('/website/ai/image-prompt', express.json(), async (req, res) => {
  try {
    const topic = u.clean(req.body && req.body.topic);
    if (!topic) throw new u.UserError('Please describe the scene, event, or graphic you need an image prompt for.');
    const style = u.clean(req.body && req.body.style) || 'documentary photography';
    const aspect = u.clean(req.body && req.body.aspect) || '16:9 wide banner';
    if (typeof ai.generateImagePrompt === 'function') {
      const out = await ai.generateImagePrompt({ topic, style, aspect });
      return res.json({ ok: true, ...out });
    }
    const out = await ai.generateDraft({
      type: 'image_prompt',
      topic: `Create a highly detailed, production-ready AI image generation prompt (describing subject, Philippine barangay community setting, lighting, camera lens, composition, colors, and realism, with zero embedded text) for: ${topic}. Style: ${style}. Aspect ratio: ${aspect}.`,
      detailedImagePrompt: true,
    });
    res.json({
      ok: true,
      prompt: out.image_prompt || out.body || out.text || '',
      negative_prompt: out.negative_prompt || 'blurry, distorted faces, watermark, garbled text, low resolution, oversaturated',
    });
  } catch (e) {
    res.status(e instanceof u.UserError ? 400 : 500).json({
      ok: false,
      error: e instanceof u.UserError ? e.message : 'Failed to generate detailed image prompt.',
    });
  }
});

/* ---------- Single pages (stored in settings) ---------- */

router.get('/website/pages', (req, res) => {
  res.render('admin/site-pages', { title: 'Page content', groups: SITE_PAGES });
});

router.post('/website/pages', files.upload, async (req, res) => {
  const persist = (key, value) => db.q('INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=$2', [key, value]);
  const current = await u.getSettings();
  try {
    const ps=[].concat(req.body['social_platform[]']||[]),us=[].concat(req.body['social_url[]']||[]);await persist('social_links',JSON.stringify(ps.map((p,i)=>({platform:String(p||'').trim(),url:String(us[i]||'').trim()})).filter(x=>x.platform&&/^https?:\/\//i.test(x.url))));
    for (const group of SITE_PAGES) {
      for (const f of group.fields) {
        const v = req.body[f.key];
        if (f.type === 'richtext') await persist(f.key, u.sanitizeHtml(v).trim());
        else if (f.type === 'url') await persist(f.key, /^https:\/\/[^\s"'<>]+$/i.test(String(v || '').trim()) ? String(v).trim() : '');
        else if (f.type === 'map') await persist(f.key, content.cleanMapEmbed(v));
        else if (f.type === 'image') {
          const up = req.files.find((x) => x.fieldname === f.key);
          if (up) {
            await persist(f.key, String(await files.save(up, { kind: 'image' })));
            await files.remove(current[f.key]);
          } else if (req.body[f.key + '_remove']) {
            await persist(f.key, '');
            await files.remove(current[f.key]);
          }
        } else await persist(f.key, String(v || '').trim());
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

router.post('/website/:type/load-standard', async (req, res, next) => {
  const type = req.params.type;
  if (!['service', 'hotline'].includes(type)) return next();
  if ((await content.list(type, { all: true })).length) {
    u.flash(req, 'warning', 'The list already has items, so nothing was added.');
    return res.redirect('/website/' + type);
  }
  const defaults = require('../lib/defaults');
  const tpl = {};
  for (const t of await db.q('SELECT id, name FROM templates')) tpl[t.name.toLowerCase()] = String(t.id);
  let n = 0;
  if (type === 'service') {
    for (const s of defaults.services || []) {
      await content.add('service', { ...s, template: tpl[String(s.template || '').toLowerCase()] || null, active: true, sort: ++n });
    }
  } else {
    for (const h of defaults.hotlines || []) { await content.add('hotline', h); n += 1; }
  }
  await u.audit(req, 'loaded standard', type, null, `${n} item(s)`);
  u.flash(req, 'success', `${n} standard item(s) added. Edit them to match your barangay.`);
  res.redirect('/website/' + type);
});

router.get('/website/:type', async (req, res, next) => {
  const d = def(req);
  if (!d) return next();
  const fields = await content.resolveFields(req.params.type);
  const officialLinks = req.params.type==='official' && req.user.role==='admin'
    ? Object.fromEntries((await db.q("SELECT c.id,r.id AS rid,h.id AS hid,h.household_no FROM content c JOIN residents r ON r.id=c.official_resident_id LEFT JOIN households h ON h.id=r.household_id WHERE c.type='official'")).map(row=>[row.id,row]))
    : null;
  res.render('admin/content-list', { officialLinks, title: d.label, type: req.params.type, d, fields, rows: await content.list(req.params.type, { all: true }) });
});

// The News editor shows whether the Facebook Page is connected.
router.use('/website/post', async (req, res, next) => {
  res.locals.fbConnected = await require('../lib/facebook').isConnected();
  next();
});

router.get('/website/:type/new', async (req, res, next) => {
  const d = def(req);
  if (!d) return next();
  const item = {};
  for (const f of d.fields) if (f.default !== undefined) item[f.key] = typeof f.default === 'function' ? f.default() : f.default;
  res.render('admin/content-form', { ...await require('../lib/official-links').form(req), title: 'New ' + d.singular, type: req.params.type, d, fields: await content.resolveFields(req.params.type), item });
});

router.get('/website/:type/:id/edit', async (req, res, next) => {
  const d = def(req);
  const item = d && await content.get(req.params.type, req.params.id);
  if (!item) return next();
  res.render('admin/content-form', { ...await require('../lib/official-links').form(req,item.id), title: 'Edit ' + d.singular, type: req.params.type, d, fields: await content.resolveFields(req.params.type), item });
});

async function saveItem(req, res, id) {
  const type = req.params.type;
  const d = COLLECTIONS[type];
  const bulkUploads = !id && type === 'photo' ? (req.files || []).filter((x) => x.fieldname === 'image' || x.fieldname === 'photo') : [];
  if (bulkUploads.length > 1) {
    let savedCount = 0;
    const baseTitle = u.clean(req.body.title);
    for (let i = 0; i < bulkUploads.length; i++) {
      const up = bulkUploads[i];
      const fallbackName = String(up.originalname || `Photo ${i + 1}`).replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim();
      const rowBody = {
        ...req.body,
        title: baseTitle ? `${baseTitle} (${i + 1})` : (fallbackName || `Photo ${i + 1}`),
      };
      const { item, errors } = await content.save(type, null, rowBody, [up]);
      if (!errors.length && item) {
        savedCount++;
        await u.audit(req, 'added', 'website ' + d.singular, item.id, item.title || '');
      }
    }
    u.flash(req, 'success', `${savedCount} photo(s) uploaded to the gallery.`);
    return res.redirect(req.body.after === 'new' ? `/website/${type}/new` : `/website/${type}`);
  }
  const selection = req.user.role === 'admin' ? req.body.official_link : undefined;
  const { item, errors } = await content.save(type, id, req.body, req.files, selection);
  if (errors.length) {
    return res.status(400).render('admin/content-form', {
      ...await require('../lib/official-links').form(req,id),
      title: (id ? 'Edit ' : 'New ') + d.singular, type, d, fields: await content.resolveFields(type),
      item: { ...(id ? await content.get(type, id) : {}), ...req.body, id }, flash: { type: 'danger', message: errors.join(' ') },
    });
  }
  await u.audit(req, id ? 'updated' : 'added', 'website ' + d.singular, item.id, item.title || item.name || item.area || '');
  if (type === 'official' && selection === 'auto' && !(await db.one('SELECT official_resident_id FROM content WHERE id=$1',[item.id]))?.official_resident_id)
    u.flash(req,'warning','Official saved without a link. Select the resident on Edit to resolve missing or duplicate names.');
  else u.flash(req, 'success', `${d.singular[0].toUpperCase() + d.singular.slice(1)} saved.`);
  // News and announcements: also post to the barangay Facebook Page when ticked.
  if (type === 'post' && req.body.post_facebook) {
    const link = `${req.protocol}://${req.get('host')}/news/${item.id}`;
    const text = [item.title, item.summary || String(item.body || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 600)].filter(Boolean).join('\n\n');
    try {
      await require('../lib/facebook').postToPage(text, link);
      await u.audit(req, 'posted to Facebook', 'website post', item.id, item.title || '');
      u.flash(req, 'success', 'Post saved and shared on the barangay Facebook Page.');
    } catch (e) {
      u.flash(req, 'warning', `Post saved, but Facebook did not accept it: ${e.message}`);
    }
  }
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

/* ---------- Committees and organizational structure ---------- */

const committees = require('../lib/committees');

router.get('/committees', async (req, res) => {
  res.render('admin/committees', { title: 'Committees', rows: await committees.list() });
});

router.post('/committees', u.requireAdmin, async (req, res) => {
  const name = u.clean(req.body.name);
  if (!name) u.flash(req, 'danger', 'Please enter the committee name.');
  else if (await db.one('SELECT id FROM committees WHERE lower(name)=lower($1)', [name])) u.flash(req, 'danger', 'That committee already exists.');
  else {
    const c = await db.ins('committees', { name: name.slice(0, 120), description: u.clean(req.body.description), sort: u.toInt(req.body.sort) || 0 });
    await u.audit(req, 'added', 'committee', c.id, c.name);
    u.flash(req, 'success', `${c.name} added. You can now assign officials to it.`);
  }
  res.redirect('/committees');
});

router.post('/committees/:id', u.requireAdmin, async (req, res) => {
  const id = u.toInt(req.params.id);
  const name = u.clean(req.body.name);
  if (name && !(await db.one('SELECT id FROM committees WHERE lower(name)=lower($1) AND id<>$2', [name, id]))) {
    await db.upd('committees', id, { name: name.slice(0, 120), description: u.clean(req.body.description), sort: u.toInt(req.body.sort) || 0 });
    await u.audit(req, 'updated', 'committee', id, name);
    u.flash(req, 'success', 'Committee saved.');
  } else u.flash(req, 'danger', 'Please enter a committee name that is not already used.');
  res.redirect(req.body.back === 'detail' ? '/committees/' + id : '/committees');
});

router.post('/committees/:id/delete', u.requireAdmin, async (req, res) => {
  const c = await db.one('SELECT * FROM committees WHERE id=$1', [u.toInt(req.params.id)]);
  if (c) {
    await db.q('DELETE FROM committees WHERE id=$1', [c.id]);
    await u.audit(req, 'deleted', 'committee', c.id, c.name);
    u.flash(req, 'success', `${c.name} deleted, together with its member list.`);
  }
  res.redirect('/committees');
});

router.get('/committees/:id', async (req, res, next) => {
  const c = await db.one('SELECT * FROM committees WHERE id=$1', [u.toInt(req.params.id)]);
  if (!c) return next();
  const members = await committees.members(c.id);
  const taken = members.map((m) => m.official_id);
  const officials = (await content.list('official')).filter((o) => !taken.includes(o.id));
  res.render('admin/committee', { title: c.name, c, members, officials, roles: committees.ROLES, roleLevel: committees.ROLE_LEVEL, levelNames: committees.LEVEL_NAMES });
});

router.post('/committees/:id/members', async (req, res) => {
  const id = u.toInt(req.params.id);
  const official = await content.get('official', req.body.official_id);
  const m = committees.cleanMembership(req.body);
  if (!official) u.flash(req, 'danger', 'Choose an official.');
  else if (m.error) u.flash(req, 'danger', m.error);
  else {
    await db.q(`INSERT INTO committee_members (committee_id, official_id, role, role_other, level) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (committee_id, official_id) DO UPDATE SET role=$3, role_other=$4, level=$5`, [id, official.id, m.role, m.role_other, m.level]);
    await u.audit(req, 'assigned', 'committee', id, `${official.name} as ${m.role_other || m.role}`);
    u.flash(req, 'success', `${official.name} added.`);
  }
  res.redirect('/committees/' + id);
});

router.post('/committees/:id/members/:mid', async (req, res) => {
  const id = u.toInt(req.params.id);
  const m = committees.cleanMembership(req.body);
  if (m.error) u.flash(req, 'danger', m.error);
  else {
    await db.q('UPDATE committee_members SET role=$1, role_other=$2, level=$3, sort=$4 WHERE id=$5 AND committee_id=$6',
      [m.role, m.role_other, m.level, u.toInt(req.body.sort) || 0, u.toInt(req.params.mid), id]);
    u.flash(req, 'success', 'Member updated.');
  }
  res.redirect('/committees/' + id);
});

router.post('/committees/:id/members/:mid/delete', async (req, res) => {
  const id = u.toInt(req.params.id);
  await db.q('DELETE FROM committee_members WHERE id=$1 AND committee_id=$2', [u.toInt(req.params.mid), id]);
  u.flash(req, 'success', 'Removed from the committee.');
  res.redirect('/committees/' + id);
});

router.get('/website/official/:id/committees', async (req, res, next) => {
  const o = await content.get('official', req.params.id);
  if (!o) return next();
  const rows = await committees.list();
  const mine = Object.fromEntries((await db.q('SELECT * FROM committee_members WHERE official_id=$1', [o.id])).map((m) => [m.committee_id, m]));
  res.render('admin/official-committees', { title: 'Committees of ' + o.name, o, rows, mine, roles: committees.ROLES, roleLevel: committees.ROLE_LEVEL });
});

router.post('/website/official/:id/committees', async (req, res, next) => {
  const o = await content.get('official', req.params.id);
  if (!o) return next();
  const errors = [];
  for (const c of await committees.list()) {
    const b = { role: req.body['role_' + c.id], role_other: req.body['other_' + c.id], level: req.body['level_' + c.id] };
    if (!b.role) { await db.q('DELETE FROM committee_members WHERE committee_id=$1 AND official_id=$2', [c.id, o.id]); continue; }
    const m = committees.cleanMembership(b);
    if (m.error) { errors.push(`${c.name}: ${m.error}`); continue; }
    await db.q(`INSERT INTO committee_members (committee_id, official_id, role, role_other, level) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (committee_id, official_id) DO UPDATE SET role=$3, role_other=$4, level=$5`, [c.id, o.id, m.role, m.role_other, m.level]);
  }
  await u.audit(req, 'updated committees', 'website official', o.id, o.name);
  u.flash(req, errors.length ? 'warning' : 'success', errors.length ? 'Saved, except: ' + errors.join(' ') : `Committees saved for ${o.name}.`);
  res.redirect(`/website/official/${o.id}/committees`);
});

/* ---------- Admin-Only Community Concerns & Publish Approval ---------- */

router.get('/concerns', u.requireAdmin, async (req, res) => {
  await ensureFeedbackPublishColumn();
  const status = content.FEEDBACK_STATUSES.includes(req.query.status) ? req.query.status : '';
  const type = content.FEEDBACK_TYPES.includes(req.query.type) ? req.query.type : '';
  const visibility = ['published', 'unpublished'].includes(req.query.visibility) ? req.query.visibility : '';
  const rows = await db.q(
    `SELECT * FROM feedback
     WHERE ($1='' OR status=$1)
       AND ($2='' OR type=$2)
       AND ($3='' OR ($3='published' AND published=true) OR ($3='unpublished' AND coalesce(published,false)=false))
     ORDER BY (status='received') DESC, id DESC LIMIT 300`,
    [status, type, visibility]
  );
  res.render('admin/concerns', {
    title: 'Community concerns',
    rows,
    status,
    type,
    visibility,
    q: req.query.q || '',
    statuses: content.FEEDBACK_STATUSES,
    types: content.FEEDBACK_TYPES,
  });
});

router.get('/concerns/:id', u.requireAdmin, async (req, res, next) => {
  await ensureFeedbackPublishColumn();
  const f = await db.one('SELECT * FROM feedback WHERE id=$1', [u.toInt(req.params.id)]);
  if (!f) return next();
  const logs = await db.q('SELECT * FROM feedback_logs WHERE feedback_id=$1 ORDER BY id', [f.id]);
  res.render('admin/concern', { title: f.tracking_no, f, logs, statuses: content.FEEDBACK_STATUSES });
});

router.post('/concerns/:id', u.requireAdmin, async (req, res, next) => {
  await ensureFeedbackPublishColumn();
  const f = await db.one('SELECT * FROM feedback WHERE id=$1', [u.toInt(req.params.id)]);
  if (!f) return next();
  const status = content.FEEDBACK_STATUSES.includes(req.body.status) ? req.body.status : f.status;
  const response = u.clean(req.body.response);
  const note = u.clean(req.body.note);
  const published = req.body.published !== undefined ? Boolean(req.body.published === '1' || req.body.published === true) : Boolean(f.published);

  await db.upd('feedback', f.id, {
    status,
    response: response || f.response,
    published,
    updated_at: new Date(),
  });

  const action = status !== f.status ? `status: ${f.status} → ${status}` : 'updated';
  await db.ins('feedback_logs', {
    feedback_id: f.id,
    action,
    note: [note, response && 'Reply: ' + response, published !== Boolean(f.published) && (published ? 'Approved for public display' : 'Removed from public display')].filter(Boolean).join(' — ') || null,
    username: req.user.username,
  });
  await u.audit(req, 'updated', 'concern', f.id, `${f.tracking_no} ${action}`);
  if (f.user_id && (status !== f.status || response)) {
    await db.ins('notifications', { user_id: f.user_id, message: `Update on ${f.tracking_no}: ${status}${response ? ' — ' + response : ''}` });
  }
  u.flash(req, 'success', 'Concern updated.');
  res.redirect('/concerns/' + f.id);
});

router.post('/concerns/:id/publish', u.requireAdmin, async (req, res, next) => {
  await ensureFeedbackPublishColumn();
  const f = await db.one('SELECT * FROM feedback WHERE id=$1', [u.toInt(req.params.id)]);
  if (!f) return next();
  const nextPublished = req.body.published !== undefined ? String(req.body.published) === '1' : !Boolean(f.published);

  await db.upd('feedback', f.id, { published: nextPublished, updated_at: new Date() });
  await db.ins('feedback_logs', {
    feedback_id: f.id,
    action: nextPublished ? 'approved for public display' : 'unpublished from public display',
    note: null,
    username: req.user.username,
  });
  await u.audit(req, nextPublished ? 'published' : 'unpublished', 'concern', f.id, f.tracking_no);
  u.flash(
    req,
    'success',
    nextPublished
      ? `${f.tracking_no} approved for public display on the Community page.`
      : `${f.tracking_no} removed from public display.`
  );
  res.redirect(req.body.back === 'detail' ? `/concerns/${f.id}` : '/concerns');
});

/* ---------- Flexible Organizational Chart Builder ---------- */

const orgCharts = require('../lib/org-charts');

async function renderOrgBuilder(req, res, chartId) {
  const charts = await orgCharts.listCharts();
  let activeId = chartId || (charts[0] && charts[0].id);

  if (!activeId) {
    const created = await db.ins('org_charts', {
      title: 'Barangay Organizational Chart',
      subtitle: 'Official hierarchy and partner organizations',
      is_default: false,
    });
    activeId = created.id;
    charts.push({ ...created, node_count: 0 });
  }

  const chart = await orgCharts.getChart(activeId);
  const officials = await content.list('official');

  res.render('admin/org-charts', {
    title: 'Organizational Chart Builder',
    charts,
    chart,
    officials,
    layouts: orgCharts.LAYOUTS,
    branchRoles: orgCharts.BRANCH_ROLES,
  });
}

router.get('/org-charts', (req, res) => renderOrgBuilder(req, res, null));
router.get('/org-charts/:id', (req, res) => renderOrgBuilder(req, res, u.toInt(req.params.id)));

router.post('/org-charts', async (req, res) => {
  const title = u.clean(req.body.title);
  if (!title) {
    u.flash(req, 'danger', 'Please enter a chart title.');
    return res.redirect('/org-charts');
  }
  const isDefault = Boolean(req.body.is_default);
  if (isDefault) await db.q('UPDATE org_charts SET is_default = false');

  const c = await db.ins('org_charts', {
    title: title.slice(0, 140),
    subtitle: u.clean(req.body.subtitle) || null,
    is_default: isDefault,
  });
  await u.audit(req, 'created', 'org chart', c.id, c.title);
  u.flash(req, 'success', `Chart "${c.title}" created.`);
  res.redirect('/org-charts/' + c.id);
});

router.post('/org-charts/:id', async (req, res) => {
  const id = u.toInt(req.params.id);
  const title = u.clean(req.body.title);
  if (!title) {
    u.flash(req, 'danger', 'Chart title cannot be empty.');
    return res.redirect('/org-charts/' + id);
  }
  const isDefault = Boolean(req.body.is_default);
  if (isDefault) await db.q('UPDATE org_charts SET is_default = false');

  await db.upd('org_charts', id, {
    title: title.slice(0, 140),
    subtitle: u.clean(req.body.subtitle) || null,
    is_default: isDefault,
  });
  u.flash(req, 'success', 'Chart details updated.');
  res.redirect('/org-charts/' + id);
});

router.post('/org-charts/:id/delete', async (req, res) => {
  const id = u.toInt(req.params.id);
  await db.q('DELETE FROM org_charts WHERE id = $1', [id]);
  u.flash(req, 'success', 'Organizational chart deleted.');
  res.redirect('/org-charts');
});

router.post('/org-charts/:id/seed', async (req, res) => {
  const id = u.toInt(req.params.id);
  const count = await orgCharts.seedFromOfficials(id);
  if (!count) {
    u.flash(req, 'warning', 'No officials found in Website → Officials yet. Add officials first or create custom boxes.');
  } else {
    u.flash(req, 'success', `Imported ${count} officials into the chart (with Secretary & Treasurer placed as Direct Staff wings).`);
  }
  res.redirect('/org-charts/' + id);
});

router.post('/org-charts/:id/save-all', async (req, res) => {
  const cid = u.toInt(req.params.id);
  const ids = [].concat(req.body.node_id || []);
  for (let i = 0; i < ids.length; i++) {
    const nid = u.toInt(ids[i]);
    if (!nid) continue;
    const pid = u.toInt([].concat(req.body.parent_id || [])[i]) || null;
    const role = orgCharts.BRANCH_ROLES[[].concat(req.body.branch_role || [])[i]] ? [].concat(req.body.branch_role || [])[i] : 'line';
    const lay = orgCharts.LAYOUTS[[].concat(req.body.child_layout || [])[i]] ? [].concat(req.body.child_layout || [])[i] : 'horizontal';
    const nm = u.clean([].concat(req.body.custom_name || [])[i]) || null;
    const tt = u.clean([].concat(req.body.custom_title || [])[i]) || null;
    const bg = u.clean([].concat(req.body.org_badge || [])[i]) || null;
    const st = u.toInt([].concat(req.body.sort || [])[i]) || 0;
    await db.q('UPDATE org_chart_nodes SET parent_id=$1,custom_name=$2,custom_title=$3,org_badge=$4,branch_role=$5,child_layout=$6,sort=$7 WHERE id=$8 AND chart_id=$9', [pid===nid?null:pid, nm, tt, bg, role, lay, st, nid, cid]);
  }
  u.flash(req, 'success', 'All organizational chart changes saved.');
  res.redirect('/org-charts/' + cid);
});
router.post('/org-charts/:id/nodes', async (req, res) => {
  const chartId = u.toInt(req.params.id);
  const nodeType = ['official', 'custom', 'ngo'].includes(req.body.node_type) ? req.body.node_type : 'official';
  const officialId = nodeType === 'official' ? u.toInt(req.body.official_id) : null;
  const customName = u.clean(req.body.custom_name);
  const customTitle = u.clean(req.body.custom_title);

  if (nodeType === 'official' && !officialId) {
    u.flash(req, 'danger', 'Please select an existing official or switch to Custom / NGO.');
    return res.redirect('/org-charts/' + chartId);
  }
  if (nodeType !== 'official' && !customName && !customTitle) {
    u.flash(req, 'danger', 'Please enter a name or unit/NGO title.');
    return res.redirect('/org-charts/' + chartId);
  }

  await db.ins('org_chart_nodes', {
    chart_id: chartId,
    parent_id: u.toInt(req.body.parent_id) || null,
    node_type: nodeType,
    official_id: officialId || null,
    custom_name: customName || null,
    custom_title: customTitle || null,
    org_badge: u.clean(req.body.org_badge) || (nodeType === 'ngo' ? 'NGO' : null),
    branch_role: orgCharts.BRANCH_ROLES[req.body.branch_role] ? req.body.branch_role : 'line',
    child_layout: orgCharts.LAYOUTS[req.body.child_layout] ? req.body.child_layout : 'horizontal',
    sort: u.toInt(req.body.sort) || 0,
  });

  u.flash(req, 'success', 'Box added to chart.');
  res.redirect('/org-charts/' + chartId);
});

router.post('/org-charts/:id/nodes/:nid', async (req, res) => {
  const chartId = u.toInt(req.params.id);
  const nodeId = u.toInt(req.params.nid);
  const parentId = u.toInt(req.body.parent_id) || null;

  if (parentId === nodeId) {
    u.flash(req, 'danger', 'A box cannot be its own parent.');
    return res.redirect('/org-charts/' + chartId);
  }

  const nodeType = ['official', 'custom', 'ngo'].includes(req.body.node_type) ? req.body.node_type : 'official';
  const officialId = nodeType === 'official' ? u.toInt(req.body.official_id) : null;

  await db.q(
    `UPDATE org_chart_nodes
     SET parent_id=$1, node_type=$2, official_id=$3, custom_name=$4, custom_title=$5, org_badge=$6, branch_role=$7, child_layout=$8, sort=$9
     WHERE id=$10 AND chart_id=$11`,
    [
      parentId,
      nodeType,
      officialId || null,
      u.clean(req.body.custom_name) || null,
      u.clean(req.body.custom_title) || null,
      u.clean(req.body.org_badge) || null,
      orgCharts.BRANCH_ROLES[req.body.branch_role] ? req.body.branch_role : 'line',
      orgCharts.LAYOUTS[req.body.child_layout] ? req.body.child_layout : 'horizontal',
      u.toInt(req.body.sort) || 0,
      nodeId,
      chartId,
    ]
  );

  u.flash(req, 'success', 'Box updated.');
  res.redirect('/org-charts/' + chartId);
});

router.post('/org-charts/:id/nodes/:nid/delete', async (req, res) => {
  const chartId = u.toInt(req.params.id);
  const nodeId = u.toInt(req.params.nid);
  await db.q('DELETE FROM org_chart_nodes WHERE id = $1 AND chart_id = $2', [nodeId, chartId]);
  u.flash(req, 'success', 'Box removed from chart.');
  res.redirect('/org-charts/' + chartId);
});


// AI Auto-Categorization & Triage for Resident Concerns / Feedback
router.post(["/concerns/:id/ai-triage", "/website/feedback/:id/ai-triage"], u.requireAdmin, async (req, res) => {
  try {
    const msg = await db.one("SELECT * FROM feedback WHERE id = $1", [req.params.id]);
    if (!msg) return res.status(404).json({ ok: false, error: "Concern not found" });
    const triage = await ai.triageCommunityConcern({
      subject: msg.subject,
      message: (msg.location ? "[Location: " + msg.location + "] " : "") + (msg.message || ""),
      categoryHint: msg.type,
      barangayName: (res.locals.settings || {}).barangay,
    });
    await db.q(
      "UPDATE feedback SET ai_category = $1, ai_priority = $2, ai_committee = $3, ai_summary = $4, ai_suggested_reply = $5 WHERE id = $6",
      [triage.category, triage.priority, triage.assigned_committee, triage.summary, triage.suggested_reply, msg.id]
    );
    res.json({ ok: true, triage });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message || "AI triage failed" });
  }
});

router.post('/website/advisory', async (req, res) => {
  const message = (u.clean(req.body.message) || '').slice(0, 250);
  const enabled = req.body.enabled === '1' ? '1' : '';
  if (enabled && !message) {
    u.flash(req, 'warning', 'Enter a message before making the advisory visible.');
    return res.redirect('/website#advisory');
  }
  const level = ['notice', 'important', 'emergency'].includes(req.body.level) ? req.body.level : 'notice';
  await saveSetting('public_advisory', JSON.stringify({ message, enabled, level }));
  u.flash(req, 'success', 'Advisory updated.');
  res.redirect('/website#advisory');
});
module.exports = router;
