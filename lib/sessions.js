const crypto = require('node:crypto');
const db = require('../db');

const digest = (value) => crypto.createHash('sha256').update(value).digest('hex');

async function end(req) {
  if (req.session?.token) {
    await db.q('DELETE FROM web_sessions WHERE token_hash=$1', [digest(req.session.token)]);
  }
  req.session = null;
}

async function start(req, user) {
  await end(req);
  const token = crypto.randomBytes(32).toString('hex');
  await db.q('DELETE FROM web_sessions WHERE expires_at <= now()');
  await db.q(
    "INSERT INTO web_sessions (token_hash, user_id, password_fingerprint, expires_at) VALUES ($1,$2,$3,now() + interval '7 days')",
    [digest(token), user.id, digest(user.password_hash)]
  );
  req.session = { token };
}

async function current(req) {
  const token = req.session?.token;
  if (!token) return null;
  const row = await db.one(
    'SELECT u.id, u.username, u.full_name, u.role, u.role_label, u.resident_id, u.sitio_ids, u.permissions, u.must_change_password, u.password_hash, s.password_fingerprint FROM web_sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at > now() AND u.active',
    [digest(token)]
  );
  if (!row || digest(row.password_hash) !== row.password_fingerprint) {
    await end(req);
    return null;
  }
  const { password_hash, password_fingerprint, ...user } = row;
  return user;
}

module.exports = { start, end, current };
