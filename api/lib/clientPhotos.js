'use strict';

// One path for a client's picture — their personal photo or their identity card — whoever sends
// it: the client from «حسابي» on the site (routes/me-photos.js), or the desk from the client's
// «بيانات الشهادة» (routes/misc/drivePhotos.js). The picture goes to Google Drive and the client's
// row keeps ONLY the link: «تترفع علي جوجل درايف وتبقي علي السيستم لينك فقط» (18 Nov 2026).
// When Drive is not set up, or refuses, the caller is told why in Arabic and nothing is stored —
// never a picture kept silently in the row instead.

const { pool } = require('./db');
const { inspectProofImageDataUrl } = require('./uploadSafety');
const { uploadImage, isConfigured, cleanDriveLink, describeDriveError, readConfig } = require('./googleDrive');
const { logClientEvent } = require('./clientHistory');
const { cairoToday } = require('./dates');

const KINDS = Object.freeze({
  personal: { column: 'personal_photo_url', file: 'صورة-شخصية', label: 'الصورة الشخصية' },
  id: { column: 'id_photo_url', file: 'صورة-البطاقة', label: 'صورة البطاقة' },
  // 28 Nov 2026: the qualification asked for with a certificate (migration 455).
  qualification: { column: 'qualification_photo_url', file: 'صورة-المؤهل', label: 'صورة المؤهل' },
  // An expense's receipt: it goes to Drive like the others, but no client row keeps it — the expense keeps the link (routes/admin-operations.js).
  receipt: { column: null, file: 'إيصال-مصروف', label: 'إيصال المصروف' },
});
const EXTENSION = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
const MAX_BYTES = 8 * 1024 * 1024;

function photoError(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  error.arabic = message;
  return error;
}

/** The picture checked: kind known, a real JPEG/PNG/WebP within the size. Throws a photoError. */
function checkKind(kind) {
  if (!KINDS[kind]) throw photoError(400, 'PHOTO_KIND_INVALID', 'نوع الصورة غير معروف — صورة شخصية أو صورة بطاقة أو صورة المؤهل.');
}

function checkPhoto(kind, dataUrl, maxBytes = MAX_BYTES) {
  checkKind(kind);
  try {
    const checked = inspectProofImageDataUrl(dataUrl, maxBytes);
    if (checked.declaredMime === 'image/gif') throw new Error('gif');
    return { mime: checked.declaredMime, buffer: Buffer.from(String(dataUrl).split(',')[1].replace(/\s/g, ''), 'base64') };
  } catch (error) {
    const tooLarge = /large/i.test(error.message);
    throw photoError(400, tooLarge ? 'PHOTO_TOO_LARGE' : 'PHOTO_INVALID',
      tooLarge ? `الصورة كبيرة — صوّرها بجودة أقل (لحد ${Math.round(maxBytes / 1024 / 1024)} ميجا).` : 'الملف لازم يكون صورة (JPEG أو PNG أو WebP).');
  }
}

/** A Drive failure as the caller answers it: 503 when not set up, 502 when Google refused. */
function driveFailure(error) {
  if (error?.arabic) return error;
  const config = readConfig();
  const message = describeDriveError(error, { mode: config.mode, email: config.email });
  return photoError(error?.code === 'DRIVE_NOT_CONFIGURED' ? 503 : 502, error?.code || 'DRIVE_FAILED', message);
}

/**
 * The picture to Drive; resolves its link. Nothing is stored here — the payment dialog carries
 * the link with its payment (routes/subscriber-payments.js), storeClientPhoto() saves it at once.
 */
async function uploadClientPhoto({ kind, dataUrl, who = '', maxBytes = MAX_BYTES }, deps = {}) {
  // Not set up is said first: no picture, however good, can be kept.
  checkKind(kind);
  if (!(deps.isConfigured || isConfigured)()) throw driveFailure({ code: 'DRIVE_NOT_CONFIGURED' });
  const picture = checkPhoto(kind, dataUrl, maxBytes);
  const tag = String(who || '').replace(/[^\p{L}\p{N}_-]/gu, '').slice(0, 40) || 'عميل';
  let file;
  try {
    file = await (deps.uploadImage || uploadImage)({
      name: `${KINDS[kind].file}-${tag}-${cairoToday()}.${EXTENSION[picture.mime]}`,
      mimeType: picture.mime,
      buffer: picture.buffer,
    });
  } catch (error) { throw driveFailure(error); }
  const url = cleanDriveLink(file.url);
  if (!url) throw driveFailure({ code: 'DRIVE_UPLOAD_FAILED' });
  return url;
}

/**
 * Upload and save on the client's own row. `subscriberId` is decided by the caller — the signed-in
 * client's own record, or one inside the member of staff's scope — never by the request body.
 */
async function storeClientPhoto({ tenantId, subscriberId, kind, dataUrl, actor, source = 'staff', maxBytes }, deps = {}) {
  const db = deps.db || pool;
  checkKind(kind);
  if (!KINDS[kind].column) throw photoError(400, 'PHOTO_KIND_INVALID', 'نوع الصورة غير معروف — صورة شخصية أو صورة بطاقة أو صورة المؤهل.');
  if (!(deps.isConfigured || isConfigured)()) throw driveFailure({ code: 'DRIVE_NOT_CONFIGURED' });
  checkPhoto(kind, dataUrl, maxBytes);
  const [[client]] = await db.query(
    'SELECT id, name, client_code FROM subscribers WHERE tenant_id = ? AND id = ? AND deleted_at IS NULL LIMIT 1',
    [tenantId, subscriberId]);
  if (!client) throw photoError(404, 'CLIENT_NOT_FOUND', 'العميل مش موجود.');
  const url = await uploadClientPhoto({ kind, dataUrl, who: client.client_code || client.name, maxBytes }, deps);
  await db.query(`UPDATE subscribers SET ${KINDS[kind].column} = ? WHERE tenant_id = ? AND id = ?`, [url, tenantId, client.id]);
  await logClientEvent(db, {
    tenantId, subscriberId: client.id, action: 'client_photo', actor,
    label: `${KINDS[kind].label} اترفعت على جوجل درايف${source === 'client' ? ' (من العميل على الموقع)' : ''}`,
  });
  return { url };
}

/** The links on a client's row: { personal, id, qualification } (Drive links only). */
async function clientPhotoLinks({ tenantId, subscriberId }, db = pool) {
  const [[row]] = await db.query(
    'SELECT personal_photo_url, id_photo_url, qualification_photo_url FROM subscribers WHERE tenant_id = ? AND id = ? AND deleted_at IS NULL LIMIT 1',
    [tenantId, subscriberId]);
  return { personal: cleanDriveLink(row?.personal_photo_url), id: cleanDriveLink(row?.id_photo_url), qualification: cleanDriveLink(row?.qualification_photo_url) };
}

/** Answer a failure of the functions above: { error, code } in Arabic. */
function sendPhotoError(res, error, logger, tag) {
  if (error?.arabic) return res.status(error.status).json({ error: error.arabic, code: error.code });
  logger.error(tag, error?.message);
  return res.status(500).json({ error: 'تعذّر حفظ الصورة — جرّب تاني.', code: 'PHOTO_SAVE_FAILED' });
}

module.exports = { KINDS, MAX_BYTES, checkPhoto, uploadClientPhoto, storeClientPhoto, clientPhotoLinks, sendPhotoError };
