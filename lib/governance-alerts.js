const db = require('../db');
const u = require('./util');
const sms = require('./sms');
const emailQueue = require('./email-queue');
let tableReady = false, running = false;
async function ensureSchema() {
  if (tableReady) return;
  await db.q(`CREATE TABLE IF NOT EXISTS governance_alerts_log (
    id SERIAL PRIMARY KEY, alert_kind TEXT NOT NULL, ref_key TEXT NOT NULL,
    recipient TEXT, channel TEXT, summary TEXT, sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (alert_kind, ref_key)
  )`);
  await db.q(`DO $$ BEGIN
    ALTER TABLE documents ADD COLUMN IF NOT EXISTS valid_until TEXT;
    ALTER TABLE documents ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active';
    ALTER TABLE incidents ADD COLUMN IF NOT EXISTS next_hearing_at TIMESTAMPTZ;
    ALTER TABLE incidents ADD COLUMN IF NOT EXISTS mediation_deadline DATE;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS assigned_sitio_id INT;
  EXCEPTION WHEN undefined_table THEN NULL; END $$;`);
  tableReady = true;
}
function manilaNow() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false,
  }).formatToParts(new Date());
  const m = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return { dateStr: `${m.year}-${m.month}-${m.day}`, hour: Number(m.hour || 0) };
}
async function alreadyLogged(k, r) {
  return !!(await db.one('SELECT id FROM governance_alerts_log WHERE alert_kind=$1 AND ref_key=$2', [k, r]));
}
async function logAlert(k, r, rec, ch, sum) {
  await db.q('INSERT INTO governance_alerts_log (alert_kind,ref_key,recipient,channel,summary) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING', [k, r, rec || '', ch || 'sms', sum || '']);
}
async function queueReminder({ phone, email, subject, body }) {
  const ch = [];
  if (phone && sms.normalize(phone)) { try { await sms.queue({ numbers: [phone], body }); ch.push('sms'); } catch (_) {} }
  if (email && /@/.test(email)) { try { await emailQueue.add({ to: [email], subject, body }); ch.push('email'); } catch (_) {} }
  return ch.join('+') || 'logged';
}
async function runDailyChecks({ force = false } = {}) {
  if (running) return { skipped: true };
  running = true;
  const stats = { permits: 0, documents: 0, seniors: 0, hearings: 0 };
  try {
    await ensureSchema();
    const { dateStr, hour } = manilaNow();
    if (!force && hour < 7) return { skipped: true };
    const brgy = (await db.settings()).barangay_name || 'Barangay Mandaug';
    const permits = await db.q(`SELECT p.id,p.permit_no,p.type,p.business_name,p.applicant_name,p.valid_until,r.phone,r.email FROM permits p LEFT JOIN residents r ON r.id=p.resident_id WHERE p.status='approved' AND p.valid_until ~ '^\\d{4}-\\d{2}-\\d{2}$' AND (p.valid_until::date - $1::date) BETWEEN 0 AND 15`, [dateStr]);
    for (const p of permits) {
      const k = `permit-${p.id}-${p.valid_until}`;
      if (await alreadyLogged('permit_expiry_15d', k)) continue;
      const lbl = p.business_name ? `${p.type} (${p.business_name})` : p.type;
      const msg = `Maayong adlaw ${p.applicant_name}! Pahibalo gikan sa ${brgy}: ang imong ${lbl} (${p.permit_no || '#' + p.id}) ma-expire karong ${p.valid_until}. Palihug bisita sa Barangay Hall alang sa renewal.`;
      const ch = await queueReminder({ phone: p.phone, email: p.email, subject: `Permit Renewal - ${brgy}`, body: msg });
      await logAlert('permit_expiry_15d', k, p.phone || p.email || p.applicant_name, ch, `${lbl} expires ${p.valid_until}`);
      stats.permits++;
    }
    const docs = await db.q(`SELECT d.id,d.control_no,d.template_name,d.valid_until,r.first_name,r.last_name,r.phone,r.email FROM documents d JOIN residents r ON r.id=d.resident_id WHERE COALESCE(d.status,'active')='active' AND d.valid_until ~ '^\\d{4}-\\d{2}-\\d{2}$' AND (d.valid_until::date - $1::date) BETWEEN 0 AND 15`, [dateStr]);
    for (const d of docs) {
      const k = `doc-${d.id}-${d.valid_until}`;
      if (await alreadyLogged('doc_expiry_15d', k)) continue;
      const name = `${d.first_name} ${d.last_name}`.trim();
      const msg = `Maayong adlaw ${name}! Pahibalo gikan sa ${brgy}: ang imong ${d.template_name || 'Document'} (${d.control_no || '#' + d.id}) ma-expire karong ${d.valid_until}.`;
      const ch = await queueReminder({ phone: d.phone, email: d.email, subject: `Document Renewal - ${brgy}`, body: msg });
      await logAlert('doc_expiry_15d', k, d.phone || d.email || name, ch, `${d.template_name} expires ${d.valid_until}`);
      stats.documents++;
    }
    const s60 = await db.q(`SELECT id,first_name,last_name,birthdate,phone,email,purok FROM residents WHERE status='active' AND birthdate ~ '^\\d{4}-\\d{2}-\\d{2}$' AND EXTRACT(YEAR FROM AGE(($1::date + INTERVAL '15 days'),birthdate::date))=60 AND EXTRACT(YEAR FROM AGE($1::date,birthdate::date))<=60`, [dateStr]);
    for (const r of s60) {
      const yr60 = Number(r.birthdate.slice(0, 4)) + 60, b60 = `${yr60}${r.birthdate.slice(4)}`, k = `senior60-${r.id}-${yr60}`;
      if (await alreadyLogged('senior_milestone_60', k)) continue;
      const msg = `Advance Happy 60th Birthday ${r.first_name}! Gikan sa ${brgy}: kwalipikado ka na alang sa Senior Citizen registration karong ${b60}.`;
      const ch = await queueReminder({ phone: r.phone, email: r.email, subject: `Senior Citizen Registration - ${brgy}`, body: msg });
      await logAlert('senior_milestone_60', k, r.phone || r.email || r.first_name, ch, `Turns 60 on ${b60}`);
      stats.seniors++;
    }
    const hearings = await db.q(`SELECT i.id,i.case_no,i.complainant,i.respondent,i.complainant_phone,i.complainant_email,i.respondent_phone,i.respondent_email,i.next_hearing_at,rc.phone AS cp,rc.email AS ce,rr.phone AS rp,rr.email AS re FROM incidents i LEFT JOIN residents rc ON rc.id=i.complainant_resident_id LEFT JOIN residents rr ON rr.id=i.respondent_resident_id WHERE i.status NOT IN ('resolved','dismissed','settled','certified') AND i.next_hearing_at IS NOT NULL AND i.next_hearing_at BETWEEN NOW() AND (NOW() + INTERVAL '24 hours')`);
    for (const h of hearings) {
      const iso = new Date(h.next_hearing_at).toISOString().slice(0, 16), k = `hearing-${h.id}-${iso}`;
      if (await alreadyLogged('kp_hearing_24h', k)) continue;
      const sched = new Date(h.next_hearing_at).toLocaleString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
      const body = `KP HEARING (${brgy}): Case ${h.case_no} (${h.complainant} vs. ${h.respondent}) karong ${sched} sa Barangay Hall.`;
      if (h.complainant_phone || h.cp || h.complainant_email || h.ce) await queueReminder({ phone: h.complainant_phone || h.cp, email: h.complainant_email || h.ce, subject: `KP Hearing: ${h.case_no}`, body });
      if (h.respondent_phone || h.rp || h.respondent_email || h.re) await queueReminder({ phone: h.respondent_phone || h.rp, email: h.respondent_email || h.re, subject: `KP Hearing: ${h.case_no}`, body });
      await logAlert('kp_hearing_24h', k, h.case_no, 'sms+email', `Hearing ${sched}`);
      stats.hearings++;
    }
    return { ok: true, stats };
  } finally { running = false; }
}
async function getSeniorCandidates(limit = 15) {
  await ensureSchema(); const { dateStr } = manilaNow();
  return db.q(`SELECT r.id,r.first_name,r.last_name,r.birthdate,r.phone,COALESCE(s.name,r.purok,'Unassigned') AS sitio_name FROM residents r LEFT JOIN sitios s ON s.id=r.sitio_id WHERE r.status='active' AND r.birthdate ~ '^\\d{4}-\\d{2}-\\d{2}$' AND EXTRACT(YEAR FROM AGE(($1::date + INTERVAL '30 days'),r.birthdate::date))=60 AND EXTRACT(YEAR FROM AGE($1::date,r.birthdate::date))<=60 ORDER BY SUBSTRING(r.birthdate,6,5) ASC LIMIT $2`, [dateStr, limit]);
}
async function getKpDeadlines(limit = 12) {
  await ensureSchema(); const { dateStr } = manilaNow();
  return db.q(`SELECT id,case_no,type,complainant,respondent,status,next_hearing_at,COALESCE(mediation_deadline,(COALESCE(NULLIF(incident_date,'')::date,created_at::date)+INTERVAL '15 days')::date) AS deadline_date,(COALESCE(mediation_deadline,(COALESCE(NULLIF(incident_date,'')::date,created_at::date)+INTERVAL '15 days')::date)-$1::date)::int AS days_left FROM incidents WHERE status NOT IN ('resolved','dismissed','settled','certified') ORDER BY days_left ASC,id DESC LIMIT $2`, [dateStr, limit]);
}
function start() {
  ensureSchema().catch(() => {});
  setTimeout(() => runDailyChecks().catch(() => {}), 20000);
  setInterval(() => runDailyChecks().catch(() => {}), 3600000);
}
module.exports = { ensureSchema, runDailyChecks, getSeniorCandidates, getKpDeadlines, start };
