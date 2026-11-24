// Text messages (SMS) sent by the barangay's own Android phone and SIM (any network, with an
// unli-text promo), using the free "SMS Gateway for Android" app (sms-gate.app) in Cloud mode:
// the website hands each text to the cloud server over HTTPS, and the phone sends it with its SIM.
// No daily limit: everything is handed to the phone right away (the phone sends with its own delay).
const db = require('../db');
const u = require('./util');

const DEFAULT_URL = 'https://api.sms-gate.app';
const BATCH = 10; // numbers per request (the phone sends each one separately, with its own delay)
let running = false;

const privateSetting = async (key) => ((await db.one('SELECT value FROM settings WHERE key=$1', [key])) || {}).value || '';

// Philippine mobile numbers to +639XXXXXXXXX; anything else is skipped.
function normalize(raw) {
  let d = String(raw || '').replace(/[^\d+]/g, '');
  if (d.startsWith('+')) d = d.slice(1);
  if (/^09\d{9}$/.test(d)) return '+63' + d.slice(1);
  if (/^9\d{9}$/.test(d)) return '+63' + d;
  if (/^639\d{9}$/.test(d)) return '+' + d;
  return null;
}
// A text field may hold several numbers ("0917..., 0918... / 0920...").
function numbersIn(text) {
  return [...new Set(String(text || '').split(/[,;/\n]|\s{2,}|\bor\b/i).map(normalize).filter(Boolean))];
}

async function config(settings) {
  settings = settings || await u.getSettings();
  const user = String(await privateSetting('_sms_user')).trim();
  const pass = String(await privateSetting('_sms_pass')).trim();
  if (!user || !pass) return null;
  return {
    url: String(settings.sms_url || DEFAULT_URL).replace(/\/+$/, ''),
    user, pass,
    prefix: settings.sms_prefix !== undefined && settings.sms_prefix !== null ? String(settings.sms_prefix) : `Brgy ${settings.barangay || ''}:`.trim(),
    deviceId: settings.sms_device_id || '',
    // Which SIM sends the texts on a dual-SIM phone: 1 or 2 (blank = the phone's default SIM for SMS).
    simNumber: ['1', '2'].includes(String(settings.sms_sim || '')) ? Number(settings.sms_sim) : null,
  };
}

function explain(err) {
  const m = String((err && err.message) || err || '');
  if (/401|403|unauthor/i.test(m)) return 'The SMS app did not accept the username/password. Copy them again from the app (Settings > Cloud server).';
  if (/fetch failed|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|abort/i.test(m)) return 'The SMS service could not be reached. Try again in a minute.';
  if (/QueueLimitExceeded|503/i.test(m)) return 'The SMS service is busy. The texts will be tried again later.';
  if (/phone|invalid/i.test(m)) return 'One of the phone numbers was not accepted: ' + m.slice(0, 120);
  return m || 'Unknown SMS error.';
}

async function api(cfg, method, path, body) {
  const r = await fetch(cfg.url + path, {
    method,
    headers: { Authorization: 'Basic ' + Buffer.from(`${cfg.user}:${cfg.pass}`).toString('base64'), 'Content-Type': 'application/json', Accept: 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30000),
  });
  const text = await r.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch (e) { data = { message: text.slice(0, 120) }; }
  if (!r.ok) throw new Error(`${r.status} ${data.message || data.error || 'SMS service error'}`);
  return data;
}

// The phone(s) connected to this account, with when each was last seen.
async function devices(cfg) {
  const list = await api(cfg, 'GET', '/3rdparty/v1/devices');
  return (Array.isArray(list) ? list : []).map((d) => ({ id: d.id, name: d.name || d.model || 'Phone', lastSeen: d.lastSeen || d.updatedAt || null }));
}

const today = () => u.today();
async function usedToday() {
  return ((await db.one('SELECT count FROM sms_usage WHERE day=$1', [today()])) || {}).count || 0;
}
async function addUsage(n) {
  await db.q('INSERT INTO sms_usage (day, count) VALUES ($1,$2) ON CONFLICT (day) DO UPDATE SET count = sms_usage.count + $2', [today(), n]);
}

// Puts a text in the waiting list for these people, then sends what today's limit allows.
// recipients: [{ number, name? }] or plain numbers. Returns the run summary for this item.
async function queue({ text, recipients, kind = 'manual', ref = null, userId = null, sendNow = true, residentId = null }) {
  const settings = await u.getSettings();
  const cfg = await config(settings);
  const seen = new Set();
  const list = [];
  for (const r of recipients || []) {
    const n = normalize(typeof r === 'string' ? r : r.number);
    if (n && !seen.has(n)) { seen.add(n); list.push(n); }
  }
  const body = String(text || '').trim();
  if (!body) throw new u.UserError('Write the text message first.');
  if (!list.length) throw new u.UserError('No valid mobile numbers (e.g. 0917 123 4567) were found.');
  const prefix = cfg ? cfg.prefix : '';
  const full = prefix && !body.startsWith(prefix) ? `${prefix} ${body}` : body;
  // The person it is for (one recipient), so a shared family number is not shown under someone else.
  const forId = residentId || (list.length === 1 && /^resident:\d+$/.test(String(ref || '')) ? Number(String(ref).slice(9)) : null);
  const item = await db.ins('sms_queue', { kind, ref: ref ? String(ref) : null, text: full, recipients: JSON.stringify(list), total: list.length, sent_count: 0, created_by: userId, resident_id: list.length === 1 ? forId : null });
  if (!sendNow || !cfg) return { id: item.id, sent: 0, total: list.length, waiting: list.length, error: cfg ? null : 'Text messages are not connected yet (Administration > Text messages).' };
  const results = await run();
  const out = results.find((x) => x.id === item.id);
  if (out) return out;
  // Not reached this time: an earlier text failed (the same problem applies).
  const firstError = (results.find((x) => x.error) || {}).error || null;
  return { id: item.id, sent: 0, total: list.length, waiting: list.length, error: firstError };
}

// Sends waiting texts (e.g. after the service was unreachable). Called after each new text and every 15 minutes.
async function run() {
  if (running) return [];
  running = true;
  const out = [];
  try {
    const cfg = await config();
    if (!cfg) return out;
    let room = Infinity; // no daily limit
    const rows = await db.q('SELECT * FROM sms_queue WHERE done_at IS NULL ORDER BY id LIMIT 30');
    for (const row of rows) {
      const list = JSON.parse(row.recipients || '[]');
      let sent = row.sent_count || 0;
      let error = null;
      const badNumbers = [];
      while (sent < list.length && room > 0) {
        const batch = list.slice(sent, sent + BATCH);
        try {
          const send = (numbers) => api(cfg, 'POST', '/3rdparty/v1/messages?skipPhoneValidation=true', {
            textMessage: { text: row.text },
            phoneNumbers: numbers,
            ttl: 86400, // the phone has a day to send it (e.g. if it is offline for a while)
            withDeliveryReport: true,
            // One or two numbers (a test, a request notice, a KP notice): send right away, skipping the
            // app's delay, limits and working hours. Bigger sends keep the app's delay so the SIM isn't flagged.
            ...(list.length <= 2 ? { priority: 100 } : {}),
            ...(cfg.simNumber ? { simNumber: cfg.simNumber } : {}),
            ...(cfg.deviceId ? { deviceId: cfg.deviceId } : {}),
          });
          const keepId = async (res) => {
            if (res && res.id) await db.q("UPDATE sms_queue SET gateway_ids = coalesce(gateway_ids, '') || $1 WHERE id=$2", [String(res.id).replace(/,/g, '') + ',', row.id]);
          };
          const record = (numbers) => require('./inbox').recordOutgoing('sms', numbers, { body: row.text, source: row.kind, userId: row.created_by, residentId: row.resident_id || null }).catch(() => {});
          try {
            await keepId(await send(batch));
            await record(batch);
          } catch (batchErr) {
            // A bad request for the whole group (e.g. one wrong number): try each number on its own,
            // so one bad number doesn't stop the others. Login or connection problems stop as before.
            if (!/^4(00|22)\b/.test(String(batchErr.message)) || batch.length === 1) throw batchErr;
            for (const n of batch) {
              try { await keepId(await send([n])); await record([n]); } catch (oneErr) { badNumbers.push(n); }
            }
          }
          sent += batch.length;
          await addUsage(batch.length);
        } catch (err) {
          error = explain(err);
          console.error('SMS batch failed: ' + err.message);
          break;
        }
      }
      const done = sent >= list.length;
      if (!error && badNumbers.length) error = `${badNumbers.length} number(s) were not accepted: ${badNumbers.slice(0, 5).join(', ')}${badNumbers.length > 5 ? '...' : ''}`;
      await db.q('UPDATE sms_queue SET sent_count=$1, last_error=$2, done_at=$3 WHERE id=$4', [sent - badNumbers.length, error, done ? new Date() : null, row.id]);
      out.push({ id: row.id, sent: sent - badNumbers.length, total: list.length, waiting: list.length - sent, done, error, badNumbers });
      if (error && !badNumbers.length) break;
    }
  } finally {
    running = false;
  }
  return out;
}

function start() {
  setInterval(() => { run().catch((e) => console.error('SMS queue: ' + e.message)); }, 15 * 60 * 1000);
}

// Plain-language result for a flash message.
function summary(r) {
  if (!r) return '';
  const parts = [`Text handed to the phone for ${r.sent} of ${r.total} number(s).`];
  if (r.badNumbers && r.badNumbers.length) parts.push(r.error);
  else if (r.error) parts.push(`${r.waiting} not sent yet: ${r.error}`);
  else if (r.waiting) parts.push(`${r.waiting} more will be tried again automatically.`);
  return parts.join(' ');
}

// Request / permit updates: also text the resident when that is turned on.
async function notifyResident(residentId, message) {
  const settings = await u.getSettings();
  if (settings.sms_notify_requests !== '1' || !residentId) return;
  const r = await db.one('SELECT first_name, last_name, phone FROM residents WHERE id=$1', [residentId]);
  if (!r || !normalize(r.phone)) return;
  try {
    const greet = require('./greet');
    await queue({ text: greet.sms(message, greet.shortName(r), 'en'), recipients: [r.phone], kind: 'notice', ref: 'resident:' + residentId, residentId });
  } catch (e) { console.error('SMS notice: ' + e.message); }
}

// What the phone did with a text: Pending (waiting for the phone), Processed (phone has it),
// Sent, Delivered, or Failed (with the reason), per number.
const STATE_WORDS = {
  Pending: 'Waiting for the phone to pick it up (is the app online?)',
  Processed: 'The phone has it and is sending',
  Sent: 'Sent by the phone',
  Delivered: 'Delivered',
  Failed: 'Failed',
};
async function statusOf(queueId) {
  const cfg = await config();
  if (!cfg) throw new u.UserError('Text messages are not connected.');
  const row = await db.one('SELECT gateway_ids FROM sms_queue WHERE id=$1', [queueId]);
  const ids = String((row && row.gateway_ids) || '').split(',').filter(Boolean).slice(0, 20);
  if (!ids.length) return { states: [], note: 'This text was sent before status tracking was added, or was not handed to the phone.' };
  const states = [];
  for (const id of ids) {
    try {
      const m = await api(cfg, 'GET', '/3rdparty/v1/messages/' + encodeURIComponent(id));
      for (const r of (Array.isArray(m.recipients) && m.recipients.length ? m.recipients : [{ phoneNumber: '', state: m.state }])) {
        states.push({ number: r.phoneNumber || '', state: r.state || m.state || 'Unknown', text: STATE_WORDS[r.state || m.state] || (r.state || m.state), error: r.error || null });
      }
    } catch (err) {
      states.push({ number: '', state: 'Unknown', text: explain(err), error: null });
    }
  }
  return { states };
}

module.exports = {
  statusOf, normalize, numbersIn, config, devices, queue, run, start, summary, explain, usedToday, notifyResident };
