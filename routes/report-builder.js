// RBAC-Locked Universal Report Print Builder & Daily/Weekly/Monthly/Quarterly/Yearly AI Executive Reports
const express = require('express');
const router = express.Router();
const db = require('../db');
const u = require('../lib/util');
const letterhead = require('../lib/letterhead');
const ai = require('../lib/ai');
const ExcelJS = require('exceljs');

router.use('/print-report', u.requireStaff);

function getUserAllowedSitios(user) {
  if (!user || user.role === 'admin') return null;
  if (typeof u.getUserSitioIds === 'function' && user.sitio_ids != null && !Array.isArray(user.sitio_ids)) return u.getUserSitioIds(user);
  if (typeof u.allowedSitios === 'function') return u.allowedSitios(user);
  if (Array.isArray(user.sitio_ids) && user.sitio_ids.length) return user.sitio_ids.map(Number).filter(Boolean);
  if (user.sitio_id) return [Number(user.sitio_id)];
  return null;
}

const PAPERS = {
  letter: { label: 'Letter (8.5 × 11 in)', w: '8.5in', h: '11in' },
  a4:     { label: 'A4 (8.27 × 11.69 in)', w: '8.27in', h: '11.69in' },
  legal:  { label: 'Legal / Folio (8.5 × 13 in)', w: '8.5in', h: '13in' },
  long:   { label: 'Long Bond (8.5 × 14 in)', w: '8.5in', h: '14in' },
};

const FONTS = {
  sans:    { label: 'Arial / Helvetica (Sans-serif)', css: 'Arial, Helvetica, sans-serif' },
  serif:   { label: 'Times New Roman / Georgia (Serif)', css: '"Times New Roman", Times, Georgia, serif' },
  calibri: { label: 'Calibri / Segoe UI (Modern)', css: 'Calibri, "Segoe UI", Arial, sans-serif' },
};

const MODULES = {
  documents: {
    key: "documents",
    name: "Document Issuance & Permits",
    backUrl: "/documents",
    defaultTitle: "ISSUED DOCUMENTS & PERMITS REPORT",
    defaultCols: ["no","control_no","category_label","doc_type","recipient_name","sitio_name","issued_date","valid_until_fmt","or_no","fee_fmt","status_label","issuer_name"],
    columns: [["no","#"],["control_no","Control No."],["category_label","Category"],["doc_type","Type"],["recipient_name","Resident / Applicant"],["business_name","Business"],["sitio_name","Sitio"],["issued_date","Issued"],["valid_until_fmt","Valid Until"],["or_no","O.R. No."],["fee_fmt","Fee"],["status_label","Status"],["issuer_name","Issuer"],["purpose","Purpose"]],
    guard(req,res){if(req.user.role==="admin"||u.canViewModule(req.user,"documents")||u.canViewModule(req.user,"permits"))return true;res.status(403).render("error",{title:"Access Denied",message:"No permission."});return false;},
    async loadFilters(req){const al=getUserAllowedSitios(req.user),d=req.user.role==="admin"||u.canViewModule(req.user,"documents"),p=req.user.role==="admin"||u.canViewModule(req.user,"permits");const sitios=al?await db.q("SELECT id,name FROM sitios WHERE id=ANY($1::int[]) ORDER BY name",[al]):await db.q("SELECT id,name FROM sitios ORDER BY name");return{canDocs:d,canPermits:p,sitios,statuses:["valid","expired","revoked","month"]};},
    async queryRows(b,req){const al=getUserAllowedSitios(req.user),rs=u.toInt(b.sitio)||0,es=al?(rs&&al.includes(rs)?[rs]:al):(rs?[rs]:null),cat=String(b.category||"").trim(),st=String(b.status||"").trim(),orS=["paid","unpaid"].includes(b.or_status||"")?b.or_status:"",f=/^\d{4}-\d{2}-\d{2}$/.test(b.date_from||"")?b.date_from:"",t=/^\d{4}-\d{2}-\d{2}$/.test(b.date_to||"")?b.date_to:"",td=u.today(),ms=td.slice(0,7)+"-01";const rows=[];if(!cat||cat!=="permit"){const dr=await db.q("SELECT d.*,r.first_name,r.middle_name,r.last_name,r.suffix,st.name sitio_name,us.username issuer_name FROM documents d LEFT JOIN residents r ON r.id=d.resident_id LEFT JOIN sitios st ON st.id=r.sitio_id LEFT JOIN users us ON us.id=d.issued_by WHERE ($1='' OR coalesce(d.doc_kind,'certificate')=$1) AND ($2::int[] IS NULL OR r.sitio_id=ANY($2::int[])) AND ($3='' OR d.issued_at::date>=$3::date) AND ($4='' OR d.issued_at::date<=$4::date) ORDER BY d.id DESC LIMIT 1000",[cat,es,f,t]);dr.forEach(r=>rows.push({...r,category_label:r.doc_kind||"certificate",doc_type:r.template_name||"Document",recipient_name:r.first_name?u.fullName(r):"—",sitio_name:r.sitio_name||"—",issued_date:u.fmtDate(r.issued_at),valid_until_fmt:r.valid_until?u.fmtDate(r.valid_until):"—",or_no:r.or_no||"—",fee_num:Number(r.amount)||0,fee_fmt:(Number(r.amount)||0).toFixed(2),status_label:r.status||"valid",issuer_name:r.issuer_name||"—"}));}if(!cat||cat==="permit"){const pr=await db.q("SELECT * FROM permits WHERE ($1='' OR applied_at::date>=$1::date) AND ($2='' OR applied_at::date<=$2::date) ORDER BY id DESC LIMIT 1000",[f,t]);pr.forEach(r=>rows.push({category_label:"Permit",doc_type:r.type||"Permit",recipient_name:r.applicant_name||"—",sitio_name:"—",issued_date:u.fmtDate(r.applied_at),valid_until_fmt:r.valid_until?u.fmtDate(r.valid_until):"—",or_no:r.or_no||"—",fee_num:Number(r.fee)||0,fee_fmt:(Number(r.fee)||0).toFixed(2),status_label:r.status||"pending",issuer_name:"—"}));}return rows.filter(r=>(!st||(r.status_label||"").toLowerCase()===st)&&(!orS||(orS==="paid"?(r.or_no&&r.or_no!=="—"):(!r.or_no||r.or_no==="—"))));},summarize(rows){let fees=0;rows.forEach(r=>fees+=Number(r.fee_num)||0);return{total:rows.length,fees:fees.toFixed(2)};}},
  health: {
    key: 'health',
    name: 'Health & Disease Cases',
    backUrl: '/health',
    defaultTitle: 'CONFIDENTIAL HEALTH & DISEASE CASE REGISTRY',
    defaultCols: ['no', 'patient_name', 'sitio_name', 'disease_type', 'date_reported', 'status', 'action_taken', 'referred_to'],
    columns: [
      ['no', '#'],
      ['patient_name', 'Patient Name'],
      ['sitio_name', 'Sitio / Purok'],
      ['disease_type', 'Disease / Condition'],
      ['date_reported', 'Date Reported'],
      ['status', 'Case Status'],
      ['symptoms_notes', 'Symptoms / Clinical Notes'],
      ['action_taken', 'Barangay / BHW Action'],
      ['referred_to', 'Referred To (RHU/Hospital)'],
    ],
    guard: (req, res) => {
      if (u.canAccessSensitiveModule(req.user, 'health')) return true;
      res.status(403).render('error', { title: 'Restricted Health Records', message: 'You do not have permission to print confidential health records.' });
      return false;
    },
    async loadFilters(req) {
      const allowedSitios = getUserAllowedSitios(req.user);
      const sitios = allowedSitios
        ? await db.q('SELECT id, name FROM sitios WHERE id = ANY($1::int[]) ORDER BY name', [allowedSitios])
        : await db.q('SELECT id, name FROM sitios ORDER BY name');
      return {
        sitios,
        allowedSitios,
        statuses: ['monitoring', 'under treatment', 'recovered', 'referred', 'deceased'],
        diseases: (await db.q('SELECT DISTINCT disease_type FROM health_cases ORDER BY disease_type')).map((r) => r.disease_type),
      };
    },
    async queryRows(b, req) {
      const allowedSitios = getUserAllowedSitios(req.user);
      const requestedSitio = u.toInt(b.sitio) || 0;
      const effectiveSitios = allowedSitios
        ? (requestedSitio && allowedSitios.includes(requestedSitio) ? [requestedSitio] : allowedSitios)
        : (requestedSitio ? [requestedSitio] : null);

      const status = String(b.status || '').trim();
      const disease = String(b.disease || '').trim();
      const from = /^\d{4}-\d{2}-\d{2}$/.test(b.date_from || '') ? b.date_from : '';
      const to = /^\d{4}-\d{2}-\d{2}$/.test(b.date_to || '') ? b.date_to : '';
      const rows = await db.q(
        `SELECT hc.*, r.first_name, r.middle_name, r.last_name, r.suffix,
                coalesce(s.name, s2.name) AS sitio_name
         FROM health_cases hc
         LEFT JOIN residents r ON r.id = hc.resident_id
         LEFT JOIN sitios s ON s.id = hc.sitio_id
         LEFT JOIN sitios s2 ON s2.id = r.sitio_id
         WHERE ($1::int[] IS NULL OR coalesce(hc.sitio_id, r.sitio_id) = ANY($1::int[]))
           AND ($2 = '' OR hc.status = $2)
           AND ($3 = '' OR hc.disease_type = $3)
           AND ($4 = '' OR hc.date_reported >= $4)
           AND ($5 = '' OR hc.date_reported <= $5)
         ORDER BY hc.date_reported DESC, hc.id DESC LIMIT 2000`,
        [effectiveSitios, status, disease, from, to]
      );
      return rows.map((r) => ({
        ...r,
        patient_name: r.first_name ? u.fullName(r) : r.patient_name,
        date_reported: u.fmtDate(r.date_reported),
      }));
    },
  },

  inventory: {
    key: 'inventory',
    name: 'Supplies, Gadgets & Equipment Inventory',
    backUrl: '/inventory',
    defaultTitle: 'BARANGAY PROPERTY, SUPPLIES & EQUIPMENT INVENTORY',
    defaultCols: ['no', 'item_code', 'item_name', 'category', 'quantity_unit', 'condition', 'serial_no', 'assigned_to'],
    columns: [
      ['no', '#'],
      ['item_code', 'Property / Item Code'],
      ['item_name', 'Item / Equipment Name'],
      ['category', 'Category'],
      ['quantity_unit', 'Quantity & Unit'],
      ['quantity', 'Qty (Number Only)'],
      ['unit', 'Unit'],
      ['reorder_level', 'Reorder Alert Level'],
      ['condition', 'Condition'],
      ['serial_no', 'Serial / Model No.'],
      ['assigned_to', 'Assigned To / Location'],
      ['remarks', 'Remarks'],
    ],
    guard: (req, res) => {
      if (u.canPrintModule(req.user, 'inventory')) return true;
      res.status(403).render('error', { title: 'Access Denied', message: 'You do not have permission to print inventory reports.' });
      return false;
    },
    async loadFilters() {
      return {
        categories: (await db.q('SELECT DISTINCT category FROM inventory_items ORDER BY category')).map((r) => r.category),
        conditions: ['Serviceable', 'Fair / Needs Maintenance', 'For Repair', 'Unserviceable / Condemned'],
      };
    },
    async queryRows(b) {
      const category = String(b.category || '').trim();
      const condition = String(b.condition || '').trim();
      const lowOnly = b.low_only === '1';
      const rows = await db.q(
        `SELECT * FROM inventory_items
         WHERE ($1 = '' OR category = $1)
           AND ($2 = '' OR condition = $2)
           AND ($3 = false OR quantity <= reorder_level)
         ORDER BY category, item_name LIMIT 2000`,
        [category, condition, lowOnly]
      );
      return rows.map((r) => ({
        ...r,
        quantity_unit: `${r.quantity} ${r.unit}`,
        assigned_to: r.assigned_to || r.location || 'Barangay Hall',
      }));
    },
  },

  incidents: {
    key: 'incidents',
    name: 'Blotter & Katarungang Pambarangay Cases',
    backUrl: '/incidents',
    defaultTitle: 'BARANGAY BLOTTER & KATARUNGANG PAMBARANGAY LOGBOOK',
    defaultCols: ['no', 'case_no', 'incident_date', 'type', 'complainant', 'respondent', 'location', 'status', 'resolution'],
    columns: [
      ['no', '#'],
      ['case_no', 'Case No.'],
      ['incident_date', 'Date Filed'],
      ['incident_time', 'Time'],
      ['type', 'Nature / Type'],
      ['complainant', 'Complainant'],
      ['respondent', 'Respondent'],
      ['location', 'Location / Sitio'],
      ['status', 'Status'],
      ['details', 'Incident Details'],
      ['resolution', 'Resolution / Settlement'],
    ],
    guard: (req, res) => {
      if (u.canPrintModule(req.user, 'incidents')) return true;
      res.status(403).render('error', { title: 'Access Denied', message: 'You do not have permission to print Blotter/KP reports.' });
      return false;
    },
    async loadFilters(req) {
      const kinds = await db.q(`SELECT DISTINCT i.type FROM incidents i
        LEFT JOIN residents c ON c.id=i.complainant_resident_id LEFT JOIN residents r ON r.id=i.respondent_resident_id
        WHERE nullif(i.type,'') IS NOT NULL AND ($1::int[] IS NULL OR coalesce(c.sitio_id,r.sitio_id)=ANY($1::int[]))
        ORDER BY i.type`, [u.getUserSitioIds(req.user)]);
      return {
        statuses: ['reported', 'open', 'mediation', 'settled', 'resolved', 'referred', 'dismissed'],
        kinds: kinds.map((row) => row.type),
      };
    },
    async queryRows(b, req) {
      const status = String(b.status || '').trim();
      const from = /^\d{4}-\d{2}-\d{2}$/.test(b.date_from || '') ? b.date_from : '';
      const to = /^\d{4}-\d{2}-\d{2}$/.test(b.date_to || '') ? b.date_to : '';
      const kind = String(b.case_type || '').trim().slice(0, 120);
      const rows = await db.q(
        `SELECT i.case_no, coalesce(i.incident_date,to_char(i.created_at,'YYYY-MM-DD')) AS incident_date,
           i.incident_time, i.type, i.complainant, i.respondent, i.location, i.status, i.details, i.resolution
         FROM incidents i LEFT JOIN residents c ON c.id=i.complainant_resident_id LEFT JOIN residents r ON r.id=i.respondent_resident_id
         WHERE ($1 = '' OR i.status = $1)
           AND ($2 = '' OR coalesce(i.incident_date,to_char(i.created_at,'YYYY-MM-DD')) >= $2)
           AND ($3 = '' OR coalesce(i.incident_date,to_char(i.created_at,'YYYY-MM-DD')) <= $3)
           AND ($4 = '' OR i.type = $4)
           AND ($5::int[] IS NULL OR coalesce(c.sitio_id,r.sitio_id)=ANY($5::int[]))
         ORDER BY incident_date DESC, i.id DESC`,
        [status, from, to, kind, u.getUserSitioIds(req.user)]
      );
      return rows.map((r) => ({
        ...r,
        incident_date: u.fmtDate(r.incident_date),
      }));
    },
  },
};

/* ---------- Daily / Weekly / Monthly / Quarterly / Yearly AI Executive Reports ---------- */

function computePeriodRange(period, refDateStr) {
  const base = /^\d{4}-\d{2}-\d{2}$/.test(refDateStr || '') ? refDateStr : u.today();
  const [y, m, d] = base.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const iso = (obj) => obj.toISOString().slice(0, 10);

  if (period === 'daily') {
    return { dateFrom: base, dateTo: base, label: `Daily Report — ${u.fmtDate(base)}` };
  }
  if (period === 'weekly') {
    const day = dt.getUTCDay();
    const start = new Date(dt);
    start.setUTCDate(dt.getUTCDate() - day);
    const end = new Date(start);
    end.setUTCDate(start.getUTCDate() + 6);
    return { dateFrom: iso(start), dateTo: iso(end), label: `Weekly Report (${u.fmtDate(iso(start))} – ${u.fmtDate(iso(end))})` };
  }
  if (period === 'quarterly') {
    const q = Math.floor((m - 1) / 3) + 1;
    const startM = (q - 1) * 3 + 1;
    const endM = q * 3;
    const lastDay = new Date(Date.UTC(y, endM, 0)).getUTCDate();
    const df = `${y}-${String(startM).padStart(2, '0')}-01`;
    const dtStr = `${y}-${String(endM).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    return { dateFrom: df, dateTo: dtStr, label: `Q${q} ${y} Quarterly Accomplishment Report` };
  }
  if (period === 'yearly') {
    return { dateFrom: `${y}-01-01`, dateTo: `${y}-12-31`, label: `CY ${y} Annual Barangay Accomplishment Report` };
  }
  // monthly default
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const df = `${y}-${String(m).padStart(2, '0')}-01`;
  const dtStr = `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  return { dateFrom: df, dateTo: dtStr, label: `${monthNames[m - 1]} ${y} Monthly Accomplishment Report` };
}

async function gatherPeriodicMetrics(dateFrom, dateTo, allowedSitios = null, canViewHealth = false) {
  const [pop, docsCount, docTypes, permitsCount, kpStats, kpTypes, healthStats, concernsCount, bdrrmcStats, eventsCount, invStats] = await Promise.all([
    db.one(`SELECT count(*)::int AS active_residents, count(*) FILTER (WHERE sex='Male')::int AS male, count(*) FILTER (WHERE sex='Female')::int AS female, count(*) FILTER (WHERE is_pwd)::int AS pwd, count(*) FILTER (WHERE is_4ps)::int AS four_ps, count(*) FILTER (WHERE is_solo_parent)::int AS solo_parents, count(*) FILTER (WHERE voter)::int AS voters, count(*) FILTER (WHERE birthdate IS NOT NULL AND birthdate ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND birthdate <= to_char(CURRENT_DATE - INTERVAL '60 years', 'YYYY-MM-DD'))::int AS seniors FROM residents WHERE status='active' AND ($1::int[] IS NULL OR sitio_id = ANY($1::int[]))`, [allowedSitios]),
    db.one(`SELECT count(*)::int AS issued FROM documents WHERE issued_at::date BETWEEN $1::date AND $2::date AND coalesce(doc_kind,'certificate')='certificate'`, [dateFrom, dateTo]).catch(() => ({ issued: 0 })),
    db.q(`SELECT COALESCE(NULLIF(template_name,''),'Certificate') AS type, count(*)::int AS total FROM documents WHERE issued_at::date BETWEEN $1::date AND $2::date AND coalesce(doc_kind,'certificate')='certificate' GROUP BY 1 ORDER BY total DESC LIMIT 8`, [dateFrom, dateTo]).catch(() => []),
    db.one(`SELECT count(*)::int AS processed FROM permits WHERE applied_at::date BETWEEN $1::date AND $2::date`, [dateFrom, dateTo]).catch(() => ({ processed: 0 })),
    db.one(`SELECT count(*)::int AS total_cases, count(*) FILTER (WHERE status IN ('settled','resolved'))::int AS settled_cases, count(*) FILTER (WHERE status IN ('reported','open','mediation','under mediation'))::int AS ongoing_cases FROM incidents WHERE incident_date BETWEEN $1 AND $2`, [dateFrom, dateTo]).catch(() => ({ total_cases: 0, settled_cases: 0, ongoing_cases: 0 })),
    db.q(`SELECT COALESCE(NULLIF(type,''),'General') AS type, count(*)::int AS total FROM incidents WHERE incident_date BETWEEN $1 AND $2 GROUP BY 1 ORDER BY total DESC LIMIT 6`, [dateFrom, dateTo]).catch(() => []),
    canViewHealth ? db.one(`SELECT count(*)::int AS reported_cases, count(*) FILTER (WHERE status IN ('monitoring','under treatment'))::int AS active_monitoring, count(*) FILTER (WHERE status='recovered')::int AS recovered FROM health_cases WHERE date_reported BETWEEN $1 AND $2 AND ($3::int[] IS NULL OR sitio_id = ANY($3::int[]))`, [dateFrom, dateTo, allowedSitios]).catch(() => ({ reported_cases: 0, active_monitoring: 0, recovered: 0 })) : Promise.resolve(null),
    db.one(`SELECT count(*)::int AS received, count(*) FILTER (WHERE status='resolved')::int AS resolved FROM feedback WHERE created_at::date BETWEEN $1::date AND $2::date`, [dateFrom, dateTo]).catch(() => ({ received: 0, resolved: 0 })),
    db.one(`SELECT (SELECT count(*)::int FROM disaster_events WHERE created_at::date BETWEEN $1::date AND $2::date) AS disasters, COALESCE(SUM(headcount),0)::int AS evacuees, count(DISTINCT COALESCE(NULLIF(household_no,''), 'individual-' || id::text))::int AS families FROM disaster_evacuations WHERE checked_in_at::date BETWEEN $1::date AND $2::date`, [dateFrom, dateTo]).catch(() => ({ disasters: 0, evacuees: 0, families: 0 })),
    db.one(`SELECT count(*)::int AS total_events FROM events WHERE event_date::date BETWEEN $1::date AND $2::date`, [dateFrom, dateTo]).catch(() => ({ total_events: 0 })),
    db.one(`SELECT count(*)::int AS items, count(*) FILTER (WHERE quantity <= COALESCE(reorder_level,5))::int AS low_stock FROM inventory_items`).catch(() => ({ items: 0, low_stock: 0 })),
  ]);
  const presets = [
    { value: '', label: 'Full Executive Report (All Barangay Operations)', badge: 'All Modules' },
    { value: 'Peace & Order / Katarungang Pambarangay (Lupong Tagapamayapa)', label: 'Peace & Order / Katarungang Pambarangay', badge: `${kpStats.total_cases} cases` },
    { value: 'Frontline Clearances, Certifications & Business Permits', label: 'Frontline Clearances & Business Permits', badge: `${docsCount.issued + permitsCount.processed} issued` },
    { value: 'Social Welfare, Demographics & Vulnerable Sectors (Seniors, PWDs, 4Ps, Solo Parents)', label: 'Social Welfare & Vulnerable Sectors', badge: `${pop.seniors + pop.pwd + pop.four_ps} vulnerable` },
    { value: 'BDRRMC Disaster Preparedness & Evacuation Center Operations', label: 'BDRRMC & Evacuation Operations', badge: `${bdrrmcStats.evacuees} evacuees` },
    { value: 'Community Concerns, Citizen Feedback & Public Events', label: 'Citizen Concerns & Community Events', badge: `${concernsCount.received} concerns · ${eventsCount.total_events} events` },
  ];
  if (healthStats) presets.splice(3, 0, { value: 'Barangay Health Surveillance & Sanitation', label: 'Health & Sanitation Surveillance', badge: `${healthStats.reported_cases} cases` });
  presets.push({ value: 'Barangay Assets, Equipment & Relief Inventory Management', label: 'Assets & Relief Inventory', badge: `${invStats.items} items` });
  return {
    coverage: { dateFrom, dateTo }, demographics: pop, clearances_issued: docsCount.issued, document_breakdown: docTypes,
    permits_processed: permitsCount.processed, katarungang_pambarangay: { ...kpStats, by_type: kpTypes },
    ...(healthStats ? { health_surveillance: healthStats } : {}), community_concerns: concernsCount,
    bdrrmc_evacuation: bdrrmcStats, community_events: eventsCount, inventory: invStats, presets,
  };
}
function periodicSections(metrics) {
  const section = (label, pattern, keys, cards) => ({ label, pattern, keys, cards });
  const population = metrics.demographics;
  const kp = metrics.katarungang_pambarangay;
  const concerns = metrics.community_concerns;
  const evacuation = metrics.bdrrmc_evacuation;
  const health = metrics.health_surveillance;
  const inventory = metrics.inventory;
  return [
    section('Population & Social Welfare', 'welfare|demograph|population|resident|senior|pwd|4ps|solo parent', ['demographics'], [
      ['Active residents', population.active_residents], ['Senior citizens', population.seniors],
      ['Persons with disabilities', population.pwd], ['4Ps beneficiaries', population.four_ps],
      ['Solo parents', population.solo_parents], ['Registered voters', population.voters],
    ]),
    section('Frontline Services', 'frontline|clearance|certif|document|permit', ['clearances_issued', 'document_breakdown', 'permits_processed'], [
      ['Certificates & clearances issued', metrics.clearances_issued], ['Permit applications logged', metrics.permits_processed],
      ...metrics.document_breakdown.map(({ type, total }) => [type, total]),
    ]),
    section('Katarungang Pambarangay', 'peace|\\bkp\\b|lupon|katarungang|blotter|dispute', ['katarungang_pambarangay'], [
      ['Cases logged', kp.total_cases], ['Settled or resolved', kp.settled_cases], ['Ongoing cases', kp.ongoing_cases],
      ...kp.by_type.map(({ type, total }) => [type, total]),
    ]),
    section('Community Concerns', 'concern|feedback|complaint', ['community_concerns'], [
      ['Concerns received', concerns.received], ['Concerns resolved', concerns.resolved],
    ]),
    section('Community Events', 'event|attendance|community program', ['community_events'], [
      ['Events scheduled', metrics.community_events.total_events],
    ]),
    section('Disaster & Evacuation', 'bdrrmc|evac|disaster|drrm', ['bdrrmc_evacuation'], [
      ['Disaster records opened', evacuation.disasters], ['Evacuee check-ins (people)', evacuation.evacuees],
      ['Distinct household or individual entries', evacuation.families],
    ]),
    ...(health ? [section('Health Surveillance (Confidential)', 'health|sanitation|disease', ['health_surveillance'], [
      ['Cases reported', health.reported_cases], ['Active monitoring or treatment', health.active_monitoring], ['Recovered', health.recovered],
    ])] : []),
    section('Assets & Relief Inventory', 'asset|inventory|relief|equipment|stock', ['inventory'], [
      ['Inventory records', inventory.items], ['At or below reorder level', inventory.low_stock],
    ]),
  ];
}

function selectPeriodicSections(sections, focusArea) {
  return sections.filter(({ pattern }) => !focusArea || new RegExp(pattern, 'i').test(focusArea));
}

router.get('/print-report/periodic', async (req, res) => {
  const period = ['daily', 'weekly', 'monthly', 'quarterly', 'yearly'].includes(req.query.period) ? req.query.period : 'monthly';
  const range = computePeriodRange(period, req.query.ref_date);
  const dateFrom = /^\d{4}-\d{2}-\d{2}$/.test(req.query.date_from || '') ? req.query.date_from : range.dateFrom;
  const dateTo = /^\d{4}-\d{2}-\d{2}$/.test(req.query.date_to || '') ? req.query.date_to : range.dateTo;
  const metrics = await gatherPeriodicMetrics(dateFrom, dateTo, getUserAllowedSitios(req.user), u.canAccessSensitiveModule(req.user, 'health'));
  const focusArea = u.clean(req.query.focus_area, 200) || '';
  const reportSections = periodicSections(metrics);
  res.render('printing/periodic-report', {
    title: 'Periodic Accomplishment Reports', period, periodLabel: range.label, dateFrom, dateTo,
    metrics, focusArea, reportSections, selectedSections: selectPeriodicSections(reportSections, focusArea),
    settings: await u.getSettings(), aiConfigured: await ai.hasApiKey(), generated: null,
  });
});

router.post('/print-report/periodic/generate', express.json(), async (req, res) => {
  try {
    const period = ['daily', 'weekly', 'monthly', 'quarterly', 'yearly'].includes(req.body.period) ? req.body.period : 'monthly';
    const range = computePeriodRange(period, req.body.ref_date);
    const dateFrom = /^\d{4}-\d{2}-\d{2}$/.test(req.body.date_from || '') ? req.body.date_from : range.dateFrom;
    const dateTo = /^\d{4}-\d{2}-\d{2}$/.test(req.body.date_to || '') ? req.body.date_to : range.dateTo;
    const focusArea = u.clean(req.body.focus_area, 200) || '';
    const customNotes = u.clean(req.body.custom_notes, 600) || '';
    const tone = u.clean(req.body.tone, 40) || 'formal_dilg';
    const rawM = await gatherPeriodicMetrics(dateFrom, dateTo, getUserAllowedSitios(req.user), u.canAccessSensitiveModule(req.user, 'health'));
    const reportSections = periodicSections(rawM);
    const selectedSections = selectPeriodicSections(reportSections, focusArea);
    const metrics = { coverage: rawM.coverage };
    for (const { keys } of selectedSections) {
      for (const key of keys) metrics[key] = rawM[key];
    }
    const report = await ai.generatePeriodicReport({ period, periodLabel: range.label, dateFrom, dateTo, metrics, focusArea, customNotes, tone });
    await u.audit(req, 'generated periodic report', 'periodic report', null, `${period.toUpperCase()}${focusArea ? ' [' + focusArea + ']' : ''} (${dateFrom} to ${dateTo})`);
    res.json({ ok: true, periodLabel: range.label, dateFrom, dateTo, focusArea, metrics, reportSections, selectedSections, report });
  } catch (err) {
    res.status(err instanceof u.UserError ? 400 : 500).json({ ok: false, error: err.message || 'Failed to generate periodic AI report.' });
  }
});

router.post('/print-report/ai-heading', express.json(), async (req, res) => {
  try {
    const result = await ai.suggestPrintTitle(req.body || {});
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message || 'Could not generate filter-aware heading.' });
  }
});

router.post("/print-report/documents/excel",async(req,res,next)=>{try{const m=MODULES.documents,rows=await m.queryRows(req.body||{},req),wb=new ExcelJS.Workbook(),ws=wb.addWorksheet("Documents");ws.addRows(rows.map(x=>[x.category_label,x.doc_type,x.recipient_name,x.sitio_name,x.issued_date,x.or_no,x.fee_fmt,x.status_label]));res.setHeader("Content-Type","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");res.setHeader("Content-Disposition","attachment; filename=documents-report.xlsx");await wb.xlsx.write(res);res.end();}catch(e){next(e);}});
router.get('/print-report/:module', async (req, res, next) => {
  const mod = MODULES[req.params.module];
  if (!mod) return next();
  if (!mod.guard(req, res)) return;

  const filters = await mod.loadFilters(req);
  const settings = await u.getSettings();
  res.render('printing/universal-builder', {
    title: `Print ${mod.name}`,
    mod,
    filters,
    papers: PAPERS,
    fonts: FONTS,
    settings,
    today: u.today(),
    initialFilters: mod.key === 'incidents' ? {
      status: filters.statuses.includes(req.query.status) ? req.query.status : '',
      from: /^\d{4}-\d{2}-\d{2}$/.test(req.query.from || '') ? req.query.from : `${u.today().slice(0, 4)}-01-01`,
      to: /^\d{4}-\d{2}-\d{2}$/.test(req.query.to || '') ? req.query.to : u.today(),
    } : {},
  });
});

router.post('/print-report/:module', async (req, res, next) => {
  const mod = MODULES[req.params.module];
  if (!mod) return next();
  if (!mod.guard(req, res)) return;

  const b = req.body || {};
  const rawCols = Array.isArray(b.cols) ? b.cols : b.cols ? [b.cols] : [];
  const baseLabels = Object.fromEntries(mod.columns);
  const cols = [...new Set(rawCols.map((k) => String(k || '').trim()))]
    .filter((key) => Object.hasOwn(baseLabels, key) || /^cc_\d+_\d+$/.test(key));
  const selectedCols = cols.length ? cols : mod.defaultCols;
  const labels = {};
  for (const k of selectedCols) {
    if (k.startsWith('cc_')) {
      labels[k] = u.clean(b['cc_label_' + k]) || 'Notes';
    } else {
      labels[k] = baseLabels[k] || k;
    }
  }

  const rows = await mod.queryRows(b, req);
  const summary = mod.summarize ? mod.summarize(rows) : null;

  const sigLabels = Array.isArray(b.sig_label) ? b.sig_label : b.sig_label ? [b.sig_label] : [];
  const sigNames = Array.isArray(b.sig_name) ? b.sig_name : b.sig_name ? [b.sig_name] : [];
  const sigTitles = Array.isArray(b.sig_title) ? b.sig_title : b.sig_title ? [b.sig_title] : [];
  const signatories = sigNames
    .map((name, i) => ({
      label: u.clean(sigLabels[i]) || '',
      name: u.clean(name) || '',
      title: u.clean(sigTitles[i]) || '',
    }))
    .filter((s) => s.name || s.label);

  const settings = await u.getSettings();
  const globalLh = letterhead.resolveConfig(await letterhead.getGlobal(), settings, 'auto');
  const lh = b.lh_mode === 'delete' ? { ...globalLh, enabled: false } : globalLh;

  const paperKey = PAPERS[b.paper] ? b.paper : 'letter';
  const paper = PAPERS[paperKey];
  const orientation = ['portrait', 'landscape'].includes(b.orientation)
    ? b.orientation
    : selectedCols.length >= 6 ? 'landscape' : 'portrait';
  const pageWidth = orientation === 'landscape' ? paper.h : paper.w;
  const pageHeight = orientation === 'landscape' ? paper.w : paper.h;

  const font = FONTS[b.font_style] || FONTS.sans;
  const fontSize = Math.min(16, Math.max(8, u.toInt(b.font_size) || 10));
  const margin = Math.min(2, Math.max(0.2, Number(b.margin) || 0.5));

  await u.audit(req, 'printed', `${mod.key} report`, null, `${rows.length} record(s) printed`);

  const groupSitio = b.group_sitio === "1" || b.sitio_page_break === "1";
  const sitioPageBreak = b.sitio_page_break === "1";
  if (groupSitio) rows.sort((a, b2) => String(a.sitio_name || a.sitio || "ZZZ").localeCompare(String(b2.sitio_name || b2.sitio || "ZZZ")));
  const nameCase = u.clean(b.name_case, 20) || "default";
  const toSent = (v) => String(v||"").toLowerCase().replace(/(^|[\s,\-\.])([a-z])/g, (_,p,c) => p + c.toUpperCase());
  if (nameCase === "upper" || nameCase === "sentence") {
    rows.forEach((row) => {
      ["full_name","resident_name","complainant","respondent","patient_name","reported_by","head_name","name"].forEach((nk) => {
        if (typeof row[nk] === "string" && row[nk]) row[nk] = nameCase === "upper" ? row[nk].toUpperCase() : toSent(row[nk]);
      });
    });
  }
  res.render('printing/universal-report', {
    groupSitio, sitioPageBreak, summary,
    title: u.clean(b.title) || mod.defaultTitle,
    subtitle: u.clean(b.subtitle) || '',
    printDate: u.clean(b.print_date) || u.fmtDate(u.today()),
    mod,
    rows,
    cols: selectedCols,
    labels,
    signatories: await require('../lib/signatures').attach(signatories),
    disclosure: u.clean(b.disclosure) || '',
    lh,
    pageWidth,
    pageHeight,
    fontCss: font.css,
    fontSize,
    margin,
  });
});

module.exports = router;
