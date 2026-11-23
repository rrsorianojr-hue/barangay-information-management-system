// Lupon members and Barangay Tanods (all residents of the barangay), and the Pangkat chosen for a case.
const db = require('../db');
const u = require('./util');

const ROLES = { lupon: 'Lupon member', tanod: 'Barangay Tanod', lupon_secretary: 'Lupon Secretary' };

async function roster() {
  const rows = await db.q(`SELECT p.id, p.role, r.id AS resident_id, r.first_name, r.middle_name, r.last_name, r.suffix, r.phone, r.email, r.address, s.name AS sitio
    FROM kp_people p JOIN residents r ON r.id = p.resident_id LEFT JOIN sitios s ON s.id = r.sitio_id
    WHERE r.status <> 'archived' ORDER BY p.role, r.last_name, r.first_name`);
  return rows.map((x) => ({ ...x, name: u.fullName(x) }));
}
const byRole = (list, ...roles) => list.filter((x) => roles.includes(x.role));

// Case Pangkat: { chair, secretary, member } resident ids -> names
function pangkatOf(inc) {
  try { const p = JSON.parse(inc.pangkat || '{}'); return p && typeof p === 'object' ? p : {}; } catch (e) { return {}; }
}
async function pangkatNames(inc) {
  const p = pangkatOf(inc);
  const ids = [p.chair, p.secretary, p.member].map(Number).filter(Boolean);
  const rows = ids.length ? await db.q('SELECT id, first_name, middle_name, last_name, suffix FROM residents WHERE id = ANY($1::int[])', [ids]) : [];
  const name = (id) => { const r = rows.find((x) => x.id === Number(id)); return r ? u.fullName(r) : ''; };
  return { chair: name(p.chair), secretary: name(p.secretary), member: name(p.member), ids: { chair: Number(p.chair) || null, secretary: Number(p.secretary) || null, member: Number(p.member) || null } };
}

// Text to the Tanod (or whoever serves): a notice is ready to serve.
const ASSIGN = {
  fil: 'May {form} na ihahatid kay {served_to}{address} para sa Kaso Blg. {case_no}. Kunin ang kopya sa Barangay Hall at itala ang Officer\'s Return pagkatapos maihatid.',
  en: '{form} for {served_to}{address}, Case No. {case_no}, is ready to serve. Please get the copy at the Barangay Hall and record the officer\'s return after serving.',
  ceb: 'Adunay {form} nga ihatod ngadto kang {served_to}{address} alang sa Kaso No. {case_no}. Kuhaa ang kopya sa Barangay Hall ug irekord ang Officer\'s Return human maihatod.',
};

module.exports = { ROLES, roster, byRole, pangkatOf, pangkatNames, ASSIGN };
