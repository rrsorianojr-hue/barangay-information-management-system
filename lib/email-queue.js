// Newsletter emails go into a small waiting list and are sent in BCC batches.
// With the Gmail relay (about 100 recipients a day) whatever does not fit today's
// allowance stays in the list and is sent automatically on the next run (every 30 minutes).
const db = require('../db');
const mailer = require('./mailer');

const BATCH = 40;
let running = false;
let acquiring = false;

// payload: { html, text, attachments: [{ filename, contentType, cid?, content: Buffer }] }
// Recipients are split by the Gmail account that serves their sitio (Settings > Connections).
async function add({ subject, html, text, attachments = [], recipients }) {
  const payload = JSON.stringify({
    html, text,
    attachments: attachments.map((a) => ({ filename: a.filename, contentType: a.contentType, cid: a.cid || null, data: Buffer.from(a.content).toString('base64') })),
  });
  const groups = await require('./senders').groupRecipients(recipients);
  const rows = [];
  for (const [senderId, list] of groups) {
    rows.push(await db.ins('email_queue', { subject, payload, recipients: JSON.stringify(list), total: list.length, sent_count: 0, sender_id: senderId || null }));
  }
  const first = rows[0] || { id: 0 };
  first.ids = rows.map((r) => r.id);
  return first;
}

// Adds and sends what today's allowances permit. Returns { sent, total, waiting, error }.
async function sendNow(opts) {
  const item = await add(opts);
  const out = (await run()).filter((r) => item.ids.includes(r.id));
  const total = opts.recipients.length;
  const sent = out.reduce((n, r) => n + r.sent, 0);
  return { sent, total, waiting: total - sent, error: out.map((r) => r.error).filter(Boolean)[0] || null, ids: item.ids };
}

// Sends what today's allowance permits. Returns a summary per processed item.
async function runUnlocked() {
  if (running) return [];
  running = true;
  const out = [];
  try {
    const rows = await db.q('SELECT * FROM email_queue WHERE done_at IS NULL ORDER BY id LIMIT 40');
    if (!rows.length) return out;
    const senders = require('./senders');
    const cfgs = new Map(); // sender id -> { cfg, remaining }
    for (const row of rows) {
      const key = row.sender_id || 0;
      if (!cfgs.has(key)) {
        const cfg = key ? await senders.cfgById(key) : await mailer.config();
        cfgs.set(key, { cfg, remaining: cfg ? await mailer.remainingToday(cfg).catch(() => 0) : 0 });
      }
      const slot = cfgs.get(key);
      const cfg = slot.cfg;
      if (!cfg) continue;
      const list = JSON.parse(row.recipients || '[]');
      const p = JSON.parse(row.payload || '{}');
      const attachments = (p.attachments || []).map((a) => ({ filename: a.filename, contentType: a.contentType, cid: a.cid || undefined, content: Buffer.from(a.data, 'base64') }));
      let sent = row.sent_count || 0;
      let error = null;
      const extra = cfg.provider === 'gmail' ? 1 : 0; // the copy to the sending Gmail itself also counts
      while (sent < list.length) {
        const room = slot.remaining === Infinity ? BATCH : Math.min(BATCH, slot.remaining - extra);
        if (room < 1) break;
        const batch = list.slice(sent, sent + room);
        try {
          const res = await mailer.send(cfg, { to: cfg.senderEmail ? [cfg.senderEmail] : [], bcc: batch, subject: row.subject, text: p.text, html: p.html, attachments, source: 'newsletter', senderId: cfg.senderId || null });
          sent += batch.length;
          await db.q('UPDATE email_queue SET sent_count=$1 WHERE id=$2', [sent, row.id]);
          if (slot.remaining !== Infinity) slot.remaining = res && res.remaining !== undefined ? Number(res.remaining) : slot.remaining - batch.length - extra;
        } catch (err) {
          error = mailer.explain(err);
          console.error('Email batch failed: ' + err.message);
          if (/allowance is used up/.test(error)) slot.remaining = 0;
          break;
        }
      }
      const done = sent >= list.length;
      await db.q('UPDATE email_queue SET sent_count=$1, last_error=$2, done_at=$3 WHERE id=$4', [sent, error, done ? new Date() : null, row.id]);
      out.push({ id: row.id, subject: row.subject, sent, total: list.length, done, error, waiting: list.length - sent });
      if (error) slot.remaining = 0;
    }
  } finally {
    running = false;
  }
  return out;
}

async function run() {
  if (acquiring) return [];
  acquiring = true;
  try {
    return (await db.withJobLock(1, runUnlocked)) ?? [];
  } finally {
    acquiring = false;
  }
}

function start() {
  setInterval(() => { run().catch((e) => console.error('Email queue: ' + e.message)); }, 30 * 60 * 1000);
}

module.exports = { add, run, sendNow, start };
