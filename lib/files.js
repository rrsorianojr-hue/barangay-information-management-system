// Uploaded files (photos, PDFs) are kept in the database so they survive
// redeploys and are included in database backups.
const router = require('express').Router();
const multer = require('multer');
const db = require('../db');
const u = require('./util');

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

// Decide the file type from its first bytes instead of trusting the browser.
function sniff(buf) {
  if (!buf || buf.length < 12) return null;
  const head = (a, b) => Buffer.from(buf.subarray(a, b)).toString('latin1');
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && head(1, 4) === 'PNG') return 'image/png';
  if (head(0, 4) === 'RIFF' && head(8, 12) === 'WEBP') return 'image/webp';
  if (head(0, 3) === 'GIF') return 'image/gif';
  if (head(0, 5) === '%PDF-') return 'application/pdf';
  return null;
}

async function save(upload, { kind = 'any', isPublic = true } = {}) {
  const mime = sniff(upload.buffer);
  const name = String(upload.originalname || 'file').replace(/[^\w.\- ()]/g, '_').slice(0, 120);
  if (kind === 'image' && !IMAGE_TYPES.includes(mime)) throw new u.UserError(`"${name}" is not a JPG, PNG, WebP or GIF image.`);
  if (kind === 'pdf' && mime !== 'application/pdf') throw new u.UserError(`"${name}" is not a PDF file.`);
  if (!mime) throw new u.UserError(`"${name}" is not a supported file. Upload an image or a PDF.`);
  const row = await db.one(
    'INSERT INTO files (name, mime, size, is_public, data) VALUES ($1,$2,$3,$4,$5) RETURNING id',
    [name, mime, upload.size, isPublic, upload.buffer]
  );
  return row.id;
}

async function remove(ids) {
  for (const id of [].concat(ids || []).map(Number).filter(Boolean)) await db.q('DELETE FROM files WHERE id=$1', [id]);
}

// The caller authorizes the layout first; the client selects a page index, never a file ID.
async function sendFormPage(req, res, next, pages) {
  if (!Array.isArray(pages) || !/^\d+$/.test(req.params.page || '')) return next();
  const id = u.toInt(pages[Number(req.params.page)]?.file);
  const image = id && await db.one('SELECT mime, data FROM files WHERE id=$1', [id]);
  if (!image || !IMAGE_TYPES.includes(image.mime)) return next();
  res.set({ 'Content-Type': image.mime, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
  res.send(Buffer.from(image.data));
}

// Multipart form handling. Files stay in memory until saved to the database.
const multerUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 25, fields: 300, fieldSize: 3 * 1024 * 1024 },
}).any();

function upload(req, res, next) {
  multerUpload(req, res, (err) => {
    if (!err) {
      req.files = req.files || [];
      return next();
    }
    u.flash(req, 'danger', err.code === 'LIMIT_FILE_SIZE'
      ? 'A file is larger than 10 MB. Please choose a smaller file.'
      : 'The upload could not be processed. Please try again.');
    res.redirect(req.get('referer') || '/');
  });
}

router.get('/files/:id', async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const f = id && await db.one('SELECT id, name, mime, is_public, data FROM files WHERE id=$1', [id]);
  if (!f) return next();
  if (!f.is_public) {
    const user = req.user;
    if (!user) return next();
    if (user.role === 'resident') {
      const owned = user.resident_id && await db.one(
        'SELECT id FROM residents WHERE id=$1 AND (photo_id=$2 OR photo_pending_id=$2)',
        [user.resident_id, f.id]);
      if (!owned) return next();
    } else if (user.role !== 'admin') {
      const canUseResidentPhotos = ['residents', 'documents', 'requests', 'permits', 'printing']
        .some((module) => u.canViewModule(user, module));
      if (!canUseResidentPhotos) return next();
      const owners = await db.q(
        'SELECT sitio_id FROM residents WHERE photo_id=$1 OR photo_pending_id=$1', [f.id]);
      if (!owners.length || !owners.every((owner) => u.canEditSitio(user, owner.sitio_id))) return next();
    }
  }
  res.set('Content-Type', f.mime);
  res.set('Cache-Control', f.is_public ? 'public, max-age=31536000, immutable' : 'private, no-store');
  res.set('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; object-src 'self'");
  const disposition = req.query.download ? 'attachment' : 'inline';
  res.set('Content-Disposition', `${disposition}; filename="${f.name.replace(/"/g, '')}"`);
  res.send(Buffer.from(f.data));
});

module.exports = { router, save, remove, upload, sendFormPage, IMAGE_TYPES };
