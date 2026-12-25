// Events and attendance: create events, then record attendance by scanning residents' ID QR codes
// (online right away, or offline on the device and synced later).
const express = require('express');
const router = express.Router();
const db = require('../db');
let eventScanColsReady = false;
async function ensureEventScanColumns() {
  if (eventScanColsReady) return;
  await db.q("ALTER TABLE events ADD COLUMN IF NOT EXISTS scan_sms BOOLEAN NOT NULL DEFAULT false");
  await db.q("ALTER TABLE events ADD COLUMN IF NOT EXISTS scan_sms_lang TEXT");
  await db.q("ALTER TABLE events ADD COLUMN IF NOT EXISTS scan_sms_text TEXT");
  eventScanColsReady = true;
}

const u = require('../lib/util');
const events = require('../lib/events');

const eventFromBody = (b) => ({
  title: u.clean(b.title),
  description: u.clean(b.description),
  event_date: /^\d{4}-\d{2}-\d{2}$/.test(b.event_date || '') ? b.event_date : null,
  start_time: u.clean(b.start_time),
  end_time: u.clean(b.end_time),
  venue: u.clean(b.venue),
  active: !!b.active,
  // Text each attendee when their ID is scanned (or they are added by name).
  scan_sms: !!b.scan_sms,
  scan_sms_lang: ['en', 'fil', 'ceb'].includes(b.scan_sms_lang) ? b.scan_sms_lang : null,
  scan_sms_text: String(b.scan_sms_text || '').trim().slice(0, 300) || null,
});

router.get('/events', async (req, res) => {
  const rows = await db.q(`SELECT e.*, (SELECT count(*)::int FROM event_attendance a WHERE a.event_id=e.id) AS attendees
    FROM events e ORDER BY e.event_date DESC NULLS LAST, e.id DESC`);
  res.render('events/list', { title: 'Events & Attendance', rows });
});

router.get('/events/new', (req, res) => {
  res.render('events/form', { title: 'New event', ev: { event_date: u.today(), active: true }, SCAN_TEXTS: events.SCAN_TEXTS });
});

router.post('/events', async (req, res) => {
  const data = eventFromBody(req.body);
  if (!data.title) {
    u.flash(req, 'danger', 'Please enter the event title.');
    return res.redirect('/events/new');
  }
  await ensureEventScanColumns();
  const ev = await db.transaction(async () => {
    const saved = await db.ins('events', { ...data, created_by: req.user.id });
    await u.audit(req, 'added', 'event', saved.id, saved.title);
    return saved;
  });
  u.flash(req, 'success', ev.active ? 'Event created. You can now scan attendance.' : 'Inactive event saved.');
  res.redirect('/events/' + ev.id);
});

router.get('/events/scan', async (req, res) => {
  // The scanner page; it also works offline after being opened once online.
  if(req.query.shell==='field') res.set('X-BIMS-Field','1');
  res.render('events/scan', { fieldShell:req.query.shell==='field', title: 'Scan attendance', bare: false, eventId: u.toInt(req.query.event) || 0 });
});

/* ---------- Printable QR cards for residents (for scanning when they have no printed ID yet) ---------- */
router.get('/events/qr-cards', async (req, res) => {
  const sitios = await db.q('SELECT id, name, sitio_no FROM sitios ORDER BY name');
  const sitioId = u.toInt(req.query.sitio) || 0;
  const q = String(req.query.q || '').trim();
  const params = [];
  const where = ["r.status='active'", 'r.barangay_id_no IS NOT NULL'];
  if (sitioId) { params.push(sitioId); where.push(`r.sitio_id=$${params.length}`); }
  if (q) { params.push('%' + q.toLowerCase() + '%'); where.push(`(lower(r.first_name || ' ' || r.last_name) LIKE $${params.length} OR lower(r.barangay_id_no) LIKE $${params.length})`); }
  const show = req.query.go === '1';
  const rows = show ? await db.q(
    `SELECT r.id, r.first_name, r.middle_name, r.last_name, r.suffix, r.barangay_id_no, s.name AS sitio
     FROM residents r LEFT JOIN sitios s ON s.id=r.sitio_id WHERE ${where.join(' AND ')}
     ORDER BY s.name NULLS LAST, r.last_name, r.first_name LIMIT 400`, params) : [];
  const base = `${req.protocol}://${req.get('host')}`;
  const cards = await Promise.all(rows.map(async (r) => {
    const sig = u.signVerifyCode('resident', r.id, r.barangay_id_no);
    return { ...r, name: u.fullName(r), secret: u.fmtSecret(sig), qr: await u.qrDataUrl(`${base}/verify?no=${encodeURIComponent(r.barangay_id_no)}&sig=${sig}`, { width: 200, margin: 1 }) };
  }));
  if (show) await u.audit(req, 'printed', 'resident QR cards', null, `${cards.length} card(s)`);
  res.render('events/qr-cards', { title: 'Resident QR cards', bare: true, sitios, sitioId, q, show, cards, perRow: ['2', '3', '4'].includes(String(req.query.per_row)) ? Number(req.query.per_row) : 3 });
});

/* ---------- Printable attendance sheet with choices (columns, sorting, signatories...) ---------- */
const PRINT_COLUMNS = [
  ['no', 'No.'], ['name', 'Name'], ['id', 'ID No.'], ['sitio', 'Sitio'], ['time', 'Time in'],
  ['how', 'How recorded'], ['signature', 'Signature'], ['code', 'Verification code'],
];
function printDefaults(settings) {
  let saved = {};
  try { saved = JSON.parse(settings.attendance_print || '{}'); } catch (e) { saved = {}; }
  return Object.assign({
    heading: 'ATTENDANCE SHEET', note: '', cols: ['no', 'name', 'id', 'sitio', 'time', 'signature'], sort: 'time',
    blank: 5, group: false, paper: 'letter', orient: 'portrait', font: 11, show_header: true, show_qr: true,
    prepared_name: '', prepared_pos: 'Barangay Secretary', noted_name: settings.captain || '', noted_pos: 'Punong Barangay',
  }, saved);
}
function printOptions(q, defaults) {
  if (q.custom !== '1') return defaults;
  const pick = (v, list, d) => (list.includes(v) ? v : d);
  return {
    heading: u.clean(q.heading) || '',
    note: u.clean(q.note) || '',
    cols: [].concat(q.cols || []).filter((c) => PRINT_COLUMNS.some(([k]) => k === c)),
    sort: pick(q.sort, ['time', 'name', 'sitio'], 'time'),
    blank: Math.max(0, Math.min(60, u.toInt(q.blank) || 0)),
    group: q.group === '1',
    paper: pick(q.paper, ['letter', 'a4', 'legal'], 'letter'),
    orient: pick(q.orient, ['portrait', 'landscape'], 'portrait'),
    font: Math.max(8, Math.min(14, u.toInt(q.font) || 11)),
    show_header: q.show_header === '1',
    show_qr: q.show_qr === '1',
    prepared_name: u.clean(q.prepared_name) || '', prepared_pos: u.clean(q.prepared_pos) || '',
    noted_name: u.clean(q.noted_name) || '', noted_pos: u.clean(q.noted_pos) || '',
  };
}

router.post('/events/print-defaults', async (req, res) => {
  const opts = printOptions({ ...req.body, custom: '1' }, printDefaults(res.locals.settings || {}));
  await db.q("INSERT INTO settings (key, value) VALUES ('attendance_print', $1) ON CONFLICT (key) DO UPDATE SET value=$1", [JSON.stringify(opts)]);
  if (u.clearSettingsCache) u.clearSettingsCache();
  u.flash(req, 'success', 'Saved as the default layout for attendance sheets.');
  const back = u.toInt(req.body.event_id);
  res.redirect(back ? `/events/${back}/print` : '/events');
});

router.get('/events/:id/print', async (req, res, next) => {
  const ev = await db.one('SELECT * FROM events WHERE id=$1', [u.toInt(req.params.id)]);
  if (!ev) return next();
  const settings = res.locals.settings || {};
  const opts = printOptions(req.query, printDefaults(settings));
  if (!opts.prepared_name) opts.prepared_name = req.user.full_name || '';
  const order = { time: 'a.scanned_at', name: 'r.last_name, r.first_name', sitio: 's.name NULLS LAST, r.last_name, r.first_name' }[opts.sort];
  const rows = await db.q(
    `SELECT a.id, a.scanned_at, a.method, r.first_name, r.middle_name, r.last_name, r.suffix, r.barangay_id_no, s.name AS sitio
     FROM event_attendance a JOIN residents r ON r.id=a.resident_id LEFT JOIN sitios s ON s.id=r.sitio_id
     WHERE a.event_id=$1 ORDER BY ${opts.group ? 's.name NULLS LAST, ' : ''}${order}`, [ev.id]);
  rows.forEach((r) => { r.code = 'ATT-' + r.id; r.secret = u.fmtSecret(u.signVerifyCode('attendance', r.id, r.code)); });
  const base = `${req.protocol}://${req.get('host')}`;
  const evCode = 'EVT-' + ev.id;
  const evSecret = u.signVerifyCode('event', ev.id, evCode);
  const qr = opts.show_qr ? await u.qrDataUrl(`${base}/verify?no=${evCode}&sig=${evSecret}`, { width: 160, margin: 1 }) : null;
  res.render('events/print', {
    title: `Attendance - ${ev.title}`, bare: true, ev, rows, opts, columns: PRINT_COLUMNS,
    qr, evCode, evSecret: u.fmtSecret(evSecret), verifyBase: base + '/verify',
  });
});

router.get('/events/:id', async (req, res, next) => {
  const ev = await db.one('SELECT * FROM events WHERE id=$1', [u.toInt(req.params.id)]);
  if (!ev) return next();
  const rows = await db.q(
    `SELECT a.*, r.first_name, r.middle_name, r.last_name, r.suffix, r.barangay_id_no, s.name AS sitio, us.username AS recorder
     FROM event_attendance a JOIN residents r ON r.id=a.resident_id LEFT JOIN sitios s ON s.id=r.sitio_id LEFT JOIN users us ON us.id=a.recorded_by
     WHERE a.event_id=$1 ORDER BY a.scanned_at DESC`, [ev.id]);
  const bySitio = await db.q(
    `SELECT coalesce(s.name, 'No sitio') AS sitio, count(*)::int n FROM event_attendance a JOIN residents r ON r.id=a.resident_id
     LEFT JOIN sitios s ON s.id=r.sitio_id WHERE a.event_id=$1 GROUP BY 1 ORDER BY 2 DESC`, [ev.id]);
  // Text reminders: staff limited to certain sitios only see (and can only text) those sitios.
  const scope = u.canScanAllSitios(req.user) ? null : u.getUserSitioIds(req.user);
  const sitios = (await db.q('SELECT id, name FROM sitios ORDER BY name')).filter((s) => scope === null || scope.includes(s.id));
  res.render('events/show', { title: ev.title, ev, rows, bySitio, sitios, audienceOrgs: await require('../lib/audience').orgNames(), print: req.query.print === '1' });
});

router.get('/events/:id/edit', async (req, res, next) => {
  const ev = await db.one('SELECT * FROM events WHERE id=$1', [u.toInt(req.params.id)]);
  if (!ev) return next();
  res.render('events/form', { title: 'Edit event', ev, SCAN_TEXTS: events.SCAN_TEXTS });
});

router.post('/events/:id', async (req, res, next) => {
  const id = u.toInt(req.params.id);
  if (!(await db.one('SELECT id FROM events WHERE id=$1', [id]))) return next();
  const data = eventFromBody(req.body);
  if (!data.title) {
    u.flash(req, 'danger', 'Please enter the event title.');
    return res.redirect(`/events/${id}/edit`);
  }
  await ensureEventScanColumns(); await db.upd('events', id, { ...data, active: !!req.body.active });
  await u.audit(req, 'updated', 'event', id, data.title);
  u.flash(req, 'success', 'Event saved.');
  res.redirect('/events/' + id);
});

router.post('/events/:id/delete', u.requireAdmin, async (req, res, next) => {
  const ev = await db.one('SELECT * FROM events WHERE id=$1', [u.toInt(req.params.id)]);
  if (!ev) return next();
  await db.q('DELETE FROM events WHERE id=$1', [ev.id]);
  await u.audit(req, 'deleted', 'event', ev.id, ev.title);
  u.flash(req, 'success', 'Event deleted.');
  res.redirect('/events');
});

// Returns currently recorded resident IDs and ID numbers so the scanner clears deleted entries.
router.get('/events/:id/attendees-state', async (req, res) => {
  const id = u.toInt(req.params.id);
  const rows = await db.q(
    `SELECT a.resident_id, r.barangay_id_no
     FROM event_attendance a JOIN residents r ON r.id=a.resident_id
     WHERE a.event_id=$1`, [id]
  );
  res.json({
    ok: true,
    keys: rows.flatMap((r) => [
      'r' + r.resident_id,
      r.barangay_id_no ? 'c' + String(r.barangay_id_no).toUpperCase() : null,
    ]).filter(Boolean),
  });
});

// Online scan or manual add. Returns JSON for the scanner page.
router.post('/events/:id/attend', express.json(), async (req, res) => {
  if (req.body.disaster_id != null) return res.status(400).json({ok:false,error:'Use evacuation check-in for disasters.'});
  const out = await events.record({
    eventId: u.toInt(req.params.id), code: req.body.code, residentId: req.body.resident_id,
    scannedAt: req.body.scanned_at, userId: req.user.id, user: req.user, method: req.body.method,
  });
  if (!out.ok) return res.status(400).json(out);
  res.json({ ok: true, duplicate: out.duplicate, name: u.fullName(out.resident) });
});

router.post('/events/:id/attendance/:aid/remove', async (req, res) => {
  await db.q('DELETE FROM event_attendance WHERE id=$1 AND event_id=$2', [u.toInt(req.params.aid), u.toInt(req.params.id)]);
  await u.audit(req, 'removed attendee', 'event', u.toInt(req.params.id), `#${req.params.aid}`);
  res.redirect('/events/' + u.toInt(req.params.id));
});

router.get('/events/:id/attendance.csv', async (req, res, next) => {
  const ev = await db.one('SELECT * FROM events WHERE id=$1', [u.toInt(req.params.id)]);
  if (!ev) return next();
  const rows = await db.q(
    `SELECT r.barangay_id_no, r.last_name, r.first_name, r.middle_name, r.suffix, s.name AS sitio, a.scanned_at, a.method
     FROM event_attendance a JOIN residents r ON r.id=a.resident_id LEFT JOIN sitios s ON s.id=r.sitio_id
     WHERE a.event_id=$1 ORDER BY r.last_name, r.first_name`, [ev.id]);
  const q = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
  const lines = [['No.', 'ID No.', 'Last name', 'First name', 'Middle name', 'Suffix', 'Sitio', 'Time recorded', 'How'].map(q).join(',')];
  rows.forEach((r, i) => lines.push([i + 1, r.barangay_id_no, r.last_name, r.first_name, r.middle_name, r.suffix, r.sitio, String(r.scanned_at).slice(0, 19).replace('T', ' '), r.method === 'manual' ? 'Added by name' : 'QR scan'].map(q).join(',')));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="attendance-${ev.id}.csv"`);
  res.send('﻿' + lines.join('\r\n'));
});

module.exports = router;