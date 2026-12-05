// Community concerns, complaints, suggestions and feedback with tracking numbers.
const db = require('../db');
const u = require('./util');
const content = require('./content');
const { FEEDBACK_TYPES } = content;
const { pad, year } = require('./docs');
const ai = require('./ai');
const sms = require('./sms');

// Custom feedback types allow admins or residents (via "Other") to define new complaint categories
const CUSTOM_FEEDBACK_TYPES = [];

async function findConcernedOfficials({ assignedCommittee, category, isEmergency, isRegularBlotter }) {
  const officials = await content.list('official');
  const withPhone = officials.filter((o) => o && o.phone && sms.normalize(o.phone));
  if (!withPhone.length) return [];

  const matched = new Map();
  const addOfficial = (o) => { if (o && o.id) matched.set(o.id, o); };

  // 1. Match configured Committees & their Chairmen / Vice Chairmen
  try {
    const comms = await db.q('SELECT id, name, description FROM committees');
    const haystack = `${assignedCommittee || ""} ${category || ""}`.toLowerCase();
    const keywords = haystack.split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !["committee", "barangay", "other", "general", "desk", "front"].includes(w));
    for (const c of comms) {
      const cText = `${c.name || ""} ${c.description || ""}`.toLowerCase();
      if (keywords.some((kw) => cText.includes(kw))) {
        const mems = await db.q(
          "SELECT official_id FROM committee_members WHERE committee_id = $1 AND role IN ('Chairman', 'Vice Chairman', 'Co-Chairman') ORDER BY level, sort",
          [c.id]
        );
        for (const m of mems) {
          const off = withPhone.find((o) => Number(o.id) === Number(m.official_id));
          if (off) addOfficial(off);
        }
      }
    }
  } catch (e) {}

  // 2. Match Officials by position, group, or responsibilities
  const needle = `${assignedCommittee || ""} ${category || ""}`.toLowerCase();
  for (const o of withPhone) {
    const profile = `${o.position || ""} ${o.group || ""} ${o.responsibilities || ""}`.toLowerCase();
    if (/peace|order|tanod|blotter|dispute|lupon/.test(needle) && /peace|order|tanod|lupon|kagawad/.test(profile)) addOfficial(o);
    if (/health|sanitation|medical|waste|garbage/.test(needle) && /health|sanitation|bhw/.test(profile)) addOfficial(o);
    if (/infra|road|light|water|drainage|utilit/.test(needle) && /infra|public works|utilit/.test(profile)) addOfficial(o);
    if (/social|ayuda|senior|pwd|youth|sk/.test(needle) && /social|welfare|sk|kabataan|senior/.test(profile)) addOfficial(o);
    if (/document|clearance|certificate|secretary/.test(needle) && /secretary/.test(profile)) addOfficial(o);
  }

  // 3. Always include Punong Barangay (and Tanod Chief if peace/emergency) for Emergencies or Regular Blotters
  if (isEmergency || isRegularBlotter || matched.size === 0) {
    for (const o of withPhone) {
      const pos = `${o.position || ""} ${o.group || ""}`.toLowerCase();
      if (/punong barangay|captain|kapitan/.test(pos)) addOfficial(o);
      if ((isEmergency || /peace|order|tanod/.test(needle)) && /tanod|peace|order|kagawad/.test(pos)) addOfficial(o);
      if (matched.size === 0 && /secretary/.test(pos)) addOfficial(o);
    }
  }

  return Array.from(matched.values()).slice(0, 4);
}

async function processAutomatedTriageAndRouting(rowId, trackingNo) {
  try {
    const item = await db.one('SELECT * FROM feedback WHERE id = $1', [rowId]);
    if (!item || !(await ai.hasApiKey())) return;

    const settings = await u.getSettings();
    const triage = await ai.triageCommunityConcern({
      subject: item.subject,
      message: (item.location ? `[Location: ${item.location}] ` : '') + (item.message || ''),
      categoryHint: item.type,
      barangayName: settings.barangay,
    });

    const isEmergency = Boolean(triage.is_emergency) || triage.priority === 'Urgent';
    const isRegularBlotter = !isEmergency && Boolean(triage.is_regular_blotter);

    // Only send SMS alerts to Barangay Officials for Emergencies / Urgent Immediate Action (e.g. active fighting, curfew disturbance, fire, medical, disaster)
    let notifiedSummary = '';
    if (isEmergency) {
      const officials = await findConcernedOfficials({
        assignedCommittee: triage.assigned_committee,
        category: triage.category,
        isEmergency: true,
        isRegularBlotter: false,
      });

      if (officials.length) {
        const locPart = item.location ? ` Loc: ${item.location}.` : '';
        const contactPart = !item.anonymous && item.contact ? ` Sender: ${item.name || 'Resident'} (${item.contact}).` : '';
        const alertText = `[EMERGENCY / URGENT] ${trackingNo} (${triage.category}): ${triage.summary}${locPart}${contactPart} Immediate action needed.`;
        try {
          const smsRes = await sms.queue({
            text: alertText,
            recipients: officials.map((o) => o.phone),
            kind: 'concern_alert',
            ref: `feedback:${item.id}`,
            sendNow: true,
          });
          notifiedSummary = officials.map((o) => `${o.name} (${o.position || o.group})`).join(', ');
          await db.ins('feedback_logs', {
            feedback_id: item.id,
            action: 'official alerted via SMS',
            note: `Sent to: ${notifiedSummary}${smsRes && smsRes.error ? " (" + smsRes.error + ")" : ""}`,
            username: 'ai-system',
          });
        } catch (smsErr) {
          notifiedSummary = officials.map((o) => `${o.name} (SMS pending: ${smsErr.message})`).join(', ');
        }
      }
    }

    // Decide AI Auto-Reply:
    // - Emergency / Urgent: ALWAYS auto-reply immediately (portal + SMS if phone given) and mark in progress
    // - Regular Blotter: DO NOT auto-reply — leave for Barangay Admin/Secretary manual review
    // - Other general concerns/inquiries: Auto-reply with AI response
    const shouldAutoReply = !isRegularBlotter && Boolean(triage.suggested_reply);

    const updates = {
      ai_category: triage.category,
      ai_priority: triage.priority,
      ai_committee: triage.assigned_committee,
      ai_summary: triage.summary,
      ai_suggested_reply: triage.suggested_reply,
      ai_notified_officials: notifiedSummary || null,
      ai_auto_replied: shouldAutoReply,
      updated_at: new Date(),
    };

    if (shouldAutoReply) {
      updates.response = triage.suggested_reply;
      if (isEmergency) updates.status = 'in progress';
    }

    await db.upd('feedback', item.id, updates);

    if (shouldAutoReply) {
      await db.ins('feedback_logs', {
        feedback_id: item.id,
        action: isEmergency ? 'AI urgent auto-reply sent' : 'AI auto-reply sent',
        note: triage.suggested_reply,
        username: 'ai-assistant',
      });

      if (item.user_id) {
        await db.ins('notifications', {
          user_id: item.user_id,
          message: `Reply on ${trackingNo}: ${triage.suggested_reply}`,
        }).catch(() => {});
      }

      if (!item.anonymous && item.contact && sms.normalize(item.contact)) {
        await sms.queue({
          text: `Brgy. ${settings.barangay || ""} (${trackingNo}): ${triage.suggested_reply}`,
          recipients: [item.contact],
          kind: 'concern_autoreply',
          ref: `feedback:${item.id}`,
          sendNow: true,
        }).catch(() => {});
      }
    } else if (isRegularBlotter) {
      await db.ins('feedback_logs', {
        feedback_id: item.id,
        action: 'queued for admin blotter review',
        note: 'Regular blotter/dispute detected — held from AI auto-reply for Barangay Admin handling.',
        username: 'ai-system',
      });
    }
  } catch (err) {
    console.error('[AI Concern Triage Error]', err.message);
  }
}

async function create(req, b, { userId = null } = {}) {
  const customType = u.clean(b.custom_type, 80);
  const rawType = u.clean(b.type, 80);
  let type = 'Complaint';

  if (String(rawType).toLowerCase() === 'other' && customType) {
    type = customType;
  } else if (customType) {
    type = customType;
  } else if (FEEDBACK_TYPES.includes(rawType)) {
    type = rawType;
  } else if (b.is_admin && CUSTOM_FEEDBACK_TYPES.includes(rawType)) {
    type = rawType;
  }

  const message = u.clean(b.message);
  if (!message || message.length < 10) throw new u.UserError('Please describe your concern in at least 10 characters.');
  const anonymous = !!(b.anonymous || b.anonymous_minor || b.is_minor);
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
  // Use random tracking number to prevent guessing (not official documents)
  const tracking_no = `FB-${year()}-${u.randomId(8).toUpperCase()}`;
  await db.upd('feedback', row.id, { tracking_no });
  await db.ins('feedback_logs', {
    feedback_id: row.id,
    action: 'received',
    note: null,
    username: anonymous ? 'anonymous' : (req.user ? req.user.username : 'public'),
  });

  // Run AI triage, official SMS notification, and conditional auto-reply before redirect (capped at 6.5s so submission stays fast)
  await Promise.race([
    processAutomatedTriageAndRouting(row.id, tracking_no),
    new Promise((resolve) => setTimeout(resolve, 6500)),
  ]);

  return tracking_no;
}

module.exports = { create, processAutomatedTriageAndRouting, CUSTOM_FEEDBACK_TYPES };
