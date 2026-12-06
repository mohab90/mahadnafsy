'use strict';

/**
 * Three PDFs per course, each opened by what the client has paid (5 Nov 2026).
 *
 *   FREE            anybody — the course page shows it to every visitor
 *   FIRST_PAYMENT   a client who booked the course and paid a first payment on it
 *   EIGHTY_PERCENT  the full document, once 80% or more of the course's price is paid
 *
 * The file lives in a private folder (COURSE_DOCUMENT_DIR; see defaultRoot below for where it lives when that is not set — nothing serves it as a static path) and is handed out only by the route
 * that asks this module, per request, who may open it. A PDF's address is never sent to a screen: a screen is sent the file's name, its size and whether it is open
 * for the person looking, and asks the server for the file.
 *
 * «Paid» is the same balance every other screen shows (lib/agreedPrice.js itemBalances): the payments that are paid, in the course's own currency, plus what was paid
 * before the system; a course inside a track the client holds is read through the track, as the lists do (balanceFor).
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { uuidv4 } = require('./id');
const { safeTenantSegment } = require('./uploadSafety');
const { itemBalances, balanceFor } = require('./agreedPrice');
const courseMedia = require('./courseMediaDrive');
const logger = require('./logger').child({ module: 'course-documents' });
const { resolveSubscriberRow } = require('./subscriberIdentity');

// A release replaces the API's folder, so documents kept inside it would go with the next deploy (as videos would: VIDEO_UPLOAD_DIR). The server says so at boot.
const RELEASE_ROOT = path.resolve(__dirname, '..');
const insideRelease = (dir, releaseRoot = RELEASE_ROOT) => dir === releaseRoot || dir.startsWith(`${releaseRoot}${path.sep}`);

// Where the files live when COURSE_DOCUMENT_DIR is not set, in this order:
//   1. the sibling `documents` of the videos' folder (VIDEO_UPLOAD_DIR), when that is outside the release folder: written and kept across releases with no setting to remember;
//   2. /var/lib/mahad/documents when the server has /var/lib/mahad: the one place the API may write (deploy/systemd/mahad-api.service: ProtectSystem=strict) and that a release
//      does not replace. This also wins over a videos folder inside the release folder, whose sibling would be inside the release too;
//   3. <api>/uploads/documents anywhere else (a laptop, a test). deploy-release.sh carries uploads/ across releases, but it is not the folder the server is meant to write to.
// The three inputs are parameters so a test can state each case.
function defaultRoot({ env = process.env, platform = process.platform, exists = fs.existsSync, releaseRoot = RELEASE_ROOT } = {}) {
  const persistent = platform === 'linux' && exists('/var/lib/mahad') ? '/var/lib/mahad/documents' : null;
  if (env.VIDEO_UPLOAD_DIR) {
    const sibling = path.join(path.dirname(path.resolve(env.VIDEO_UPLOAD_DIR)), 'documents');
    if (!(persistent && insideRelease(sibling, releaseRoot))) return sibling;
  }
  return persistent || path.join(releaseRoot, 'uploads', 'documents');
}
const ROOT = path.resolve(process.env.COURSE_DOCUMENT_DIR || defaultRoot());
const TEMP_DIR = path.join(ROOT, '.tmp');
// PDFs kept on Google Drive, read once and kept here for the next reader (lib/courseMediaDrive.js pdfFromDrive).
const DRIVE_CACHE_DIR = path.join(ROOT, '.drive-cache');
const ROOT_IN_RELEASE = insideRelease(ROOT);
const TIERS = Object.freeze(['FREE', 'FIRST_PAYMENT', 'EIGHTY_PERCENT']);
const MAX_BYTES = Math.min(Math.max(Number(process.env.COURSE_DOCUMENT_MAX_BYTES) || 50 * 1024 * 1024, 1024 * 1024), 200 * 1024 * 1024);
const EIGHTY_PERCENT = 0.8;

/** What the page tells a visitor a locked file waits for. */
const REQUIREMENT = Object.freeze({
  FREE: 'مجاني مع الكورس',
  FIRST_PAYMENT: 'بعد حجز الكورس ودفع أول قسط',
  EIGHTY_PERCENT: 'بعد دفع 80% أو أكتر من قيمة الكورس',
});

const normalizeTier = value => {
  const tier = String(value || '').trim().toUpperCase().replace(/-/g, '_');
  return TIERS.includes(tier) ? tier : null;
};

const segment = value => (/^[A-Za-z0-9_-]{1,64}$/.test(String(value)) ? String(value) : crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, 32));

/** The folder of one course's documents, inside the private root and nowhere else. */
function courseDirectory(tenantId, courseId) {
  const directory = path.resolve(ROOT, safeTenantSegment(tenantId), segment(courseId));
  if (!directory.startsWith(`${ROOT}${path.sep}`)) throw new Error('Invalid document path');
  return directory;
}

function filePathOf(row) {
  const directory = courseDirectory(row.tenant_id, row.course_id);
  const file = path.resolve(directory, row.stored_name);
  if (!file.startsWith(`${directory}${path.sep}`) || path.basename(row.stored_name) !== row.stored_name) throw new Error('Invalid document path');
  return file;
}

/** A PDF starts with «%PDF-» (within its first kilobyte, as readers accept); anything else is refused whatever it is called. */
async function inspectPdf(filePath) {
  const handle = await fs.promises.open(filePath, 'r');
  try {
    const { size } = await handle.stat();
    if (size <= 0) throw new Error('invalid: the file is empty');
    if (size > MAX_BYTES) throw new Error(`invalid: the file is larger than ${Math.round(MAX_BYTES / 1024 / 1024)} MB`);
    const head = Buffer.alloc(Math.min(1024, size));
    await handle.read(head, 0, head.length, 0);
    if (!head.includes(Buffer.from('%PDF-'))) throw new Error('invalid: the file is not a PDF');
    return { size };
  } finally { await handle.close(); }
}

function sha256Of(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    fs.createReadStream(filePath).on('data', chunk => hash.update(chunk)).on('error', reject).on('end', () => resolve(hash.digest('hex')));
  });
}

const cleanName = value => String(value || 'document.pdf').replace(/[\u0000-\u001f\u007f/\\]/g, ' ').trim().slice(0, 300) || 'document.pdf';

async function listDocuments(db, tenantId, courseId) {
  const [rows] = await db.query(
    `SELECT id, tenant_id, course_id, tier, title, original_name, stored_name, drive_file_id, size_bytes, original_bytes, uploaded_by, created_at, updated_at
       FROM course_documents WHERE tenant_id=? AND course_id=? ORDER BY FIELD(tier, 'FREE','FIRST_PAYMENT','EIGHTY_PERCENT')`,
    [tenantId, courseId]);
  return rows;
}

const publicShape = row => ({
  tier: row.tier,
  title: row.title,
  fileName: row.original_name,
  size: Number(row.size_bytes) || 0,
  updatedAt: row.updated_at,
});
/** The desk's view adds what the squeezing saved and where the file is kept. */
const adminShape = row => ({ ...publicShape(row), originalSize: Number(row.original_bytes) || null, onDrive: Boolean(row.drive_file_id) });

/**
 * Put `tempPath` (an upload already on this disk) in as the course's document for `tier`, replacing the one that was there. The upload is checked first; the old file is
 * removed only after the new row is in.
 */
async function saveDocument(db, { tenantId, courseId, tier, title, tempPath, originalName, uploadedBy = null }) {
  await inspectPdf(tempPath);
  // Squeezed first, and kept on Google Drive when it is set up (6 Dec 2026, lib/courseMediaDrive.js); the copy on this disk goes once Drive has it.
  const { size, originalSize } = await courseMedia.squeezePdf(tempPath, { check: inspectPdf });
  const directory = courseDirectory(tenantId, courseId);
  await fs.promises.mkdir(directory, { recursive: true });
  const storedName = `${tier.toLowerCase()}-${uuidv4()}.pdf`;
  const finalPath = path.resolve(directory, storedName);
  const hash = await sha256Of(tempPath);
  await fs.promises.rename(tempPath, finalPath).catch(async error => {
    if (error.code !== 'EXDEV') throw error;
    await fs.promises.copyFile(tempPath, finalPath);
    await fs.promises.unlink(tempPath).catch(() => {});
  });
  // Drive refusing keeps the file here, as before Drive: the upload is not lost for it.
  const driveFileId = await courseMedia.pdfToDrive(finalPath, `${courseId}-${tier.toLowerCase()}-${cleanName(originalName)}`)
    .catch(error => { logger.warn('a course PDF stayed on this server: Drive refused it', { err: error.message }); return null; });
  const [[before]] = await db.query('SELECT id, tenant_id, course_id, stored_name, drive_file_id FROM course_documents WHERE tenant_id=? AND course_id=? AND tier=? LIMIT 1', [tenantId, courseId, tier]);
  try {
    await db.query(
      `INSERT INTO course_documents (id, tenant_id, course_id, tier, title, original_name, stored_name, drive_file_id, size_bytes, original_bytes, sha256, uploaded_by)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE title=VALUES(title), original_name=VALUES(original_name), stored_name=VALUES(stored_name), drive_file_id=VALUES(drive_file_id),
                               size_bytes=VALUES(size_bytes), original_bytes=VALUES(original_bytes), sha256=VALUES(sha256), uploaded_by=VALUES(uploaded_by)`,
      [uuidv4(), tenantId, courseId, tier, String(title || '').trim().slice(0, 300) || cleanName(originalName).replace(/\.pdf$/i, ''), cleanName(originalName), storedName,
        driveFileId, size, originalSize, hash, uploadedBy]);
  } catch (error) {
    await fs.promises.unlink(finalPath).catch(() => {});
    await courseMedia.forgetDrivePdf(driveFileId, DRIVE_CACHE_DIR);
    throw error;
  }
  if (driveFileId) await fs.promises.unlink(finalPath).catch(() => {});
  if (before) {
    await fs.promises.unlink(filePathOf(before)).catch(() => {});
    await courseMedia.forgetDrivePdf(before.drive_file_id, DRIVE_CACHE_DIR);
  }
  const [[row]] = await db.query('SELECT * FROM course_documents WHERE tenant_id=? AND course_id=? AND tier=? LIMIT 1', [tenantId, courseId, tier]);
  return adminShape(row);
}

async function removeDocument(db, { tenantId, courseId, tier }) {
  const [[row]] = await db.query('SELECT id, tenant_id, course_id, stored_name, drive_file_id FROM course_documents WHERE tenant_id=? AND course_id=? AND tier=? LIMIT 1', [tenantId, courseId, tier]);
  if (!row) return false;
  await db.query('DELETE FROM course_documents WHERE id=? AND tenant_id=?', [row.id, tenantId]);
  await fs.promises.unlink(filePathOf(row)).catch(() => {});
  await courseMedia.forgetDrivePdf(row.drive_file_id, DRIVE_CACHE_DIR);
  return true;
}

/**
 * What this request's client has earned of a course's documents.
 * `enrolled` is an active enrolment in the course or in a track that holds it (a course on a limited, preview access counts: it is a booking).
 * `paid` is the money in, in the course's own currency (what the system recorded as paid, plus what was paid before it).
 */
async function clientEarned(db, { tenantId, req, courseId }) {
  const empty = { signedIn: Boolean(req?.user?.uid), subscriberId: null, enrolled: false, paid: 0, expected: 0, open: { FREE: true, FIRST_PAYMENT: false, EIGHTY_PERCENT: false } };
  if (!req?.user?.uid) return empty;
  const subscriber = await resolveSubscriberRow(req, ['id'], db);
  if (!subscriber) return empty;
  const [[enrolment]] = await db.query(
    `SELECT 1 AS yes FROM enrollments e
      WHERE e.tenant_id=? AND e.subscriber_id=? AND e.status='active'
        AND (e.course_id=? OR e.bundle_id IN (SELECT bc.bundle_id FROM bundle_courses bc WHERE bc.tenant_id=e.tenant_id AND bc.course_id=?))
      LIMIT 1`,
    [tenantId, subscriber.id, courseId, courseId]);
  const enrolled = Boolean(enrolment);
  const line = balanceFor(await itemBalances(db, { tenantId, subscriberId: subscriber.id }), String(courseId));
  const paid = (Number(line?.paid) || 0) + (Number(line?.priorPaid) || 0);
  const expected = Number(line?.expected) || 0;
  // a course with no price owes nothing: booking it is enough; otherwise 80% is checked in whole piasters so 79.999 is not 80
  const eighty = enrolled && (expected <= 0 || Math.round(paid * 100) >= Math.round(expected * 100 * EIGHTY_PERCENT));
  return {
    signedIn: true, subscriberId: subscriber.id, enrolled, paid, expected,
    open: { FREE: true, FIRST_PAYMENT: enrolled && (paid > 0 || expected <= 0), EIGHTY_PERCENT: eighty },
  };
}

/** What a screen is told: each document with whether it is open for this client — never where the file is. */
function describeFor(rows, earned) {
  return rows.map(row => ({
    ...publicShape(row),
    open: Boolean(earned.open[row.tier]),
    requirement: REQUIREMENT[row.tier],
  }));
}

module.exports = {
  ROOT, ROOT_IN_RELEASE, TEMP_DIR, DRIVE_CACHE_DIR, defaultRoot, TIERS, MAX_BYTES, REQUIREMENT,
  normalizeTier, courseDirectory, filePathOf, inspectPdf, listDocuments, publicShape, adminShape, saveDocument, removeDocument, clientEarned, describeFor,
};
