const db = require('../db');
const u = require('./util');
const letterhead = require('./letterhead');
const signatures = require('./signatures');
function toSentenceCase(str){return String(str||"").toLowerCase().replace(/(^|[\s,\-\.])([a-z])/g,(_,p,c)=>p+c.toUpperCase());}function fmtEvacName(e, fmt, nameCase){const f=e.first_name||"",m=e.middle_name||"",mi=m?m.trim()[0]+".":"",l=e.last_name||"",x=e.suffix||"";let out=e.full_name||"";if(f||l){if(fmt==="last_first")out=(l?(l+(x?" "+x:"")+(f||m?", ":"")):"")+(f+(m?" "+m:""));else if(fmt==="last_first_mi")out=(l?(l+(x?" "+x:"")+(f||mi?", ":"")):"")+(f+(mi?" "+mi:""));else if(fmt==="first_mi_last")out=[f,mi,l,x].filter(Boolean).join(" ");else if(fmt==="first_last")out=[f,l,x].filter(Boolean).join(" ");else if(fmt==="first_middle_last")out=[f,m,l,x].filter(Boolean).join(" ");}if(nameCase==="upper"||fmt==="upper")return out.toUpperCase();if(nameCase==="sentence")return toSentenceCase(out);return out;}function getExtraFieldVal(e, key){if(!key)return"";if(key==="age"){const b=e.birthdate||"";if(/^\d{4}-\d{2}-\d{2}$/.test(b)){const d=new Date(b+"T00:00:00+08:00"),now=new Date(new Date().toLocaleString("en-US",{timeZone:"Asia/Manila"}));let a=now.getFullYear()-d.getFullYear();if(now.getMonth()<d.getMonth()||(now.getMonth()===d.getMonth()&&now.getDate()<d.getDate()))a--;return String(a);}return"";}if(['birthdate','sex','phone','address','barangay_id_no','is_pwd','is_4ps','is_solo_parent','voter'].includes(key)&&e[key]!==undefined&&e[key]!==null)return typeof e[key]==="boolean"?(e[key]?"Yes":"No"):String(e[key]);let ex=e.extra;try{if(typeof ex==='string')ex=JSON.parse(ex)}catch{return ''}if(!ex || key.startsWith('_') || !Object.hasOwn(ex,key))return '';return ex[key]!==undefined&&ex[key]!==null?String(ex[key]):"";}
async function buildEvacPrintData(req, res) {
  const visits = ['all','departed'].includes(req.query.visits) ? req.query.visits : 'present';
  const activeDisaster = await db.one(`SELECT d.*, t.name AS type_name FROM disaster_events d
    LEFT JOIN disaster_types t ON d.disaster_type_id=t.id
    WHERE d.id=$1 AND (d.status='active' OR $2::boolean)`,[u.toInt(req.query.disaster_id)||0,visits!=='present']);
  let raw = activeDisaster ? await db.q(`SELECT e.*, r.first_name, r.middle_name, r.last_name, r.suffix, r.birthdate, r.sex, r.address, r.is_pwd, r.is_4ps, r.is_solo_parent, r.voter, r.extra, r.barangay_id_no, r.phone, r.relation_to_head AS relationship_to_head, r.family_id, concat_ws(' ',hr.first_name,hr.middle_name,hr.last_name,hr.suffix) AS head_name, h.head_resident_id AS hh_head_id, f.head_resident_id AS fam_head_id
    FROM disaster_evacuations e LEFT JOIN residents r ON r.id=e.resident_id LEFT JOIN households h ON h.id=e.household_id LEFT JOIN residents hr ON hr.id=h.head_resident_id LEFT JOIN families f ON f.id=r.family_id
    WHERE e.disaster_id=$1 AND ($2='all' OR ($2='departed' AND e.checked_out_at IS NOT NULL) OR ($2='present' AND e.checked_out_at IS NULL)) ORDER BY e.id ASC`, [activeDisaster.id,visits]) : [];
  let scope = u.clean(req.query.scope, 30) || 'all';
  if (visits !== 'present' && ['hh_heads','fam_heads'].includes(scope)) scope='all';
  const sitioFilter = u.clean(req.query.sitio, 80);
  const hhFilter = u.clean(req.query.hh, 40);
  const sortBy = u.clean(req.query.sort, 30) || 'household';
  if (sitioFilter) raw = raw.filter((e) => (e.sitio_name || '') === sitioFilter);
  if (hhFilter) raw = raw.filter((e) => (e.household_no || '') === hhFilter || (e.family_hh_no || '') === hhFilter);
  const hhIds = [...new Set(raw.map((e) => Number(e.household_id)).filter(Boolean))];
  const allMembers = hhIds.length ? await db.q("SELECT id, household_id, family_id, first_name, middle_name, last_name, suffix, relationship_to_head FROM residents WHERE status='active' AND household_id = ANY($1::int[])", [hhIds]) : [];
  const evacResIds = new Set(raw.map((e) => Number(e.resident_id)).filter(Boolean));
  const missingByHh = {};
  for (const m of allMembers) { if (!evacResIds.has(Number(m.id))) (missingByHh[m.household_id] = missingByHh[m.household_id] || []).push(u.fullName(m)); }
  let evacuees = [...raw];
  if (scope === 'vulnerable') evacuees = evacuees.filter((e) => Boolean(e.vulnerability_tags));
  else if (scope === 'residents') evacuees = evacuees.filter((e) => Boolean(e.resident_id));
  else if (scope === 'visitors') evacuees = evacuees.filter((e) => !e.resident_id);
  else if (scope === 'hh_heads' || scope === 'fam_heads') {
    const grpMap = new Map();
    for (const e of raw) {
      const k = scope === 'hh_heads' ? (e.household_id ? 'H:' + e.household_id : 'W:' + e.id) : (e.family_id ? 'F:' + e.family_id : (e.household_id ? 'H:' + e.household_id : 'W:' + e.id));
      if (!grpMap.has(k)) grpMap.set(k, []); grpMap.get(k).push(e);
    }
    evacuees = Array.from(grpMap.values()).map((grp) => {
      const isH = scope === 'hh_heads';
      const head = grp.find((x) => x.resident_id && (isH ? x.resident_id === x.hh_head_id : (x.resident_id === x.fam_head_id || x.resident_id === x.hh_head_id))) || grp[0];
      const reg = allMembers.filter((m) => isH ? m.household_id === head.household_id : (head.family_id ? m.family_id === head.family_id : m.household_id === head.household_id));
      const miss = reg.filter((m) => !evacResIds.has(Number(m.id))).map((m) => u.fullName(m));
      const pax = grp.reduce((s, x) => s + Number(x.headcount || 1), 0);
      const tags = [...new Set(grp.flatMap((x) => String(x.vulnerability_tags || '').split(',').map((t) => t.trim()).filter(Boolean)))].join(', ');
      const targetId = isH ? head.hh_head_id : (head.fam_head_id || head.hh_head_id);
      return { ...head, is_group_rep: head.resident_id !== targetId, headcount: pax, evac_entries: grp.length, reg_total: reg.length, reg_missing: miss, member_names: grp.map((x) => x.full_name + (Number(x.headcount || 1) > 1 ? ` (${x.headcount})` : '')), vulnerability_tags: tags || null };
    });
  }
  if (sortBy === 'household') evacuees.sort((a, b) => (a.household_no || 'ZZZ').localeCompare(b.household_no || 'ZZZ') || (a.resident_id ? 0 : 1) - (b.resident_id ? 0 : 1) || a.full_name.localeCompare(b.full_name));
  else if (sortBy === 'sitio') evacuees.sort((a, b) => (a.sitio_name || '').localeCompare(b.sitio_name || '') || (a.household_no || 'ZZZ').localeCompare(b.household_no || 'ZZZ'));
  else if (sortBy === 'vulnerable') evacuees.sort((a, b) => (b.vulnerability_tags ? 1 : 0) - (a.vulnerability_tags ? 1 : 0) || (a.sitio_name || '').localeCompare(b.sitio_name || ''));
  else if (sortBy === 'checkin') evacuees.sort((a, b) => Number(a.id || 0) - Number(b.id || 0));
    const s = res.locals.settings || {};
  const globalLh = letterhead.resolveConfig(await letterhead.getGlobal(), s, 'auto');
  const sigs = req.query.show_signatories === '0' ? [] : await signatures.attach([
    { label: 'Prepared by:', name: u.clean(req.query.prep_name, 120) || req.user?.full_name || s.secretary || '', title: u.clean(req.query.prep_title, 120) || 'BDRRMC / Barangay Staff', role_key: 'secretary' },
    { label: 'Noted / Approved by:', name: u.clean(req.query.appr_name, 120) || s.captain || '', title: u.clean(req.query.appr_title, 120) || 'Punong Barangay', role_key: 'captain' },
  ]);
  const landscape = req.query.orient === 'landscape';
  let pageSizeCss = (['a4', 'legal'].includes(req.query.paper) ? req.query.paper : 'letter') + (landscape ? ' landscape' : ' portrait');
  if (req.query.paper === 'custom') {
    const w = Math.min(36, Math.max(3, parseFloat(req.query.custom_w) || 8.5)), h = Math.min(36, Math.max(3, parseFloat(req.query.custom_h) || 13));
    pageSizeCss = landscape ? `${h}in ${w}in` : `${w}in ${h}in`;
  }
  const disclosure = u.clean(req.query.disclosure, 600);
  const sitioPageBreak = req.query.sitio_page_break === '1';
  const fontSize = ['9pt', '10pt', '11pt', '12pt'].includes(req.query.font) ? req.query.font : '10pt';
  const defaults = ['name','hh','type','sitio','tags','count','members','relief','sign'];
  const cols = [...new Set([].concat(req.query.cols || (req.query.configured ? [] : defaults)))].filter(k =>
    typeof k==='string' && (defaults.includes(k) || ['contact','time','out','center'].includes(k) || /^(cc|fld)_[a-z0-9_]{1,80}$/i.test(k))
    && (k!=='members' || ['hh_heads','fam_heads'].includes(scope)));
  if (!req.query.configured && !cols.includes('name')) cols.unshift('name');
  const customColLabels = {};
  Object.keys(req.query||{}).forEach(k=>{ if(k.startsWith('cc_label_')) customColLabels[k.slice(9)] = u.clean(req.query[k],80) || 'Notes'; });
  const extraRows = Math.max(0, Math.min(100, parseInt(req.query.extra_rows,10) || 0));
  const nameFormat = u.clean(req.query.name_format, 30) || 'default';
  const nameCase = u.clean(req.query.name_case, 20) || 'default';
  evacuees = evacuees.map(e => ({ ...e, formatted_name: fmtEvacName(e, nameFormat, nameCase), _extraFieldFn: (k) => getExtraFieldVal(e, k) }));
  const title = u.clean(req.query.title, 140) || 'BDRRMC EVACUATION CENTER MASTER LOG';
  return { visits, title, customTitle: title, subtitle: u.clean(req.query.subtitle, 160) || '', pageSizeCss, disclosure, landscape, sitioPageBreak, fontSize, activeDisaster, evacuees, missingByHh, scope, sitioFilter, hhFilter, sortBy, cols, lh: globalLh, settings: s, signatories: sigs, totalHeadcount: evacuees.reduce((a, e) => a + Number(e.headcount || 1), 0), totalRawEvacuees: raw.length, customColLabels, extraRows, nameFormat, today: u.today() };
}
module.exports = { buildEvacPrintData };
