const db = require('../db');
const u = require('./util');
const sms = require('./sms');
const emailQueue = require('./email-queue');
const mailer = require('./mailer');

let tableReady = false;
let running = false;

async function ensureTable() {
  if (tableReady) return;
  await db.q(`
    CREATE TABLE IF NOT EXISTS birthday_greetings_log (
      id SERIAL PRIMARY KEY,
      resident_id INTEGER NOT NULL,
      greet_year INTEGER NOT NULL,
      channels TEXT NOT NULL,
      sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (resident_id, greet_year)
    )
  `);
  tableReady = true;
}

function manilaNow() {
  // Returns { year, month, day, hour } in Asia/Manila (UTC+8)
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hour12: false,
  }).formatToParts(new Date());
  const map = {};
  for (const p of parts) map[p.type] = p.value;
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: Number(map.hour),
  };
}

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function renderMessage(template, r, settings, age) {
  const barangay = settings.barangay || 'Mandaug';
  const municipality = settings.municipality || 'Calape';
  const captain = settings.captain_name || 'Punong Barangay & Council';
  const firstName = String(r.first_name || '').trim() || 'Resident';
  const fullName = u.fullName(r);
  return String(template || '')
    .replace(/\{first_name\}/gi, firstName)
    .replace(/\{full_name\}/gi, fullName)
    .replace(/\{age\}/gi, age ? String(age) : '')
    .replace(/\{barangay\}/gi, barangay)
    .replace(/\{municipality\}/gi, municipality)
    .replace(/\{captain\}/gi, captain);
}

const DEFAULT_TEMPLATE =
  'Happy Birthday, {first_name}! Warmest wishes from {captain} and the entire Barangay {barangay}, {municipality} family. Wishing you good health, peace, and blessings on your special day!';

async function todaysCelebrants() {
  await ensureTable();
  const { year, month, day } = manilaNow();
  const rows = await db.q(
    `SELECT r.id, r.first_name, r.middle_name, r.last_name, r.suffix,
            r.birthdate, r.phone, r.email, r.sitio_id, s.name AS sitio,
            b.channels AS greeted_channels, b.sent_at AS greeted_at
       FROM residents r
       LEFT JOIN sitios s ON s.id = r.sitio_id
       LEFT JOIN birthday_greetings_log b ON b.resident_id = r.id AND b.greet_year = $1
      WHERE r.status = 'active'
        AND r.birthdate IS NOT NULL
        AND r.birthdate <> ''
        AND EXTRACT(MONTH FROM r.birthdate::date) = $2
        AND EXTRACT(DAY FROM r.birthdate::date) = $3
      ORDER BY r.last_name, r.first_name`,
    [year, month, day]
  );
  return rows.map((r) => {
    const birthYear = Number(String(r.birthdate).slice(0, 4));
    const age = birthYear > 1900 && birthYear <= year ? year - birthYear : null;
    return { ...r, age };
  });
}

async function run({ force = false } = {}) {
  if (running) return { sent: 0, skipped: 0, note: 'Already running' };
  running = true;
  try {
    await ensureTable();
    const settings = await u.getSettings();
    const mode = settings.birthday_greeting_mode || 'both'; // 'both' | 'sms' | 'email' | 'off'
    if (mode === 'off' && !force) return { sent: 0, skipped: 0, note: 'Disabled' };

    const { year, hour } = manilaNow();
    // Wait until 7:00 AM Philippine Time unless manually triggered
    if (!force && hour < 7) return { sent: 0, skipped: 0, note: 'Waiting for 7:00 AM PHT' };

    const smsCfg = (mode === 'both' || mode === 'sms') ? await sms.config(settings) : null;
    const mailCfg = (mode === 'both' || mode === 'email') ? await mailer.config(settings) : null;
    if (!smsCfg && !mailCfg) {
      return { sent: 0, skipped: 0, note: 'Neither SMS nor Email is connected yet.' };
    }

    const template = String(settings.birthday_greeting_template || '').trim() || DEFAULT_TEMPLATE;
    const barangay = settings.barangay || 'Mandaug';
    const celebrants = await todaysCelebrants();

    let sent = 0;
    let skipped = 0;

    for (const r of celebrants) {
      if (r.greeted_channels) {
        skipped++;
        continue;
      }
      const phone = sms.normalize(r.phone || '');
      const email = String(r.email || '').trim().toLowerCase();
      const hasEmail = email.includes('@') && email.includes('.');

      const usedChannels = [];
      const message = renderMessage(template, r, settings, r.age);

      if (smsCfg && phone) {
        try {
          await sms.queue({
            text: message,
            recipients: [phone],
            kind: 'birthday',
            ref: 'birthday:' + r.id + ':' + year,
            residentId: r.id,
          });
          usedChannels.push('SMS');
        } catch (err) {
          console.error('Birthday SMS error for resident #' + r.id + ':', err.message);
        }
      }

      if (mailCfg && hasEmail) {
        try {
          const subject = `Happy Birthday, ${r.first_name}! Greetings from Barangay ${barangay}`;
          const html = `
            <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
              <div style="background:#0f2942;color:#ffffff;padding:20px 24px;border-bottom:4px solid #c9a227;">
                <div style="font-size:12px;letter-spacing:1px;text-transform:uppercase;color:#f1d77a;">Barangay ${escapeHtml(barangay)}</div>
                <h2 style="margin:4px 0 0;font-size:22px;">Happy Birthday, ${escapeHtml(r.first_name)}!</h2>
              </div>
              <div style="padding:24px;color:#1e293b;line-height:1.6;font-size:15px;">
                <p style="margin-top:0;">${escapeHtml(message).replace(/\n/g, '<br>')}</p>
                <p style="margin-bottom:0;color:#64748b;font-size:13px;">— Barangay ${escapeHtml(barangay)} Official Information System</p>
              </div>
            </div>`;
          await emailQueue.add({
            subject,
            html,
            text: message,
            recipients: [email],
          });
          usedChannels.push('Email');
        } catch (err) {
          console.error('Birthday Email error for resident #' + r.id + ':', err.message);
        }
      }

      if (usedChannels.length) {
        await db.q(
          `INSERT INTO birthday_greetings_log (resident_id, greet_year, channels)
           VALUES ($1, $2, $3)
           ON CONFLICT (resident_id, greet_year) DO NOTHING`,
          [r.id, year, usedChannels.join(' + ')]
        );
        sent++;
      } else {
        skipped++;
      }
    }

    if (sent > 0) {
      emailQueue.run().catch(() => {});
      sms.run().catch(() => {});
    }

    return { sent, skipped, total: celebrants.length };
  } finally {
    running = false;
  }
}

function start() {
  setTimeout(() => run().catch((e) => console.error('Birthday worker:', e.message)), 15000);
  setInterval(() => run().catch((e) => console.error('Birthday worker:', e.message)), 30 * 60 * 1000);
}

module.exports = { DEFAULT_TEMPLATE, ensureTable, todaysCelebrants, run, start };
