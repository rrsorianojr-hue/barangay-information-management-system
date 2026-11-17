const express = require('express');
const router = express.Router();
const multer = require('multer');
const XLSX = require('xlsx');
const db = require('../db');
const u = require('../lib/util');
const rf = require('../lib/resident-fields');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
}).single('form_file');

const FIELD_SOURCES = [
  { key: 'row_no', label: 'Row Number (#)' },
  { key: 'full_name', label: 'Full Name (Last, First Middle)' },
  { key: 'first_last', label: 'Full Name (First Middle Last)' },
  { key: 'last_name', label: 'Last Name' },
  { key: 'first_name', label: 'First Name' },
  { key: 'middle_name', label: 'Middle Name' },
  { key: 'suffix', label: 'Suffix' },
  { key: 'sex', label: 'Sex' },
  { key: 'birthdate', label: 'Birthdate (YYYY-MM-DD)' },
  { key: 'age_years', label: 'Age (Years)' },
  { key: 'age_months', label: 'Age (Months)' },
  { key: 'age_ym', label: 'Age (Years & Months)' },
  { key: 'civil_status', label: 'Civil Status' },
  { key: 'occupation', label: 'Occupation' },
  { key: 'address', label: 'Address' },
  { key: 'sitio', label: 'Sitio / Purok' },
  { key: 'household_no', label: 'Household No.' },
  { key: 'phone', label: 'Mobile Number' },
  { key: 'voter', label: 'Registered Voter (Yes/No)' },
  { key: 'is_4ps', label: '4Ps Member (Yes/No)' },
  { key: 'four_ps_hh_no', label: '4Ps Household No.' },
  { key: 'is_pwd', label: 'PWD (Yes/No)' },
  { key: 'pwd_id_no', label: 'PWD ID No.' },
  { key: 'is_osy', label: 'Out of School Youth (Yes/No)' },
  { key: 'senior_id_no', label: 'Senior Citizen ID No.' },
  { key: 'organizations', label: 'Organizations' },
];

function guessSource(header) {
  const h = String(header || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!h) return '';
  if (h === 'no' || h === 'seq' || h === 'number' || h === '#') return 'row_no';
  if (h.includes('fullname') || h === 'name' || h.includes('beneficiary')) return 'full_name';
  if (h.includes('lastname') || h.includes('surname')) return 'last_name';
  if (h.includes('firstname') || h.includes('givenname')) return 'first_name';
  if (h.includes('middlename') || h === 'mi') return 'middle_name';
  if (h.includes('suffix') || h === 'ext') return 'suffix';
  if (h === 'sex' || h === 'gender') return 'sex';
  if (h.includes('birth') || h === 'dob') return 'birthdate';
  if (h.includes('month')) return 'age_months';
  if (h === 'age') return 'age_years';
  if (h.includes('civil') || h.includes('marital')) return 'civil_status';
  if (h.includes('occupation') || h.includes('work')) return 'occupation';
  if (h.includes('address')) return 'address';
  if (h.includes('sitio') || h.includes('purok')) return 'sitio';
  if (h.includes('household')) return 'household_no';
  if (h.includes('contact') || h.includes('mobile') || h.includes('phone')) return 'phone';
  if (h.includes('4psid') || h.includes('4pshh')) return 'four_ps_hh_no';
  if (h.includes('4ps')) return 'is_4ps';
  if (h.includes('pwdid')) return 'pwd_id_no';
  if (h.includes('pwd')) return 'is_pwd';
  if (h.includes('osy') || h.includes('outofschool')) return 'is_osy';
  if (h.includes('seniorid') || h.includes('osca')) return 'senior_id_no';
  if (h.includes('org')) return 'organizations';
  return '';
}

function resolveField(key, r, idx) {
  const ex = rf.extraOf(r);
  switch (key) {
    case 'row_no': return idx + 1;
    case 'full_name': return `${r.last_name}, ${r.first_name}${r.middle_name ? ' ' + r.middle_name : ''}${r.suffix ? ' ' + r.suffix : ''}`;
    case 'first_last': return u.fullName(r);
    case 'last_name': return r.last_name || '';
    case 'first_name': return r.first_name || '';
    case 'middle_name': return r.middle_name || '';
    case 'suffix': return r.suffix || '';
    case 'sex': return r.sex || '';
    case 'birthdate': return r.birthdate || '';
    case 'age_years': return u.age(r.birthdate);
    case 'age_months': return u.ageInMonths(r.birthdate);
    case 'age_ym': return u.ageDetailed(r.birthdate, 'ym');
    case 'civil_status': return r.civil_status || '';
    case 'occupation': return r.occupation || '';
    case 'address': return r.address || '';
    case 'sitio': return r.sitio || '';
    case 'household_no': return r.household_no || '';
    case 'phone': return r.phone || '';
    case 'voter': return r.voter ? 'Yes' : 'No';
    case 'is_4ps': return r.is_4ps ? 'Yes' : 'No';
    case 'four_ps_hh_no': return ex._four_ps_hh_no || '';
    case 'is_pwd': return r.is_pwd ? 'Yes' : 'No';
    case 'pwd_id_no': return ex._pwd_id_no || '';
    case 'is_osy': return r.is_osy ? 'Yes' : 'No';
    case 'senior_id_no': return ex._senior_id_no || '';
    case 'organizations': return Array.isArray(ex._orgs) ? ex._orgs.join(', ') : '';
    default: return '';
  }
}

router.get('/forms/autofill', async (req, res) => {
  const sitios = await db.q('SELECT id, name FROM sitios ORDER BY name');
  res.render('printing/form-autofill', {
    title: 'Upload Form & Auto-Supply Data',
    sitios,
    fieldSources: FIELD_SOURCES,
    parsed: null,
  });
});

router.post('/forms/autofill/inspect', (req, res) => {
  upload(req, res, async (err) => {
    if (err || !req.file) {
      u.flash(req, 'danger', err ? err.message : 'Please upload an Excel (.xlsx, .xls) or CSV form template.');
      return res.redirect('/forms/autofill');
    }
    try {
      const wb = XLSX.read(req.file.buffer, { type: 'buffer' });
      const sheetName = wb.SheetNames[0];
      const ws = wb.Sheets[sheetName];
      const matrix = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
      const headerRowIdx = matrix.findIndex((row) => Array.isArray(row) && row.filter((c) => String(c).trim() !== '').length >= 2);
      const rawHeaders = headerRowIdx >= 0 ? matrix[headerRowIdx] : [];
      const columns = rawHeaders.map((h, i) => ({
        index: i,
        header: String(h || '').trim() || `Column ${i + 1}`,
        guessed: guessSource(h),
      }));

      const sitios = await db.q('SELECT id, name FROM sitios ORDER BY name');
      res.render('printing/form-autofill', {
        title: 'Upload Form & Auto-Supply Data',
        sitios,
        fieldSources: FIELD_SOURCES,
        parsed: {
          fileName: req.file.originalname,
          fileBase64: req.file.buffer.toString('base64'),
          sheetName,
          headerRowIdx: Math.max(0, headerRowIdx),
          columns,
        },
      });
    } catch (e) {
      u.flash(req, 'danger', 'Could not parse uploaded form: ' + e.message);
      res.redirect('/forms/autofill');
    }
  });
});

router.post('/forms/autofill/generate', express.urlencoded({ extended: true, limit: '15mb' }), async (req, res) => {
  try {
    const b = req.body;
    const wb = XLSX.read(Buffer.from(String(b.file_base64 || ''), 'base64'), { type: 'buffer', cellStyles: true });
    const sheetName = b.sheet_name || wb.SheetNames[0];
    const ws = wb.Sheets[sheetName];
    const headerRowIdx = u.toInt(b.header_row_idx) || 0;

    const where = ["r.status = 'active'"];
    const params = [];
    const p = (v) => { params.push(v); return '$' + params.length; };

    if (u.toInt(b.sitio)) where.push(`r.sitio_id = ${p(u.toInt(b.sitio))}`);
    if (b.sex) where.push(`r.sex = ${p(b.sex)}`);
    if (b.sector === 'is_4ps') where.push('r.is_4ps');
    if (b.sector === 'is_pwd') where.push('r.is_pwd');
    if (b.sector === 'is_osy') where.push('r.is_osy');
    if (b.sector === 'voter') where.push('r.voter');
    if (b.sector === 'senior') {
      const cutoff = `${Number(u.today().slice(0, 4)) - 60}${u.today().slice(4)}`;
      where.push(`r.birthdate IS NOT NULL AND r.birthdate <= ${p(cutoff)}`);
    }

    const residents = await db.q(
      `SELECT r.*, s.name AS sitio, h.household_no
       FROM residents r
       LEFT JOIN sitios s ON s.id = r.sitio_id
       LEFT JOIN households h ON h.id = r.household_id
       WHERE ${where.join(' AND ')}
       ORDER BY r.last_name ASC, r.first_name ASC LIMIT 5000`,
      params
    );

    const mappings = Array.isArray(b.col_map) ? b.col_map : [];
    const startRow = headerRowIdx + 1;

    residents.forEach((r, rIdx) => {
      const targetRow = startRow + rIdx;
      mappings.forEach((sourceKey, colIdx) => {
        if (!sourceKey) return;
        const cellAddr = XLSX.utils.encode_cell({ r: targetRow, c: colIdx });
        const val = resolveField(sourceKey, r, rIdx);
        ws[cellAddr] = { t: typeof val === 'number' ? 'n' : 's', v: val };
      });
    });

    const currentRange = XLSX.utils.decode_range(ws['!ref'] || 'A1:A1');
    currentRange.e.r = Math.max(currentRange.e.r, startRow + residents.length - 1);
    currentRange.e.c = Math.max(currentRange.e.c, mappings.length - 1);
    ws['!ref'] = XLSX.utils.encode_range(currentRange);

    const outBuf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    await u.audit(req, 'auto-filled form', 'residents', null, `${residents.length} row(s) into ${b.file_name || 'form.xlsx'}`);

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="FILLED-${b.file_name || 'form.xlsx'}"`);
    res.send(outBuf);
  } catch (e) {
    u.flash(req, 'danger', 'Error generating filled form: ' + e.message);
    res.redirect('/forms/autofill');
  }
});

module.exports = router;