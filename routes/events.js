// Events and attendance: create events, then record attendance by scanning residents' ID QR codes
// (online right away, or offline on the device and synced later).
const express = require('express');
const router = express.Router();
const db = require('../db');
const u = require('../lib/util');
const events = require('../lib/events');

const eventFromBody = (b) => ({
  title: u.clean(b.title),
  description: u.clean(b.description),
  event_date: /^\d{4}-\d{2}-\d{2}$/.test(b.event_date || '') ? b.event_date : null,
  start_time: u.clean(b.start_time),
  end_time: u.clean(b.end_time),
  venue: u.clean(b.venue),
  active: b.active === undefined ? true : !!b.active,
});

router.get('/events', async (req, res) => {
  const rows = await db.q(`SELECT e.*, (SELECT count(*)::int FROM event_attendance a WHERE a.event_id=e.id) AS attendees
    FROM events e ORDER BY e.event_date DESC NULLS LAST, e.id DESC`);
  res.render('events/list', { title: 'Events & Attendance', rows });
});

router.get('/events/new', (req, res) => {
  res.render('events/form', { title: 'New event', ev: { event_date: u.today(), active: true } });
});

router.post('/events', async (req, res) => {
  const data = eventFromBody(req.body);
  if (!data.title) {
    u.flash(req, 'danger', 'Please enter the event title.');
    return res.redirect('/events/new');
  }
  const ev = await db.ins('events', { ...data, created_by: req.user.id });
  await u.audit(req, 'added', 'event', ev.id, ev.title);
  u.flash(req, 'success', 'Event created. You can now scan attendance.');
  res.redirect('/events/' + ev.id);
});

router.get('/events/scan', async (req, res) => {
  // The scanner page; it also works offline after being opened once online.
  res.render('events/scan', { title: 'Scan attendance', bare: false, eventId: u.toInt(req.query.event) || 0 });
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
  res.render('events/show', { title: ev.title, ev, rows, bySitio, print: req.query.print === '1' });
});

router.get('/events/:id/edit', async (req, res, next) => {
  const ev = await db.one('SELECT * FROM events WHERE id=$1', [u.toInt(req.params.id)]);
  if (!ev) return next();
  res.render('events/form', { title: 'Edit event', ev });
});

router.post('/events/:id', async (req, res, next) => {
  const id = u.toInt(req.params.id);
  if (!(await db.one('SELECT id FROM events WHERE id=$1', [id]))) return next();
  const data = eventFromBody(req.body);
  if (!data.title) {
    u.flash(req, 'danger', 'Please enter the event title.');
    return res.redirect(`/events/${id}/edit`);
  }
  await db.upd('events', id, { ...data, active: !!req.body.active });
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

// Online scan or manual add. Returns JSON for the scanner page.
router.post('/events/:id/attend', express.json(), async (req, res) => {
  const out = await events.record({
    eventId: u.toInt(req.params.id), code: req.body.code, residentId: req.body.resident_id,
    scannedAt: req.body.scanned_at, userId: req.user.id, method: req.body.method,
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
