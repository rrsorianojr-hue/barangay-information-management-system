// Resident portal accounts made by barangay staff: a suggested username and a one-time password that the
// resident must change at first sign-in. (Residents can still register by themselves.)
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('../db');
const u = require('./util');

const USERNAME = /^[a-z0-9._]{4,30}$/;

// Easy to read aloud and type: no 0/O, 1/l/I. Example: "kq7m-3xpv"
function tempPassword() {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  const pick = () => abc[crypto.randomInt(abc.length)];
  return `${Array.from({ length: 4 }, pick).join('')}-${Array.from({ length: 4 }, pick).join('')}`;
}

const slug = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/ñ/g, 'n').replace(/[^a-z0-9]+/g, '');

// "ana.alphaone", then "ana.alphaone2", ... (or from the Barangay ID number when the name is unusable)
async function suggestUsername(r) {
  let base = [slug(r.first_name).slice(0, 14), slug(r.last_name).slice(0, 14)].filter(Boolean).join('.');
  if (base.length < 4) base = slug(r.barangay_id_no) || `resident${r.id}`;
  base = base.slice(0, 26);
  for (let i = 1; i < 500; i++) {
    const name = i === 1 ? base : `${base}${i}`;
    if (!(await db.one('SELECT id FROM users WHERE username=$1', [name]))) return name;
  }
  return `resident${r.id}${crypto.randomInt(1000)}`;
}

const accountOf = (residentId) => db.one("SELECT id, username, active, must_change_password, created_at FROM users WHERE resident_id=$1 AND role='resident' ORDER BY id LIMIT 1", [residentId]);

// Creates the account. Returns { username, password }.
async function create(r, { username, password } = {}) {
  if (await accountOf(r.id)) throw new u.UserError(`${u.fullName(r)} already has a portal account.`);
  const name = String(username || '').trim().toLowerCase() || await suggestUsername(r);
  if (!USERNAME.test(name)) throw new u.UserError('The username must be 4–30 characters: small letters, numbers, dot or underscore.');
  if (await db.one('SELECT id FROM users WHERE username=$1', [name])) throw new u.UserError(`The username "${name}" is already taken.`);
  const pass = String(password || '').trim() || tempPassword();
  if (pass.length < 8) throw new u.UserError('The password must be at least 8 characters.');
  await db.ins('users', { username: name, password_hash: bcrypt.hashSync(pass, 10), full_name: u.fullName(r), role: 'resident', resident_id: r.id, must_change_password: true });
  return { username: name, password: pass };
}

// New one-time password for an existing account (also turns the account back on).
async function reset(r, { password } = {}) {
  const acc = await accountOf(r.id);
  if (!acc) throw new u.UserError(`${u.fullName(r)} has no portal account yet.`);
  const pass = String(password || '').trim() || tempPassword();
  if (pass.length < 8) throw new u.UserError('The password must be at least 8 characters.');
  await db.q('UPDATE users SET password_hash=$1, must_change_password=true, active=true WHERE id=$2', [bcrypt.hashSync(pass, 10), acc.id]);
  return { username: acc.username, password: pass };
}

// The text / email that gives the resident their sign-in details.
function message(settings, loginUrl, { username, password }) {
  const brgy = (settings && settings.barangay) || 'Mandaug';
  const where = loginUrl
    ? `Sign in at ${loginUrl} or on the ${brgy} BIMS app.`
    : `Sign in via the Barangay ${brgy} portal or on the ${brgy} BIMS app.`;
  return `Barangay ${brgy}: Good day! Here is your barangay portal account. Username: ${username} Password: ${password} ${where} You will be asked to set your own password on first sign-in. Thank you!`;
}

module.exports = { USERNAME, tempPassword, suggestUsername, accountOf, create, reset, message };