// Public website pages.
const express = require('express');
const router = express.Router();
const db = require('../db');
const u = require('../lib/util');
const content = require('../lib/content');
const feedback = require('../lib/feedback');
const committees = require('../lib/committees');
const orgCharts = require('../lib/org-charts');
const ai = require('../lib/ai');
const { portalSettings, canRequestTemplate } = require('../lib/service-availability');

const count = async (sql, params) => (await db.one(sql, params)).n;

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

const { organizationStats } = require('../lib/stats');

function parseOrgCategories(raw) {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.map((x) => String(x || '').trim()).filter(Boolean) : [];
  } catch (e) {
    return String(raw).split(/[\n,]+/).map((x) => x.trim()).filter(Boolean);
  }
}

router.use((req, res, next) => {
  res.locals.site = true;
  res.locals.activeAdvisory = (() => { try { const a = JSON.parse(res.locals.settings.public_advisory || '{}'); return a.enabled ? a : null; } catch (e) { return null; } })();
  next();
});

// Fills {{barangay}} etc. in page text written by staff.
const pageText = (html, s) => String(html || '').replace(/\{\{\s*(barangay|municipality|province|captain)\s*\}\}/g, (m, k) => u.esc(s[k] || ''));

router.get('/', async (req, res) => {
  const today = u.today();
  const yr = Number(today.slice(0, 4));
  const md = today.slice(4);
  const cutoff = (age) => `${yr - age}${md}`;

  const [posts, hotlines, photos, services, projects, officials, demoSummary, sitioStats, hhTotal, famTotal] = await Promise.all([
    content.list('post'),
    (await content.list('hotline')).filter(h=>h.name&&h.number),
    content.list('photo'),
    content.list('service'),
    content.list('project'),
    content.list('official'),
    db.one(
      `SELECT
        count(*)::int AS total,
        count(*) FILTER (WHERE sex='Male')::int AS male,
        count(*) FILTER (WHERE sex='Female')::int AS female,
        count(*) FILTER (WHERE birthdate IS NOT NULL AND birthdate > $1)::int AS children,
        count(*) FILTER (WHERE birthdate IS NOT NULL AND birthdate <= $1 AND birthdate > $2)::int AS youth,
        count(*) FILTER (WHERE birthdate IS NOT NULL AND birthdate <= $2 AND birthdate > $3)::int AS adults,
        count(*) FILTER (WHERE birthdate IS NOT NULL AND birthdate <= $3)::int AS seniors,
        count(*) FILTER (WHERE voter)::int AS voters,
        count(*) FILTER (WHERE is_pwd)::int AS pwd,
        count(*) FILTER (WHERE is_4ps)::int AS four_ps
      FROM residents
      WHERE status='active'`,
      [cutoff(15), cutoff(30), cutoff(60)]
    ),
    db.q(
      `SELECT s.id, s.name,
        (SELECT count(*)::int FROM residents r WHERE r.sitio_id=s.id AND r.status='active') AS population,
        (SELECT count(*)::int FROM households h WHERE h.sitio_id=s.id) AS households
      FROM sitios s ORDER BY s.name`
    ),
    count('SELECT count(*)::int n FROM households'),
    count('SELECT count(*)::int n FROM families'),
  ]);

  const featured = hotlines.filter((h) => h.featured);
  const homePhotos = parseJsonSetting(res.locals.settings.home_photos, []);
  const homeQuickLinks = parseJsonSetting(res.locals.settings.home_quick_links, []);

  const demographics = {
    ...(demoSummary || {
      total: 0, male: 0, female: 0, children: 0, youth: 0, adults: 0, seniors: 0, voters: 0, pwd: 0, four_ps: 0,
    }),
    households: hhTotal,
    families: famTotal,
    sitiosCount: sitioStats.length,
    sitios: sitioStats,
  };

  const orgStats = await organizationStats(res.locals.settings);

  res.render('site/home', {
    title: null,
    notices: posts.filter((p) => p.published !== false && p.title && p.pinned).slice(0, 3),
    latest: posts.filter((p) => p.published !== false && p.title).slice(0, 3),
    events: posts.filter((p) => p.event_date && p.event_date >= today).sort((a, b) => a.event_date.localeCompare(b.event_date)).slice(0, 4),
    hotlines: (featured.length ? featured : hotlines).slice(0, 6),
    photos: photos.filter((ph) => ph.image).slice(0, 8),
    services: services.slice(0, 6),
    projects: projects.filter((p) => p.status === 'Ongoing').slice(0, 3),
    captain: officials.find((o) => o.group === 'Punong Barangay'),
    welcome: pageText(res.locals.settings.welcome_message, res.locals.settings),
    homePhotos,
    homeQuickLinks,
    demographics,
    orgStats,
  });
});

router.get('/about', async (req, res) => {
  const seniorCutoff = `${Number(u.today().slice(0, 4)) - 60}${u.today().slice(4)}`;
  const minorCutoff = `${Number(u.today().slice(0, 4)) - 18}${u.today().slice(4)}`;
  const active = "status='active'";
  const stats = {
    population: await count(`SELECT count(*)::int n FROM residents WHERE ${active}`),
    households: await count('SELECT count(*)::int n FROM households'),
    families: await count('SELECT count(*)::int n FROM families'),
    sitios: await count('SELECT count(*)::int n FROM sitios'),
    male: await count(`SELECT count(*)::int n FROM residents WHERE ${active} AND sex='Male'`),
    female: await count(`SELECT count(*)::int n FROM residents WHERE ${active} AND sex='Female'`),
    minors: await count(`SELECT count(*)::int n FROM residents WHERE ${active} AND birthdate > $1`, [minorCutoff]),
    seniors: await count(`SELECT count(*)::int n FROM residents WHERE ${active} AND birthdate <= $1`, [seniorCutoff]),
    voters: await count(`SELECT count(*)::int n FROM residents WHERE ${active} AND voter`),
  };
  stats.adults = Math.max(0, stats.population - stats.minors - stats.seniors);
  const sitios = await db.q(`SELECT s.name, (SELECT count(*)::int FROM residents r WHERE r.sitio_id=s.id AND r.status='active') AS residents,
    (SELECT count(*)::int FROM households h WHERE h.sitio_id=s.id) AS households FROM sitios s ORDER BY s.name`);
  const defaultCustomId = await orgCharts.getDefaultChartId();
  const chart = (defaultCustomId ? await orgCharts.getChart(defaultCustomId) : null) || await committees.chart('all');
  res.render('site/about', { title: 'About Us', stats, sitios, chart, pageText });
});

router.get('/population', async (req, res) => {
  const sitios = await db.q('SELECT id, name FROM sitios ORDER BY name');
  const selectedSitioId = u.toInt(req.query.sitio) || 0;
  const selectedSitio = selectedSitioId ? sitios.find((s) => s.id === selectedSitioId) : null;
  const activeSitioId = selectedSitio ? selectedSitio.id : 0;

  const today = u.today();
  const yr = Number(today.slice(0, 4));
  const md = today.slice(4);
  const cutoff = (age) => `${yr - age}${md}`;

  const [summary, civilRows, sitioBreakdown, fieldDefs, residentsExtra] = await Promise.all([
    db.one(`SELECT
        count(*)::int AS total,
        count(*) FILTER (WHERE sex='Male')::int AS male,
        count(*) FILTER (WHERE sex='Female')::int AS female,
        count(*) FILTER (WHERE birthdate IS NOT NULL AND birthdate > $2)::int AS children,
        count(*) FILTER (WHERE birthdate IS NOT NULL AND birthdate <= $2 AND birthdate > $3)::int AS youth,
        count(*) FILTER (WHERE birthdate IS NOT NULL AND birthdate <= $3 AND birthdate > $4)::int AS adults,
        count(*) FILTER (WHERE birthdate IS NOT NULL AND birthdate <= $4)::int AS seniors,
        count(*) FILTER (WHERE voter)::int AS voters,
        count(*) FILTER (WHERE is_pwd)::int AS pwd,
        count(*) FILTER (WHERE is_4ps)::int AS four_ps
      FROM residents
      WHERE status='active' AND ($1=0 OR sitio_id=$1)`,
      [activeSitioId, cutoff(15), cutoff(30), cutoff(60)]
    ),
    db.q(`SELECT coalesce(nullif(trim(civil_status),''), 'Unspecified') AS label, count(*)::int AS count
      FROM residents WHERE status='active' AND ($1=0 OR sitio_id=$1)
      GROUP BY 1 ORDER BY count DESC`, [activeSitioId]),
    db.q(`SELECT s.id, s.name,
        (SELECT count(*)::int FROM residents r WHERE r.sitio_id=s.id AND r.status='active') AS population,
        (SELECT count(*)::int FROM residents r WHERE r.sitio_id=s.id AND r.status='active' AND r.sex='Male') AS male,
        (SELECT count(*)::int FROM residents r WHERE r.sitio_id=s.id AND r.status='active' AND r.sex='Female') AS female,
        (SELECT count(*)::int FROM households h WHERE h.sitio_id=s.id) AS households,
        (SELECT count(*)::int FROM families f JOIN households h ON h.id=f.household_id WHERE h.sitio_id=s.id) AS families
      FROM sitios s ORDER BY s.name`),
    db.q("SELECT * FROM resident_fields WHERE active=true AND type IN ('select','yesno') ORDER BY group_name, sort, id"),
    db.q("SELECT extra FROM residents WHERE status='active' AND ($1=0 OR sitio_id=$1) AND extra IS NOT NULL AND extra <> ''", [activeSitioId]),
  ]);

  const hhCount = await count('SELECT count(*)::int n FROM households WHERE ($1=0 OR sitio_id=$1)', [activeSitioId]);
  const famCount = await count('SELECT count(*)::int n FROM families f JOIN households h ON h.id=f.household_id WHERE ($1=0 OR h.sitio_id=$1)', [activeSitioId]);

  const parsedExtras = residentsExtra.map((row) => {
    try {
      const obj = JSON.parse(row.extra || '{}');
      return obj && typeof obj === 'object' ? obj : {};
    } catch (e) {
      return {};
    }
  });

  const sectoralStats = fieldDefs.map((f) => {
    const opts = f.type === 'yesno' ? ['Yes', 'No'] : String(f.options || '').split('\n').map((x) => x.trim()).filter(Boolean);
    const counts = Object.fromEntries(opts.map((o) => [o, 0]));
    for (const obj of parsedExtras) {
      const val = obj[f.id];
      if (Array.isArray(val)) {
        for (const v of val) if (counts[v] !== undefined) counts[v]++;
      } else if (typeof val === 'string' && counts[val] !== undefined) {
        counts[val]++;
      }
    }
    return { label: f.label, group_name: f.group_name, counts };
  });

  const orgStats = await organizationStats(res.locals.settings, activeSitioId); const sexBreakdown = await require('../lib/stats').sexBreakdown(res.locals.settings, activeSitioId); const incidentCats = await db.q("SELECT COALESCE(NULLIF(trim(type),''),'Unspecified') AS type, COUNT(*)::int AS count FROM incidents GROUP BY 1 ORDER BY 2 DESC LIMIT 8").catch(()=>[]);

  if (orgStats.length) {
    sectoralStats.push({
      label: 'Community Organizations & Associations',
      group_name: 'affiliation',
      counts: Object.fromEntries(orgStats.map((o) => [o.name, o.count])),
    });
  }

  res.render('site/population', {
    title: selectedSitio ? `Population Profile — Sitio ${selectedSitio.name}` : 'Barangay Population Profile',
    sitios,
    selectedSitio,
    summary: { ...summary, households: hhCount, families: famCount },
    civilRows,
    sitioBreakdown,
    sectoralStats, orgStats, sexBreakdown, incidentCats });
});

router.get('/officials', async (req, res) => {
  const officials = await content.list('official');
  const groups = content.allOfficialGroups(officials).map((g) => [g, officials.filter((o) => o.group === g)]).filter(([, list]) => list.length);
  res.render('site/officials', { title: 'Barangay Officials', groups, officials, roles: await committees.byOfficial(), committeeList: await committees.list() });
});

router.get(['/officials/structure','/structure'], async (req, res) => {
  const customCharts = await orgCharts.listCharts();
  const defaultCustomId = await orgCharts.getDefaultChartId();

  let view = 'all';
  let key = '';
  let chart = null;

  if (req.query.chart) {
    view = 'custom';
    key = String(req.query.chart);
    chart = await orgCharts.getChart(u.toInt(req.query.chart));
  } else if (req.query.committee) {
    view = 'committee';
    key = String(req.query.committee);
    chart = await committees.chart('committee', key);
  } else if (req.query.group) {
    view = 'group';
    key = String(req.query.group);
    chart = await committees.chart('group', key);
  } else if (defaultCustomId && req.query.mode !== 'auto') {
    view = 'all';
    chart = await orgCharts.getChart(defaultCustomId);
  }

  if (!chart) {
    chart = await committees.chart('all');
  }

  const officials = await content.list('official');
  const groups = content.allOfficialGroups(officials).filter((g) => officials.some((o) => o.group === g));
  res.render('site/structure', {
    title: 'Organizational Structure',
    chart,
    view,
    key,
    groups,
    committeeList: await committees.list(),
    customCharts,
  });
});

router.get('/services', async (req, res) => {
  const services = await content.list('service');
  const templates = await db.q("SELECT id, name, category, fee, form_scope, processing_time, public_summary, publish_public FROM templates WHERE active AND coalesce(form_scope,'issuance')<>'internal' ORDER BY category, name");
  const linked = new Set(services.map((s) => Number(s.template)));
  const config = portalSettings(res.locals.settings);
  const pubTemplates = templates.filter((t) => t.publish_public && !linked.has(Number(t.id)) && canRequestTemplate(t, config));
  const pubLayouts = await db.q("SELECT id, name, category, public_summary FROM form_layouts WHERE active AND publish_public AND form_scope='public_downloadable' ORDER BY category, name");
  const groups = content.SERVICE_CATEGORIES.map((c) => [c, services.filter((s) => s.category === c)]).filter(([, l]) => l.length);
  res.render('site/services', {
    title: 'Barangay Services', groups, pubTemplates, pubLayouts,
    templatesById: Object.fromEntries(templates.map((t) => [t.id, t])),
    allowOnline: config.allow_requests !== false,
  });
});

async function loadPublishedForm(req, res, next) {
  const f = await db.one("SELECT * FROM form_layouts WHERE id=$1 AND active AND publish_public AND form_scope='public_downloadable'", [u.toInt(req.params.id)]);
  if (!f) return next();
  try { f.pagesList = JSON.parse(f.pages || '[]'); } catch (e) { f.pagesList = []; }
  if (!Array.isArray(f.pagesList)) f.pagesList = [];
  req.publicForm = f;
  return next();
}

router.get('/forms/public/:id/print/page/:page', loadPublishedForm, (req, res, next) => {
  if (!req.publicForm) return next();
  return require('../lib/files').sendFormPage(req, res, next, req.publicForm.pagesList);
});

router.get('/forms/public/:id/print', loadPublishedForm, async (req, res, next) => {
  const f = req.publicForm;
  if (!f) return next();
  try { f.fieldList = JSON.parse(f.fields || '[]'); } catch (e) { f.fieldList = []; }
  if (!Array.isArray(f.fieldList)) f.fieldList = [];
  const settings = await u.getSettings();
  const values = { barangay: settings.barangay, municipality: settings.municipality, province: settings.province, captain: settings.captain, secretary: settings.secretary, treasurer: settings.treasurer };
  res.render('forms/layout-print', { title: f.name, f, values, resident: null, residents: [], publicView: true });
});

router.get('/services/:id', async (req, res, next) => {
  const s = await content.get('service', req.params.id);
  if (!s || s.active === false) return next();
  const t = s.template ? await db.one("SELECT id, name, category, fee, processing_time, form_scope FROM templates WHERE id=$1 AND active AND coalesce(form_scope,'issuance')<>'internal'", [u.toInt(s.template)]) : null;
  const others = (await content.list('service')).filter((x) => x.id !== s.id).slice(0, 6);
  res.render('site/service', { title: s.name, s, t, others, canApplyOnline: canRequestTemplate(t, portalSettings(res.locals.settings)) });
});

/* ---------- Frequently Asked Questions & AI Helpdesk ---------- */

router.get('/faq', async (req, res) => {
  const category = content.FAQ_CATEGORIES.includes(req.query.category) ? req.query.category : '';
  const q = String(req.query.q || '').trim().toLowerCase();
  const all = await content.list('faq');

  const filtered = all.filter((f) => {
    if (category && f.category !== category) return false;
    if (q) {
      const hay = `${f.question || ''} ${String(f.answer || '').replace(/<[^>]+>/g, ' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const groups = content.FAQ_CATEGORIES
    .map((c) => [c, filtered.filter((f) => f.category === c)])
    .filter(([, list]) => list.length);

  const featured = !category && !q ? all.filter((f) => f.featured) : [];
  const aiEnabled = await ai.hasApiKey();

  res.render('site/faq', {
    title: 'Frequently Asked Questions',
    faqs: filtered,
    groups,
    featured,
    category,
    categories: content.FAQ_CATEGORIES,
    q: req.query.q || '',
    total: all.length,
    aiEnabled,
  });
});

const faqHits = new Map();
router.post('/faq/ask', express.json(), async (req, res) => {
  const now = Date.now();
  const hits = (faqHits.get(req.ip) || []).filter((t) => now - t < 3600000);
  if (hits.length >= 25) {
    return res.status(429).json({
      ok: false,
      error: 'Too many AI questions from your connection. Please browse the FAQs below or try again later.',
    });
  }
  try {
    const out = await ai.answerFaqQuestion({ question: req.body && req.body.question });
    faqHits.set(req.ip, [...hits, now]);
    res.json({ ok: true, ...out });
  } catch (e) {
    res.status(e instanceof u.UserError ? 400 : 500).json({
      ok: false,
      error: e instanceof u.UserError ? e.message : 'Unable to answer right now. Please check the FAQs below.',
    });
  }
});

router.get('/news', async (req, res) => {
  const category = content.POST_CATEGORIES.includes(req.query.category) ? req.query.category : '';
  const all = await content.list('post');
  const list = category ? all.filter((p) => p.category === category) : all;
  const page = Math.max(1, u.toInt(req.query.page) || 1);
  const per = 9;
  const today = u.today();
  res.render('site/news', {
    title: 'News and Announcements', category, categories: content.POST_CATEGORIES,
    posts: list.slice((page - 1) * per, page * per), page, pages: Math.max(1, Math.ceil(list.length / per)),
    events: all.filter((p) => p.event_date && p.event_date >= today).sort((a, b) => a.event_date.localeCompare(b.event_date)).slice(0, 6),
  });
});

router.get('/news/:id', async (req, res, next) => {
  const p = await content.get('post', req.params.id);
  if (!p || p.published === false) return next();
  const more = (await content.list('post')).filter((x) => x.id !== p.id).slice(0, 4);
  res.render('site/post', { title: p.title, p, more });
});

router.get('/transparency', async (req, res) => {
  const all = await content.list('disclosure');
  const years = [...new Set(all.map((d) => d.year).filter(Boolean))].sort((a, b) => b - a);
  const year = u.toInt(req.query.year) || 0;
  const list = year ? all.filter((d) => Number(d.year) === year) : all;
  const groups = content.DISCLOSURE_CATEGORIES.map((c) => [c, list.filter((d) => d.category === c)]);
  const projects = await content.list('project'); res.render('site/transparency', { title: 'Transparency', groups, years, year, total: list.length, projects });
});

router.get('/projects', async (req, res) => {
  const status = content.PROJECT_STATUSES.includes(req.query.status) ? req.query.status : '';
  const category = content.PROJECT_CATEGORIES.includes(req.query.category) ? req.query.category : '';
  const all = await content.list('project');
  const list = all.filter((p) => (!status || p.status === status) && (!category || p.category === category));
  const totals = Object.fromEntries(content.PROJECT_STATUSES.map((s) => [s, all.filter((p) => p.status === s).length]));
  res.render('site/projects', { title: 'Programs and Projects', projects: list, status, category, statuses: content.PROJECT_STATUSES, categories: content.PROJECT_CATEGORIES, totals });
});

router.get('/projects/:id', async (req, res, next) => {
  const p = await content.get('project', req.params.id);
  if (!p) return next();
  res.render('site/project', { title: p.title, p });
});

router.get('/emergency', async (req, res) => {
  const [hotlines, evac, hazards] = await Promise.all(['hotline', 'evacuation', 'hazard'].map((t) => content.list(t)));
  const groups = content.HOTLINE_CATEGORIES.map((c) => [c, hotlines.filter((h) => h.category === c)]).filter(([, l]) => l.length);
  res.render('site/emergency', { title: 'Emergency Information', groups, evac, hazards, pageText });
});

router.get('/citizens-corner', async (req, res) => {
  await ensureFeedbackPublishColumn();
  const [stats, publishedFeedback] = await Promise.all([
    db.one(`SELECT count(*)::int AS total, count(*) FILTER (WHERE status IN ('resolved','closed'))::int AS resolved, count(*) FILTER (WHERE type='Suggestion')::int AS suggestions, round(avg(rating) FILTER (WHERE rating IS NOT NULL), 1) AS avg_rating FROM feedback`),
    db.q(`SELECT id, tracking_no, type, subject, location, rating, message, name, anonymous, status, response, created_at FROM feedback WHERE published=true ORDER BY coalesce(updated_at, created_at) DESC, id DESC LIMIT 12`)
  ]);
  res.render('site/citizens-corner', { title: "Citizen's Corner", stats, publishedFeedback });
});

router.get('/community', async (req, res) => {
  await ensureFeedbackPublishColumn();
  const [posts, photos, publishedFeedback] = await Promise.all([
    content.list('post'),
    content.list('photo'),
    db.q(
      `SELECT id, tracking_no, type, subject, message, name, anonymous, status, response, created_at, updated_at
       FROM feedback
       WHERE published = true
       ORDER BY coalesce(updated_at, created_at) DESC, id DESC
       LIMIT 24`
    ),
  ]);
  const today = u.today();
  res.render('site/community', {
    title: 'Community',
    types: content.FEEDBACK_TYPES,
    events: posts.filter((p) => p.event_date && p.event_date >= today).sort((a, b) => a.event_date.localeCompare(b.event_date)).slice(0, 6),
    photos: photos.slice(0, 6),
    publishedFeedback,
  });
});

// Simple limit on public submissions: 8 per address per hour.
const recent = new Map();
router.post('/community/feedback', async (req, res) => {
  if (req.body.website) return res.redirect('/community'); // hidden field that only bots fill in
  const now = Date.now();
  const hits = (recent.get(req.ip) || []).filter((t) => now - t < 3600000);
  if (hits.length >= 8) {
    u.flash(req, 'danger', 'Too many submissions from your connection. Please try again later or visit the barangay hall.');
    return res.redirect(req.body.return_to === 'citizens-corner' ? '/citizens-corner#facilities' : '/community#feedback');
  }
  try {
    const no = await feedback.create(req, req.body, { userId: req.user ? req.user.id : null });
    recent.set(req.ip, [...hits, now]);
    u.flash(req, 'success', `Thank you. Your tracking number is ${no}. Keep it to check the status of your concern.`);
    res.redirect('/track?no=' + encodeURIComponent(no));
  } catch (e) {
    if (!(e instanceof u.UserError)) throw e;
    u.flash(req, 'danger', e.message);
    res.redirect('/community#feedback');
  }
});

router.get('/track', async (req, res) => {
  const no = String(req.query.no || '').trim().toUpperCase().slice(0, 30);
  const item = no ? await db.one('SELECT id, tracking_no, type, subject, status, response, created_at, updated_at FROM feedback WHERE tracking_no=$1', [no]) : null;
  const logs = item ? await db.q("SELECT action, created_at FROM feedback_logs WHERE feedback_id=$1 AND action <> 'updated' ORDER BY id", [item.id]) : [];
  res.render('site/track', { title: 'Track a Request', no, item, logs });
});

router.get('/gallery', async (req, res) => {
  const album = content.ALBUMS.includes(req.query.album) ? req.query.album : '';
  const all = await content.list('photo');
  res.render('site/gallery', { title: 'Gallery', photos: album ? all.filter((p) => p.album === album) : all, album, albums: content.ALBUMS });
});

router.get('/contact', async (req, res) => {
  const officials = (await content.list('official')).filter((o) => o.phone || o.email);
  res.render('site/contact', { title: 'Contact Us', officials });
});

const POLICY = { privacy: ['Privacy Notice', 'privacy_notice'], terms: ['Terms of Use', 'terms_of_use'], accessibility: ['Accessibility', 'accessibility'] };
for (const [path, [title, key]] of Object.entries(POLICY)) {
  router.get('/' + path, (req, res) => res.render('site/page', { title, html: pageText(res.locals.settings[key], res.locals.settings) }));
}

router.get('/search', async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 80);
  const ql = q.toLowerCase();
  const SECTIONS = [
    { title: 'History and background', section: 'About', url: '/about#history', desc: 'Barangay origins, historical milestones, and background' },
    { title: 'Vision and Mission', section: 'About', url: '/about#vision', desc: 'Adopted vision, mission, and governance direction' },
    { title: 'Geographic location and boundaries', section: 'About', url: '/about#location', desc: 'Location, sitios/puroks, and boundaries' },
    { title: 'Barangay map', section: 'About', url: '/about#map', desc: 'Barangay map and public landmarks' },
    { title: 'Awards & Recognitions', section: 'About', url: '/about#awards', desc: 'Official awards, recognitions, and milestones' },
    { title: 'About BIMS & Developer Acknowledgment', section: 'About', url: '/about#bims-dev', desc: 'System overview and Data Privacy Act notice' },
    { title: 'Barangay Services', section: 'Services', url: '/services', desc: 'Certificates, clearances, permits, fees, and timelines' },
    { title: "Citizen's Corner", section: 'Participation', url: '/citizens-corner', desc: 'Report issues, file complaints, share suggestions, or rate services' },
    { title: 'Community News, Events & Directory', section: 'Community', url: '/community', desc: 'Announcements, events, organizations, and gallery' },
    { title: 'Transparency & Projects', section: 'Transparency', url: '/transparency', desc: 'Public disclosures, financial reports, and projects' },
    { title: 'Contact Us', section: 'Contact', url: '/contact', desc: 'Barangay hall contact details, office hours, and inquiries' }
  ];
  const secs = ql ? SECTIONS.filter(x => [x.title, x.section, x.desc, x.url].join(' ').toLowerCase().includes(ql)) : [];
  const [svcs, posts, offs, projs, docs] = ql ? await Promise.all([
    content.list('service'), content.list('post'), content.list('official'), content.list('project'), content.list('disclosure')
  ]).then(a => a.map(l => l.filter(x => [x.name,x.title,x.summary,x.category,x.position,x.description].join(' ').toLowerCase().includes(ql)))) : [[],[],[],[],[]];
  res.render('site/search', { title: q ? 'Search: ' + q : 'Search', q, secs, svcs, posts, offs, projs, docs });
});

router.get('/directory', (req, res) => res.render('site/directory', { title: 'Government Directory' }));

module.exports = router;
