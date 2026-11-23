// Newsletter emails go into a small waiting list and are sent in BCC batches.
// With the Gmail relay (about 100 recipients a day) whatever does not fit today's
// allowance stays in the list and is sent automatically on the next run (every 30 minutes).
const db = require('../db');
const mailer = require('./mailer');

const BATCH = 40;
let running = false;

// payload: { html, text, attachments: [{ filename, contentType, cid?, content: Buffer }] }
async function add({ subject, html, text, attachments = [], recipients }) {
  const payload = JSON.stringify({
    html, text,
    attachments: attachments.map((a) => ({ filename: a.filename, contentType: a.contentType, cid: a.cid || null, data: Buffer.from(a.content).toString('base64') })),
  });
  return db.ins('email_queue', { subject, payload, recipients: JSON.stringify(recipients), total: recipients.length, sent_count: 0 });
}

// Sends what today's allowance permits. Returns a summary per processed item.
async function run() {
  if (running) return [];
  running = true;
  const out = [];
  try {
    const cfg = await mailer.config();
    if (!cfg) return out;
    const rows = await db.q('SELECT * FROM email_queue WHERE done_at IS NULL ORDER BY id LIMIT 20');
    if (!rows.length) return out;
    let remaining = await mailer.remainingToday(cfg).catch(() => 0);
    for (const row of rows) {
      const list = JSON.parse(row.recipients || '[]');
      const p = JSON.parse(row.payload || '{}');
      const attachments = (p.attachments || []).map((a) => ({ filename: a.filename, contentType: a.contentType, cid: a.cid || undefined, content: Buffer.from(a.data, 'base64') }));
      let sent = row.sent_count || 0;
      let error = null;
      const extra = cfg.provider === 'gmail' ? 1 : 0; // the copy to the barangay's own Gmail also counts
      while (sent < list.length) {
        const room = remaining === Infinity ? BATCH : Math.min(BATCH, remaining - extra);
        if (room < 1) break;
        const batch = list.slice(sent, sent + room);
        try {
          const res = await mailer.send(cfg, { to: cfg.senderEmail ? [cfg.senderEmail] : [], bcc: batch, subject: row.subject, text: p.text, html: p.html, attachments, source: 'newsletter' });
          sent += batch.length;
          if (remaining !== Infinity) remaining = res && res.remaining !== undefined ? Number(res.remaining) : remaining - batch.length - extra;
        } catch (err) {
          error = mailer.explain(err);
          console.error('Newsletter batch failed: ' + err.message);
          if (/allowance is used up/.test(error)) remaining = 0;
          break;
        }
      }
      const done = sent >= list.length;
      await db.q('UPDATE email_queue SET sent_count=$1, last_error=$2, done_at=$3 WHERE id=$4', [sent, error, done ? new Date() : null, row.id]);
      out.push({ id: row.id, subject: row.subject, sent, total: list.length, done, error, waiting: list.length - sent });
      if (error || remaining < 2) break;
    }
  } finally {
    running = false;
  }
  return out;
}

function start() {
  setInterval(() => { run().catch((e) => console.error('Email queue: ' + e.message)); }, 30 * 60 * 1000);
}

module.exports = { add, run, start };
