// Sending email. Three ways:
//   0. Gmail relay (free, recommended): a small Google Apps Script in the barangay's own Gmail
//      account receives the email over HTTPS and Gmail sends it, so it lands in the inbox.
//      Limit: set by Google (MailApp quota): about 100 recipients a day on a free Gmail account, 1,500 on Google Workspace.
//      The website always uses the number Google reports, so a higher allowance is used automatically.
//   1. Brevo (recommended on Render): an email service reached over normal web traffic (HTTPS),
//      so it works even where the hosting blocks email ports. Free plan: about 300 emails a day.
//   2. SMTP (Gmail with an App password, or any mail server). Some hosts, including Render's
//      free plan, block the SMTP ports, so this can time out there.
const db = require('../db');
const u = require('./util');

const privateSetting = async (key) => ((await db.one('SELECT value FROM settings WHERE key=$1', [key])) || {}).value || '';

async function config(settings) {
  settings = settings || await u.getSettings();
  const relayUrl = String(await privateSetting('_gmail_relay_url')).trim();
  const relaySecret = String(await privateSetting('_gmail_relay_secret')).trim();
  if (relayUrl && relaySecret) {
    return {
      provider: 'gmail',
      url: relayUrl,
      secret: relaySecret,
      senderEmail: settings.gmail_relay_email || '',
      senderName: settings.mail_sender_name || `Barangay ${settings.barangay || 'Office'}`,
    };
  }
  const brevoKey = String(process.env.BREVO_API_KEY || '').trim() || String(await privateSetting('_brevo_api_key')).trim();
  const senderEmail = settings.mail_sender_email || settings.smtp_user || '';
  const senderName = settings.mail_sender_name || `Barangay ${settings.barangay || 'Office'}`;
  if (brevoKey && senderEmail) return { provider: 'brevo', key: brevoKey, senderEmail, senderName };
  const pass = await privateSetting('_smtp_pass');
  const host = settings.smtp_host || '';
  const user = settings.smtp_user || '';
  if (!host || !user || !pass) return null;
  const port = Number(settings.smtp_port) || 587;
  return {
    provider: 'smtp',
    transport: { host, port, secure: port === 465, auth: { user, pass }, connectionTimeout: 15000, greetingTimeout: 15000 },
    from: settings.smtp_from || `"${senderName}" <${user}>`,
    senderEmail: user,
    senderName,
  };
}

// Plain-language reason for a failed send.
function explain(err) {
  const m = String((err && err.message) || err || '');
  if (/ETIMEDOUT|ECONNREFUSED|ECONNRESET|Greeting never received|Connection timeout|ESOCKET/i.test(m)) {
    return 'The email server could not be reached. The hosting (Render free plan) blocks normal email ports. Use Brevo instead (Newsletter > Connected email > Brevo).';
  }
  if (/535|Invalid login|Username and Password not accepted|EAUTH|BadCredentials/i.test(m)) {
    return 'Gmail refused the login. Use a Google "App password" (not the normal Gmail password), and make sure 2-Step Verification is on.';
  }
  if (/Wrong secret code/i.test(m)) return 'The Gmail relay script has a different secret code. Copy the script again from the Newsletter page and deploy a new version.';
  if (/Service invoked too many times|quota|Limit Exceeded/i.test(m)) return "Today's Gmail allowance is used up. The rest will be sent automatically tomorrow.";
  if (/not valid JSON|Unexpected token|<html|<!DOCTYPE/i.test(m)) return 'The Gmail relay link did not answer correctly. Check that the web app was deployed with "Who has access: Anyone", then paste its link again.';
  if (/unauthorized|401|api-key|Key not found/i.test(m)) return 'Brevo did not accept the API key. Copy it again from Brevo > SMTP & API > API Keys.';
  if (/sender.*(not|invalid)|not a valid sender|validated/i.test(m)) return 'Brevo has not verified the sender email yet. In Brevo, add and verify the sender address (Senders, Domains & Dedicated IPs).';
  return m || 'Unknown email error.';
}

// recipients: { to: [emails], bcc: [emails] }; attachments: [{ filename, content: Buffer, contentType, cid? }]
// Talks to the Gmail relay script. Returns its JSON answer ({ ok, remaining, email }).
async function relay(cfg, body) {
  const r = await fetch(cfg.url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ secret: cfg.secret, ...body }),
    redirect: 'follow',
    signal: AbortSignal.timeout(60000),
  });
  const textBody = await r.text();
  let data;
  try { data = JSON.parse(textBody); } catch (e) { throw new Error('not valid JSON: ' + textBody.slice(0, 80)); }
  if (!data.ok) throw new Error(data.error || 'Gmail relay error');
  return data;
}

// How many more recipients can be emailed today (Gmail relay only; others: Infinity).
async function remainingToday(cfg) {
  if (!cfg || cfg.provider !== 'gmail') return Infinity;
  const d = await relay(cfg, { action: 'quota' });
  return Number(d.remaining) || 0;
}

async function send(cfg, opts) {
  const result = await sendRaw(cfg, opts);
  // Record in the Inbox: everyone it went to, except the barangay's own address (the BCC "to" copy).
  if (!opts.noRecord) {
    const own = String(cfg.senderEmail || '').toLowerCase();
    const people = [...[].concat(opts.to || []), ...[].concat(opts.bcc || [])].map((e) => String(e || '').trim().toLowerCase()).filter((e) => e && e !== own);
    if (people.length) {
      await require('./inbox').recordOutgoing('email', people, { subject: opts.subject, body: opts.text || String(opts.html || '').replace(/<[^>]+>/g, ' '), source: opts.source || null, userId: opts.userId || null, senderId: opts.senderId || cfg.senderId || null, residentId: opts.residentId || null }).catch(() => {});
    }
  }
  return result;
}

async function sendRaw(cfg, { to = [], bcc = [], subject, html, text, attachments = [] }) {
  to = [].concat(to).filter(Boolean);
  bcc = [].concat(bcc).filter(Boolean);
  if (cfg.provider === 'gmail') {
    const b64 = (a) => Buffer.from(a.content).toString('base64');
    let body = html || `<p>${u.esc(text || '')}</p>`;
    const inline = attachments.filter((a) => a.cid).map((a, i) => {
      const key = 'img' + i;
      body = body.split('cid:' + a.cid).join('cid:' + key);
      return { cid: key, name: a.filename, type: a.contentType || 'application/octet-stream', data: b64(a) };
    });
    return relay(cfg, {
      action: 'send',
      to: to.join(','),
      bcc: bcc.join(','),
      subject,
      html: body,
      text: text || '',
      name: cfg.senderName,
      inline,
      attachments: attachments.filter((a) => !a.cid).map((a) => ({ name: a.filename, type: a.contentType || 'application/octet-stream', data: b64(a) })),
    });
  }
  if (cfg.provider === 'brevo') {
    const body = {
      sender: { email: cfg.senderEmail, name: cfg.senderName },
      to: (to.length ? to : [cfg.senderEmail]).map((email) => ({ email })),
      subject,
      htmlContent: html || `<p>${u.esc(text || '')}</p>`,
      textContent: text || undefined,
    };
    if (bcc.length) body.bcc = bcc.map((email) => ({ email }));
    const files = attachments.filter((a) => !a.cid);
    if (files.length) body.attachment = files.map((a) => ({ name: a.filename, content: Buffer.from(a.content).toString('base64') }));
    const r = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': cfg.key, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
    if (!r.ok) {
      const data = await r.json().catch(() => ({}));
      throw new Error(`${r.status} ${data.message || data.code || 'Brevo error'}`);
    }
    return;
  }
  const nodemailer = require('nodemailer');
  const t = nodemailer.createTransport(cfg.transport);
  try {
    await t.sendMail({ from: cfg.from, to: to.length ? to : cfg.from, bcc, subject, text, html, attachments });
  } finally {
    t.close();
  }
}

// The Apps Script the barangay pastes into script.google.com (Gmail relay).
function relayScript(secret) {
  return `// Barangay email relay (version 2: sends emails, and reads replies for the website's Inbox).
// Paste this into a project at script.google.com (signed in as the barangay Gmail), then
// Deploy > New deployment > Web app, Execute as: Me, Who has access: Anyone.
// Updating from version 1: paste, Save, run "authorize" once, then Deploy > Manage deployments >
// Edit (pencil) > Version: New version > Deploy (the Web app link stays the same).
const SECRET = '${secret}';
const VERSION = 2;

function doPost(e) {
  const out = (o) => ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
  try {
    const d = JSON.parse(e.postData.contents);
    if (d.secret !== SECRET) return out({ ok: false, error: 'Wrong secret code' });
    const me = Session.getEffectiveUser().getEmail();
    if (d.action === 'quota') return out({ ok: true, remaining: MailApp.getRemainingDailyQuota(), email: me, version: VERSION });

    if (d.action === 'inbox') {
      // Replies people sent to the barangay (conversations the barangay started, or "Re:" emails).
      // Only mail newer than the last check (cheap, so the website can check every 30 seconds).
      const since = Number(d.since) || 0;
      const query = since ? 'in:inbox -from:me after:' + Math.floor(since / 1000) : 'in:inbox -from:me newer_than:' + (Number(d.days) || 7) + 'd';
      const threads = GmailApp.search(query, 0, 30);
      const list = [];
      threads.forEach((t) => {
        const msgs = t.getMessages();
        const ours = msgs.some((m) => (m.getFrom() || '').indexOf(me) >= 0) || /^re:/i.test(t.getFirstMessageSubject() || '');
        if (!ours) return;
        msgs.forEach((m) => {
          if ((m.getFrom() || '').indexOf(me) >= 0) return;
          if (m.getDate().getTime() <= since) return;
          list.push({ id: m.getId(), threadId: t.getId(), from: m.getFrom(), subject: m.getSubject(), date: m.getDate().toISOString(), body: m.getPlainBody().slice(0, 8000) });
        });
      });
      return out({ ok: true, messages: list, version: VERSION });
    }

    if (d.action === 'reply') {
      const t = GmailApp.getThreadById(d.threadId);
      if (!t) return out({ ok: false, error: 'Conversation not found' });
      t.reply(d.text || '', { htmlBody: d.html || undefined, name: d.name || 'Barangay' });
      return out({ ok: true, version: VERSION });
    }

    if (d.action && d.action !== 'send') return out({ ok: false, error: 'Unknown action' });
    const blob = (a) => Utilities.newBlob(Utilities.base64Decode(a.data), a.type, a.name);
    const inlineImages = {};
    (d.inline || []).forEach((a) => { inlineImages[a.cid] = blob(a); });
    MailApp.sendEmail({
      to: d.to || me,
      bcc: d.bcc || '',
      subject: d.subject || '(no subject)',
      htmlBody: d.html || '',
      body: d.text || '',
      name: d.name || 'Barangay',
      attachments: (d.attachments || []).map(blob),
      inlineImages: inlineImages,
    });
    return out({ ok: true, remaining: MailApp.getRemainingDailyQuota(), email: me, version: VERSION });
  } catch (err) {
    return out({ ok: false, error: String((err && err.message) || err) });
  }
}

// Run this once from the editor (select "authorize", click Run) to give Gmail permission.
function authorize() {
  Logger.log('Emails left today: ' + MailApp.getRemainingDailyQuota() + ' - unread in inbox: ' + GmailApp.getInboxUnreadCount() + ' - ' + Session.getEffectiveUser().getEmail());
}
`;
}

module.exports = { config, send, explain, relay, remainingToday, relayScript };
