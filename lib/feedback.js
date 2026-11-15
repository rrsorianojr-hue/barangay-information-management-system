// Community concerns, complaints, suggestions and feedback with tracking numbers.
const db = require('../db');
const u = require('./util');
const { FEEDBACK_TYPES } = require('./content');
const { pad, year } = require('./docs');

async function create(req, b, { userId = null } = {}) {
  const type = FEEDBACK_TYPES.includes(b.type) ? b.type : 'Complaint';
  const message = u.clean(b.message);
  if (!message || message.length < 10) throw new u.UserError('Please describe your concern in at least 10 characters.');
  const anonymous = !!b.anonymous;
  const rating = u.toInt(b.rating);
  const row = await db.ins('feedback', {
    type,
    subject: u.clean(b.subject),
    message: message.slice(0, 5000),
    location: u.clean(b.location),
    rating: rating >= 1 && rating <= 5 ? rating : null,
    name: anonymous ? null : u.clean(b.name),
    contact: anonymous ? null : u.clean(b.contact),
    anonymous,
    user_id: userId,
  });
  const tracking_no = `FB-${year()}-${pad(row.id)}`;
  await db.upd('feedback', row.id, { tracking_no });
  await db.ins('feedback_logs', { feedback_id: row.id, action: 'received', note: null, username: anonymous ? 'anonymous' : (req.user ? req.user.username : 'public') });
  return tracking_no;
}

module.exports = { create };
