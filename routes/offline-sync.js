// Offline-First Field App: Bootstrap resource download (with templates & letterhead) & batch sync API
const express = require('express');
const path = require('path');
const fs = require('fs');
const router = express.Router();
const db = require('../db');
const u = require('../lib/util');
const fields = require('../lib/resident-fields');
const letterhead = require('../lib/letterhead');
const docs = require('../lib/docs');
const households = require('../lib/households');

function getAllowedSitioIds(user) {
  if (!user || user.role === 'resident') return [];
  if (user.role === 'admin' || user.sitio_ids == null) return null;
  const raw = String(user.sitio_ids).trim();
  if (!raw) return null;
  const ids = raw.split(',').map(Number).filter(Boolean);
  return ids.length ? ids : null;
}

// Convert local /files/:id or /public image URLs into Base64 data URIs so logos render 100% offline
async function inlineLogoSrc(src) {
  if (!src) return '';
  if (String(src).startsWith('data:image/')) return src;
  try {
    const fileMatch = String(src).match(/^\/files\/(\d+)/);
    if (fileMatch) {
      const fileRow = await db.one('SELECT path, mime FROM files WHERE id=$1', [Number(fileMatch[1])]);
      if (fileRow && fileRow.path) {
        const absPath = path.isAbsolute(fileRow.path) ? fileRow.path : path.join(process.cwd(), fileRow.path);
        if (fs.existsSync(absPath)) {
          const mime = fileRow.mime || 'image/png';
          return `data:${mime};base64,${fs.readFileSync(absPath).toString('base64')}`;
        }
      }
    }
    const publicPath = path.join(process.cwd(), 'public', String(src).replace(/^\/+/, ''));
    if (fs.existsSync(publicPath) && fs.statSync(publicPath).isFile()) {
      const ext = path.extname(publicPath).toLowerCase();
      const mime = ext === '.png' ? 'image/png' : ext === '.svg' ? 'image/svg+xml' : 'image/jpeg';
      return `data:${mime};base64,${fs.readFileSync(publicPath).toString('base64')}`;
    }
  } catch (e) { /* fall back to original src */ }
  return src;
}

async function resolveOfflineLetterhead(s) {
  const raw = await letterhead.getGlobal();
  const lh = letterhead.resolveConfig(raw, s, 'auto');
  const mapLogos = async (list) =>
    Promise.all((list || []).map(async (item) => ({ ...item, src: await inlineLogoSrc(item.src) })));
  lh.leftLogos = await mapLogos(lh.leftLogos);
  lh.rightLogos = await mapLogos(lh.rightLogos);
  lh.centerLogos = await mapLogos(lh.centerLogos);
  return lh;
}

async function ensureSyncTable() {
  await db.q(`
    CREATE TABLE IF NOT EXISTS offline_sync_receipts (
      client_uuid TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL,
      server_id INT,
      username TEXT,
      synced_at TIMESTAMPTZ DEFAULT now()
    )
  `);
}

router.get('/offline-app', async (req, res) => {
  const settings = await u.getSettings();
  if(req.query.shell==='field') res.set('X-BIMS-Field','1');
  res.render('offline-app', { fieldShell:req.query.shell==='field',
    title: 'Offline Field App',
    settings,
  });
});

// 1. ONLINE BOOTSTRAP: Download Sitios, Households, Residents, Templates & Letterhead for offline use
router.get('/api/offline/bootstrap', async (req, res) => {
  try {
    const allowedSitios = getAllowedSitioIds(req.user);

    const sitios = allowedSitios === null
      ? await db.q('SELECT id, name, notes FROM sitios ORDER BY name')
      : (allowedSitios.length
          ? await db.q(`SELECT id, name, notes FROM sitios WHERE id IN (${allowedSitios.map(Number).join(',')}) ORDER BY name`)
          : []);

    const households = allowedSitios === null
      ? await db.q('SELECT id, household_no, address, purok, sitio_id, head_resident_id FROM households ORDER BY household_no LIMIT 5000')
      : (allowedSitios.length
          ? await db.q(`SELECT id, household_no, address, purok, sitio_id, head_resident_id FROM households WHERE sitio_id IN (${allowedSitios.map(Number).join(',')}) ORDER BY household_no LIMIT 5000`)
          : []);

    const residents = !u.canViewModule(req.user, 'residents') ? [] : allowedSitios === null
      ? await db.q(`
          SELECT id, first_name, middle_name, last_name, suffix, birthdate, place_of_birth, sex, civil_status,
                 citizenship, occupation, blood_type, phone, email, address, purok, sitio_id, household_id,
                  relation_to_head, voter, is_pwd, is_4ps, is_solo_parent, status, remarks, extra, barangay_id_no, updated_at, updated_at::text AS offline_version,
                 EXISTS (SELECT 1 FROM households hh WHERE hh.head_resident_id = residents.id) AS is_head,
                 EXISTS (SELECT 1 FROM families ff WHERE ff.head_resident_id = residents.id) AS is_family_head
          FROM residents WHERE status='active' ORDER BY last_name, first_name LIMIT 10000
        `)
      : (allowedSitios.length
          ? await db.q(`
              SELECT id, first_name, middle_name, last_name, suffix, birthdate, place_of_birth, sex, civil_status,
                     citizenship, occupation, blood_type, phone, email, address, purok, sitio_id, household_id,
                     relation_to_head, voter, is_pwd, is_4ps, is_solo_parent, status, remarks, extra, barangay_id_no, updated_at, updated_at::text AS offline_version,
                     EXISTS (SELECT 1 FROM households hh WHERE hh.head_resident_id = residents.id) AS is_head,
                 EXISTS (SELECT 1 FROM families ff WHERE ff.head_resident_id = residents.id) AS is_family_head
              FROM residents WHERE status='active' AND sitio_id IN (${allowedSitios.map(Number).join(',')}) ORDER BY last_name, first_name LIMIT 10000
            `)
          : []);

    // Fetch saved document templates if table exists, otherwise fallback to built-in templates
    let templates = [];
    try {
      templates = await db.q('SELECT id, name, body, fee, category, layout FROM templates WHERE coalesce(active,true) ORDER BY name');
    } catch (e) {
      try {
        templates = await db.q('SELECT id, name, body, fee FROM templates ORDER BY name');
      } catch (e2) {
        templates = [];
      }
    }

    // Open events for the attendance scanner (recent and upcoming).
    let events = [];
    if (u.canViewModule(req.user, 'events')) {
      events = await db.q("SELECT id, title, event_date, start_time, venue FROM events WHERE coalesce(active,true) ORDER BY event_date DESC NULLS LAST, id DESC LIMIT 100");
    }
    const customFields = await fields.active();
    const settings = await u.getSettings();
    // Same title, signatories and fonts as the online print of each template.
    templates = templates.map((t) => {
      const layout = docs.layoutOf(t);
      return {
        id: t.id, name: t.name, body: t.body, fee: t.fee, category: t.category,
        title: layout.title || t.name,
        font_css: layout.font_css,
        signatories: docs.signatories(layout, settings),
        show_applicant_signature: layout.show_applicant_signature !== false,
      };
    });
    const offlineLetterhead = await resolveOfflineLetterhead(settings);

    res.json({
      ok: true,
      downloaded_at: new Date().toISOString(),
      barangay: {
        name: settings.barangay || '',
        municipality: settings.municipality || '',
        province: settings.province || '',
        captain: settings.punong_barangay || settings.captain || '',
        secretary: settings.secretary || '',
        treasurer: settings.treasurer || '',
        captain_name: settings.captain || '',
        address: settings.address || '',
      },
      letterhead: offlineLetterhead,
      templates,
      events,
      user: {
        id: req.user.id,
        username: req.user.username,
        full_name: req.user.full_name,
        role: req.user.role,
        allowed_sitios: allowedSitios,
      },
      sitios,
      households,
      residents,
      custom_fields: customFields,
      // Organizations for the membership boxes, relationships for the emergency contact, and texting status.
      org_categories: require('../lib/stats').orgCategories(settings.org_categories),
      relationships: require('../lib/emergency').RELATIONSHIPS,
      sms_ready: !!(await require('../lib/sms').config(settings)),
      can_message: require('../lib/messaging').canSend(req.user),
    });
  } catch (err) {
    console.error('Offline bootstrap error:', err);
    res.status(500).json({ ok: false, error: err.message || 'Failed to export offline data.' });
  }
});

// 2. BATCH SYNC: Receive queued offline creations/updates/issued certificates when back online
router.post('/api/offline/sync', express.json({ limit: '5mb' }), async (req, res) => {
  try {
    await ensureSyncTable();
    const items = Array.isArray(req.body && req.body.items) ? req.body.items : [];
    if (!items.length) return res.json({ ok: true, results: [] });

    const stg = await u.getSettings();
    const orgCats = require('../lib/stats').orgCategories(stg.org_categories);
    const activeFields = await fields.active();
    const results = [];

    for (const item of items) {
      const uuid = String(item.client_uuid || '').trim();
      const type = String(item.type || '').trim();
      const payload = item.payload || {};

      if (!uuid || !type) {
        results.push({ client_uuid: uuid, ok: false, error: 'Missing client_uuid or type' });
        continue;
      }

      const start = results.length;
      const residentWrite = ['resident_create', 'resident_update'].includes(type);
      try {
        const apply = async () => {
        const claim = residentWrite && await db.one(`INSERT INTO offline_sync_receipts (client_uuid,entity_type,username)
          VALUES ($1,$2,$3) ON CONFLICT (client_uuid) DO NOTHING RETURNING client_uuid`, [uuid, type, req.user.username]);
        if (!claim) {
          const existingReceipt = await db.one('SELECT * FROM offline_sync_receipts WHERE client_uuid=$1', [uuid]);
          if (existingReceipt) {
            if (existingReceipt.username !== req.user.username || existingReceipt.entity_type !== type) {
              throw new Error('This queued record belongs to a different account or workflow.');
            }
            results.push({ client_uuid: uuid, ok: true, duplicate: true, server_id: existingReceipt.server_id });
            return;
          }
        }
        // Organizations and emergency contact typed in the field app go into the resident's extra data.
        const withFieldExtras = (extra, p, resident) => {
          const raw = p.extra && typeof p.extra === 'object' && !Array.isArray(p.extra) ? p.extra : {};
          const submitted = activeFields.filter((f) => Object.hasOwn(raw, f.id));
          const values = Object.fromEntries(submitted.map((f) => [f.key, raw[f.id]]));
          let out = fields.classificationExtras(p, resident, fields.fromForm(submitted, values, extra));
          if (Array.isArray(p.org_memberships)) {
            const allowed = new Set([...orgCats.map((c) => typeof c === 'string' ? c : c.name), ...(out._orgs || [])]);
            out._orgs = [...new Set(p.org_memberships.filter((name) => typeof name === 'string' && allowed.has(name)))];
          }
          if (p.ec_name !== undefined || p.ec_phone !== undefined) {
            out = require('../lib/emergency').setContact(out, { name: p.ec_name, relationship: p.ec_relationship, phone: p.ec_phone });
          }
          return out;
        };
        if (type === 'resident_create') {
          if (!u.canEditModule(req.user, 'residents')) throw new Error('No permission to add residents.');
          const sitioId = u.toInt(payload.sitio_id) || null;
          if (!u.canEditSitio(req.user, sitioId)) throw new Error('Sitio access denied.');

          const firstName = u.clean(payload.first_name);
          const lastName = u.clean(payload.last_name);
          if (!firstName || !lastName) throw new Error('First name and last name are required.');

          const birthdate = u.checkBirthdate(payload.birthdate, true);
          const is_pwd = fields.flag(payload.is_pwd);
          const is_4ps = fields.flag(payload.is_4ps);
          const householdId = u.toInt(payload.household_id) || null;
          if (householdId) {
            const target = await db.one('SELECT sitio_id FROM households WHERE id=$1', [householdId]);
            if (!target || !u.canEditSitio(req.user, target.sitio_id)) throw new Error(u.SITIO_DENIED);
          }
          const extraObj = withFieldExtras({}, payload, { birthdate, is_pwd, is_4ps });
          const row = await db.ins('residents', {
            first_name: firstName,
            middle_name: u.clean(payload.middle_name),
            last_name: lastName,
            suffix: u.clean(payload.suffix),
            birthdate,
            place_of_birth: u.clean(payload.place_of_birth),
            sex: ['Male', 'Female'].includes(payload.sex) ? payload.sex : null,
            civil_status: u.clean(payload.civil_status),
            citizenship: u.clean(payload.citizenship) || 'Filipino',
            occupation: u.clean(payload.occupation),
            blood_type: require('../lib/emergency').cleanBloodType(payload.blood_type),
            phone: u.clean(payload.phone),
            email: u.clean(payload.email),
            address: u.clean(payload.address),
            purok: u.clean(payload.purok),
            sitio_id: sitioId,
            household_id: householdId,
            relation_to_head: u.clean(payload.relation_to_head),
            voter: fields.flag(payload.voter),
            is_pwd,
            is_4ps,
            status: 'active',
            remarks: u.clean(payload.remarks),
            extra: Object.keys(extraObj).length ? JSON.stringify(extraObj) : null,
          });

          // Household placement, same rules as the online form. Numbers are given now, on sync.
          const role = String(payload.hh_role || 'none');
          if (role === 'new_head' && sitioId) {
            const hhNo = await households.nextNo(sitioId);
            const h = await db.ins('households', { household_no: hhNo, sitio_id: sitioId, address: u.clean(payload.address), head_resident_id: row.id });
            const fam = await db.ins('families', { household_id: h.id, head_resident_id: row.id });
            await db.q('UPDATE residents SET household_id=$1, family_id=$2, relation_to_head=NULL WHERE id=$3', [h.id, fam.id, row.id]);
            await households.syncLabels(h.id);
          } else if (role === 'family_head') {
            const hid = u.toInt(payload.household_id) || null;
            const h = hid ? await db.one('SELECT id, sitio_id FROM households WHERE id=$1', [hid]) : null;
            if (h) {
              const fam = await db.ins('families', { household_id: h.id, head_resident_id: row.id });
              await db.q('UPDATE residents SET household_id=$1, family_id=$2, relation_to_head=NULL, sitio_id=coalesce($3, sitio_id) WHERE id=$4', [h.id, fam.id, h.sitio_id, row.id]);
              await households.syncLabels(h.id);
            }
          } else if (role === 'member') {
            let hid = u.toInt(payload.household_id) || null;
            if (!hid && payload.household_ref) {
              const rec = await db.one("SELECT server_id FROM offline_sync_receipts WHERE client_uuid=$1 AND entity_type='resident_create' AND username=$2", [String(payload.household_ref), req.user.username]);
              const head = rec ? await db.one('SELECT household_id FROM residents WHERE id=$1', [rec.server_id]) : null;
              hid = head ? head.household_id : null;
              if (!hid) throw new Error('Sync the head of this household before adding members.');
            }
            const h = hid ? await db.one('SELECT id, sitio_id, head_resident_id FROM households WHERE id=$1', [hid]) : null;
            if (h) {
              if (!u.canEditSitio(req.user, h.sitio_id)) throw new Error(u.SITIO_DENIED);
              const fam = await db.one('SELECT id FROM families WHERE household_id=$1 ORDER BY (head_resident_id = $2) DESC, id LIMIT 1', [h.id, h.head_resident_id || 0]);
              await db.q('UPDATE residents SET household_id=$1, family_id=$2, relation_to_head=$3, sitio_id=coalesce($4, sitio_id) WHERE id=$5',
                [h.id, fam ? fam.id : null, u.clean(payload.relation_to_head), h.sitio_id, row.id]);
            }
          }

          await db.q('UPDATE offline_sync_receipts SET server_id=$2 WHERE client_uuid=$1', [uuid, row.id]);
          await u.audit(req, 'synced offline', 'resident', row.id, `${u.fullName(row)} (field app)`);
          results.push({ client_uuid: uuid, ok: true, server_id: row.id });

        } else if (type === 'resident_update') {
          if (!u.canEditModule(req.user, 'residents')) throw new Error('No permission to update residents.');
          const resId = u.toInt(payload.id);
          const existing = resId ? await db.one('SELECT *, updated_at::text AS offline_version FROM residents WHERE id=$1 FOR UPDATE', [resId]) : null;
          if (!existing) throw new Error('Resident record not found on server.');
          if (!u.canEditSitio(req.user, existing.sitio_id)) throw new Error('Sitio access denied.');
          if (!payload.base_version || payload.base_version !== existing.offline_version) {
            throw new Error('This edit is based on an older snapshot. Download current data and review the queued values before re-entering them.');
          }
          const targetSitio = payload.sitio_id !== undefined ? (u.toInt(payload.sitio_id) || null) : existing.sitio_id;
          if (targetSitio !== existing.sitio_id) throw new Error('Use the online resident form to change a resident’s sitio or household.');

          const updates = {
            first_name: u.clean(payload.first_name) || existing.first_name,
            middle_name: payload.middle_name !== undefined ? u.clean(payload.middle_name) : existing.middle_name,
            last_name: u.clean(payload.last_name) || existing.last_name,
            suffix: payload.suffix !== undefined ? u.clean(payload.suffix) : existing.suffix,
            birthdate: payload.birthdate !== undefined ? u.checkBirthdate(payload.birthdate, true) : existing.birthdate,
            place_of_birth: payload.place_of_birth !== undefined ? u.clean(payload.place_of_birth) : existing.place_of_birth,
            sex: ['Male', 'Female'].includes(payload.sex) ? payload.sex : existing.sex,
            civil_status: payload.civil_status !== undefined ? u.clean(payload.civil_status) : existing.civil_status,
            citizenship: payload.citizenship !== undefined ? u.clean(payload.citizenship) : existing.citizenship,
            occupation: payload.occupation !== undefined ? u.clean(payload.occupation) : existing.occupation,
            blood_type: payload.blood_type !== undefined ? require('../lib/emergency').cleanBloodType(payload.blood_type) : existing.blood_type,
            phone: payload.phone !== undefined ? u.clean(payload.phone) : existing.phone,
            email: payload.email !== undefined ? u.clean(payload.email) : existing.email,
            address: payload.address !== undefined ? u.clean(payload.address) : existing.address,
            voter: payload.voter !== undefined ? fields.flag(payload.voter) : existing.voter,
            is_pwd: payload.is_pwd !== undefined ? fields.flag(payload.is_pwd) : existing.is_pwd,
            is_4ps: payload.is_4ps !== undefined ? fields.flag(payload.is_4ps) : existing.is_4ps,
            remarks: payload.remarks !== undefined ? u.clean(payload.remarks) : existing.remarks,
            updated_at: new Date(),
          };
          {
            let ex = {};
            try { ex = existing.extra ? JSON.parse(existing.extra) : {}; } catch (e) { ex = {}; }
            const merged = withFieldExtras(ex, payload, updates);
            if (JSON.stringify(merged) !== JSON.stringify(ex)) updates.extra = JSON.stringify(merged);
          }
          await db.upd('residents', resId, updates);
          await db.q('UPDATE offline_sync_receipts SET server_id=$2 WHERE client_uuid=$1', [uuid, resId]);
          await u.audit(req, 'synced offline update', 'resident', resId, `${updates.first_name} ${updates.last_name}`);
          results.push({ client_uuid: uuid, ok: true, server_id: resId });

        } else if (type === 'household_create') {
          if (!u.canEditModule(req.user, 'households')) throw new Error('No permission to add households.');
          const sitioId = u.toInt(payload.sitio_id) || null;
          if (!u.canEditSitio(req.user, sitioId)) throw new Error('Sitio access denied.');
          const hhNo = u.clean(payload.household_no) || (sitioId ? await households.nextNo(sitioId) : `HH-TEMP-${Date.now().toString().slice(-6)}`);
          const row = await db.ins('households', {
            household_no: hhNo,
            address: u.clean(payload.address),
            purok: u.clean(payload.purok),
            sitio_id: sitioId,
            notes: u.clean(payload.notes),
          });
          await db.ins('offline_sync_receipts', {
            client_uuid: uuid,
            entity_type: type,
            server_id: row.id,
            username: req.user.username,
          });
          await u.audit(req, 'synced offline', 'household', row.id, hhNo);
          results.push({ client_uuid: uuid, ok: true, server_id: row.id });

        } else if (type === 'attendance') {
          if (!u.canViewModule(req.user, 'events')) throw new Error('No permission to record attendance.');
          const out = await require('../lib/events').record({
            eventId: payload.event_id, code: payload.code, residentId: payload.resident_id,
            scannedAt: payload.scanned_at, userId: req.user.id, user: req.user, method: payload.method,
          });
          if (!out.ok) throw new Error(out.error);
          await db.ins('offline_sync_receipts', { client_uuid: uuid, entity_type: type, server_id: out.event.id, username: req.user.username });
          results.push({ client_uuid: uuid, ok: true, server_id: out.event.id, duplicate: out.duplicate });

        } else if (type === 'sms') {
          const messaging = require('../lib/messaging');
          if (!messaging.canSend(req.user)) throw new Error(messaging.DENIED);
          const ok = await messaging.allowedNumbers(req.user, Array.isArray(payload.numbers) ? payload.numbers : []);
          if (!ok.allowed.length) throw new Error('You can only text residents of your assigned sitio(s).');
          // one formal text per number, greeting each person by name
          const greet = require('../lib/greet');
          const out = await greet.sendPersonal({ rows: await greet.rowsForNumbers(ok.allowed), text: payload.message, lang: (await u.getSettings()).kp_lang, kind: 'field app', userId: req.user.id });
          if (out.error) throw new Error(out.error);
          await db.ins('offline_sync_receipts', { client_uuid: uuid, entity_type: type, server_id: out.id, username: req.user.username });
          results.push({ client_uuid: uuid, ok: true, server_id: out.id });

        } else if (type === 'email') {
          const messaging = require('../lib/messaging');
          if (!messaging.canSend(req.user)) throw new Error(messaging.DENIED);
          const r = await messaging.emailMany(req.user, { subject: u.clean(payload.subject), body: String(payload.message || '').trim().slice(0, 5000), emails: Array.isArray(payload.emails) ? payload.emails : [] });
          if (!r.total) throw new Error(r.refused ? 'You can only email residents of your assigned sitio(s).' : 'No email addresses to send to.');
          if (r.error && !r.sent && !/Waiting/.test(r.error)) throw new Error(r.error);
          await db.ins('offline_sync_receipts', { client_uuid: uuid, entity_type: type, server_id: 0, username: req.user.username });
          results.push({ client_uuid: uuid, ok: true, server_id: 0 });

        } else if (type === 'incident_create') {
          if (!u.canEditModule(req.user, 'incidents')) throw new Error('No permission to record blotter/incidents.');
          const year = new Date().getFullYear();
          const countRow = await db.one('SELECT count(*)::int n FROM incidents');
          const caseNo = `KP-${year}-${String((countRow ? countRow.n : 0) + 1).padStart(4, '0')}`;
          const row = await db.ins('incidents', {
            case_no: caseNo,
            type: u.clean(payload.type) || 'Dispute / Complaint',
            complainant: u.clean(payload.complainant) || 'Walk-in / Field Complainant',
            respondent: u.clean(payload.respondent),
            complainant_phone: u.clean(payload.complainant_phone),
            respondent_phone: u.clean(payload.respondent_phone),
            location: u.clean(payload.location),
            incident_date: /^\d{4}-\d{2}-\d{2}$/.test(payload.incident_date || '') ? payload.incident_date : u.today(),
            incident_time: u.clean(payload.incident_time),
            details: u.clean(payload.details) || 'Encoded via Offline Field App',
            status: 'open',
            source: 'staff',
            created_by: req.user.id,
          });
          await db.ins('incident_logs', {
            incident_id: row.id,
            action: 'recorded (offline field sync)',
            note: 'Encoded offline by field staff and synced automatically',
            username: req.user.username,
          });
          await db.ins('offline_sync_receipts', {
            client_uuid: uuid,
            entity_type: type,
            server_id: row.id,
            username: req.user.username,
          });
          await u.audit(req, 'synced offline', 'incident', row.id, `${caseNo} — ${row.complainant}`);
          // Same notices as a blotter entry made online (complainant and respondent, each their own text).
          require('../lib/kp-notices').send(await db.one('SELECT * FROM incidents WHERE id=$1', [row.id]), 'filed').catch((e) => console.error('KP notice: ' + e.message));
          results.push({ client_uuid: uuid, ok: true, server_id: row.id });

        } else if (type === 'document_log') {
          if (!req.user || req.user.role !== 'admin') throw new Error('Only administrators can issue and sync offline certificates.');
          const docType = u.clean(payload.doc_type) || 'Barangay Certificate (Offline)';
          const row = await db.ins('documents', {
            resident_id: u.toInt(payload.resident_id) || null,
            template_name: docType,
            doc_kind: 'certificate',
            purpose: await require('../lib/ai').cleanPurposeGrammar(u.clean(payload.purpose)),
            control_no: u.clean(payload.control_no),
            or_no: u.clean(payload.or_no),
            amount: parseFloat(payload.fee) || 0,
            status: 'valid',
            stage: 'released',
            stage_at: new Date(),
            issued_by: req.user.id,
          });
          await db.ins('offline_sync_receipts', {
            client_uuid: uuid,
            entity_type: type,
            server_id: row.id,
            username: req.user.username,
          });
          await u.audit(req, 'synced offline certificate', 'document', row.id, `${docType} — ${payload.resident_name}`);
          results.push({ client_uuid: uuid, ok: true, server_id: row.id });

        } else if (type === "evacuation_checkin") {
          let active = await db.one("SELECT * FROM disaster_events WHERE status='active' ORDER BY id DESC LIMIT 1");
          if (!active) active = await db.ins("disaster_events", { title: "BDRRMC Evacuation Operations", alert_level: "Active Monitoring", evacuation_center: u.clean(payload.evacuation_center, 140) || "Mandaug Elementary School", status: "active", created_by: req.user.id });
          await db.execScript("ALTER TABLE disaster_evacuations ADD COLUMN IF NOT EXISTS household_id INT; ALTER TABLE disaster_evacuations ADD COLUMN IF NOT EXISTS family_hh_no TEXT; ALTER TABLE disaster_evacuations ADD COLUMN IF NOT EXISTS is_visitor BOOLEAN DEFAULT false");
          const items = Array.isArray(payload.members) && payload.members.length ? payload.members : [payload];
          let lastId = null;
          for (const m of items) {
            const resId = u.toInt(m.resident_id) || null;
            const dup = resId ? await db.one("SELECT id FROM disaster_evacuations WHERE disaster_id=$1 AND resident_id=$2 AND checked_out_at IS NULL", [active.id, resId]) : null;
            const row = dup || await db.ins("disaster_evacuations", { disaster_id: active.id, resident_id: resId, household_id: u.toInt(m.household_id) || null, full_name: u.clean(m.full_name, 160) || "Evacuee", sitio_name: u.clean(m.sitio_name, 80) || "Unassigned", household_no: u.clean(m.household_no, 40) || null, family_hh_no: u.clean(m.family_hh_no, 40) || null, vulnerability_tags: u.clean(m.vulnerability_tags, 120) || null, headcount: Math.max(1, Math.min(30, u.toInt(m.headcount) || 1)), is_visitor: !resId, evacuation_center: u.clean(m.evacuation_center || payload.evacuation_center, 140) || active.evacuation_center || "Mandaug Elementary School", checked_in_by: req.user.id });
            lastId = row.id;
          }
          await db.ins("offline_sync_receipts", { client_uuid: uuid, entity_type: type, server_id: lastId, username: req.user.username });
          results.push({ client_uuid: uuid, ok: true, server_id: lastId });
        } else {
          results.push({ client_uuid: uuid, ok: false, error: `Unknown sync type: ${type}` });
        }
        };
        if (residentWrite) await db.transaction(apply);
        else await apply();
      } catch (itemErr) {
        results.length = start;
        results.push({ client_uuid: uuid, ok: false, error: itemErr.message });
      }
    }

    res.json({ ok: true, results });
  } catch (err) {
    console.error('Offline batch sync error:', err);
    res.status(500).json({ ok: false, error: err.message || 'Batch sync failed.' });
  }
});

module.exports = router;
