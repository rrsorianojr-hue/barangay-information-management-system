// Sending email. Two ways:
//   1. Brevo (recommended on Render): an email service reached over normal web traffic (HTTPS),
//      so it works even where the hosting blocks email ports. Free plan: about 300 emails a day.
//   2. SMTP (Gmail with an App password, or any mail server). Some hosts, including Render's
//      free plan, block the SMTP ports, so this can time out there.
const db = require('../db');
const u = require('./util');

const privateSetting = async (key) => ((await db.one('SELECT value FROM settings WHERE key=$1', [key])) || {}).value || '';

async function config(settings) {
  settings = settings || await u.getSettings();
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
  if (/unauthorized|401|api-key|Key not found/i.test(m)) return 'Brevo did not accept the API key. Copy it again from Brevo > SMTP & API > API Keys.';
  if (/sender.*(not|invalid)|not a valid sender|validated/i.test(m)) return 'Brevo has not verified the sender email yet. In Brevo, add and verify the sender address (Senders, Domains & Dedicated IPs).';
  return m || 'Unknown email error.';
}

// recipients: { to: [emails], bcc: [emails] }; attachments: [{ filename, content: Buffer, contentType, cid? }]
async function send(cfg, { to = [], bcc = [], subject, html, text, attachments = [] }) {
  to = [].concat(to).filter(Boolean);
  bcc = [].concat(bcc).filter(Boolean);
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

module.exports = { config, send, explain };
