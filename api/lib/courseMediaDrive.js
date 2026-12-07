'use strict';

/**
 * A course's picture and its PDFs, squeezed as small as they will go and kept on Google Drive (6 Dec 2026, the owner: «في تفاصيل كل كورس اقدر ارفع صورة للكورس والمهم انها
 * لازم تضغط جدا جدا وتبقي باقل حجم ممكن ... واقدر كمان ارفع نسخه pdf للمحتوي ,,, بس الpdf والصور تروح للسيرفر الخارجي اللي هو جوجل درايف بس الاهم انها تضغط وتبقي خفيفه»).
 *
 * The picture: WebP at most 1200 px on its long side, the quality stepped down until it is under 90 KB (or reaches the floor), named by its content like every site picture
 * (lib/mediaImages.js) and served at the same kind of address, /api/media/<tenant>/<name>.webp — routes/media.js reads it back from Drive when it is not on this disk, only
 * for a name drive_media holds, and keeps the last ones read in memory. Browsers keep it a year: the name is its content.
 *
 * The PDF: rewritten by Ghostscript at screen resolution (pictures inside it at 120 dpi), kept only when that came out smaller and still reads as a PDF. Where Ghostscript is
 * not installed the file goes as it came, and the server says so once.
 *
 * Without Drive set up (lib/googleDrive.js) both stay on this server as before; nothing is refused for it.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const sharp = require('sharp');
const drive = require('./googleDrive');
const { imageFromDataUrl, storeMediaImage } = require('./mediaImages');
const { safeTenantSegment } = require('./uploadSafety');
const logger = require('./logger').child({ module: 'course-media-drive' });

const IMAGE = Object.freeze({ maxPx: 1200, quality: 62, floor: 34, step: 7, targetBytes: 90 * 1024 });
const NAME = /^[a-f0-9]{24}\.webp$/;

/**
 * The smallest WebP of the picture that still looks like it: the quality comes down until it fits targetBytes or reaches the floor; a picture still too heavy there (fine
 * grain, noise) is made smaller on the screen too, down to two thirds of maxPx — never under, a course page shows it wide.
 */
async function squeezeImage(buffer, { maxPx = IMAGE.maxPx, targetBytes = IMAGE.targetBytes } = {}) {
  let best = null;
  for (const px of [maxPx, Math.round(maxPx * 0.82), Math.round(maxPx * 0.67)]) {
    const squeezed = await squeezeAt(buffer, px, targetBytes);
    if (!best || squeezed.buffer.length < best.buffer.length) best = squeezed;
    if (squeezed.buffer.length <= targetBytes) break;
  }
  return best;
}

async function squeezeAt(buffer, maxPx, targetBytes) {
  let quality = IMAGE.quality;
  for (;;) {
    let output;
    try {
      output = await sharp(buffer, { failOn: 'error', limitInputPixels: 40_000_000 })
        .rotate()
        .resize({ width: maxPx, height: maxPx, fit: 'inside', withoutEnlargement: true })
        .webp({ quality, effort: 6, smartSubsample: true })
        .toBuffer();
    } catch {
      throw Object.assign(new Error('تعذّر قراءة الصورة'), { statusCode: 400 });
    }
    if (output.length <= targetBytes || quality <= IMAGE.floor) return { buffer: output, quality };
    quality = Math.max(IMAGE.floor, quality - IMAGE.step);
  }
}

// What each picture is squeezed to. A lecturer's photo (7 Dec 2026, the owner: «ارفع صور المحاضرين من جديد … تقل في مساحتها وتروح علي جوجل درايف») is a portrait the
// site shows at most a few hundred pixels wide: 600 px and about 40 KB.
const PROFILES = Object.freeze({
  cover: { maxPx: IMAGE.maxPx, targetBytes: IMAGE.targetBytes, prefix: 'course-picture', localKind: 'cover' },
  photo: { maxPx: 600, targetBytes: 40 * 1024, prefix: 'lecturer-photo', localKind: 'photo' },
});

/** Store a course picture or a lecturer's photo: on Drive when it is set up, else on this server. Resolves { url, size, originalSize, onDrive }. */
async function storeCourseImage(db, { tenantId, dataUrl, staffId = null, kind = 'cover' }) {
  const profile = PROFILES[kind] || PROFILES.cover;
  const source = imageFromDataUrl(dataUrl);
  if (!drive.isConfigured()) {
    const local = await storeMediaImage({ tenantId, dataUrl, kind: profile.localKind, maxPx: profile.maxPx, quality: IMAGE.quality });
    return { ...local, originalSize: source.length, onDrive: false };
  }
  const tenant = safeTenantSegment(tenantId);
  const { buffer } = await squeezeImage(source, { maxPx: profile.maxPx, targetBytes: profile.targetBytes });
  const name = `${crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 24)}.webp`;
  const url = `/api/media/${tenant}/${name}`;
  const [[known]] = await db.query('SELECT file_id FROM drive_media WHERE tenant_id=? AND name=? LIMIT 1', [tenant, name]);
  if (!known) {
    const file = await drive.uploadFile({ name: `${profile.prefix}-${name}`, mimeType: 'image/webp', buffer });
    await db.query('INSERT IGNORE INTO drive_media (tenant_id, name, file_id, mime, size_bytes, original_bytes, created_by) VALUES (?,?,?,?,?,?,?)',
      [tenant, name, file.id, 'image/webp', buffer.length, source.length, staffId]);
  }
  return { url, size: buffer.length, originalSize: source.length, onDrive: true };
}

// The pictures read back from Drive lately, newest last; at most CACHE_BYTES of them.
const CACHE_BYTES = 48 * 1024 * 1024;
const cache = new Map();
let cachedBytes = 0;
function remember(key, value) {
  cache.delete(key);
  cache.set(key, value);
  cachedBytes += value.buffer.length;
  for (const [oldest, entry] of cache) {
    if (cachedBytes <= CACHE_BYTES) break;
    cache.delete(oldest);
    cachedBytes -= entry.buffer.length;
  }
}

/** A picture kept on Drive, by its address' tenant and name: { buffer, mime } or null when the name is not one of drive_media's. */
async function driveImage(db, tenant, name) {
  if (!NAME.test(String(name || ''))) return null;
  const key = `${tenant}/${name}`;
  const hit = cache.get(key);
  if (hit) { cache.delete(key); cache.set(key, hit); return hit; }
  const [[row]] = await db.query('SELECT file_id, mime FROM drive_media WHERE tenant_id=? AND name=? LIMIT 1', [tenant, name]);
  if (!row) return null;
  const { buffer } = await drive.readFile(row.file_id);
  const value = { buffer, mime: row.mime || 'image/webp' };
  remember(key, value);
  return value;
}

let ghostscript;
/** Ghostscript's command on this machine, or null (asked once). */
function ghostscriptCommand() {
  if (ghostscript !== undefined) return ghostscript;
  ghostscript = new Promise(resolve => {
    const candidates = process.platform === 'win32' ? ['gswin64c', 'gswin32c', 'gs'] : ['gs'];
    const next = index => {
      if (index >= candidates.length) {
        logger.warn('Ghostscript is not installed: course PDFs are kept as uploaded, not squeezed (apt-get install ghostscript)');
        return resolve(null);
      }
      execFile(candidates[index], ['--version'], { timeout: 10_000 }, error => (error ? next(index + 1) : resolve(candidates[index])));
    };
    next(0);
  });
  return ghostscript;
}

const GS_MEMORY_BYTES = 2 * 1024 ** 3;
const NOBODY = 65534;
const tool = name => ['/usr/bin', '/bin', '/usr/sbin', '/sbin'].map(dir => path.join(dir, name)).find(file => fs.existsSync(file)) || null;

/**
 * Ghostscript reads a file a member of staff uploaded, and it has had holes that run code even under -dSAFER (6 Dec 2026 review, S5). On Linux it runs with its
 * memory capped (prlimit) and, when the API runs as root, as nobody (setpriv): a hole is then a capped process that owns nothing, not root on the server.
 * Returns [file, argv] to execFile. Elsewhere, or without the tools, Ghostscript runs as it is — still its own process, under its time limit.
 */
function confinedCommand(command, args, { platform = process.platform, uid = process.getuid?.(), prlimit = tool('prlimit'), setpriv = tool('setpriv') } = {}) {
  if (platform !== 'linux') return [command, args];
  let argv = [command, ...args];
  if (prlimit) argv = [prlimit, `--as=${GS_MEMORY_BYTES}`, '--', ...argv];
  if (setpriv && uid === 0) argv = [setpriv, `--reuid=${NOBODY}`, `--regid=${NOBODY}`, '--clear-groups', '--', ...argv];
  return [argv[0], argv.slice(1)];
}

/**
 * Squeeze a PDF on this disk in place. Resolves { size, originalSize, squeezed }. The smaller file replaces the upload only when Ghostscript finished, it is smaller, and
 * `check` (the caller's PDF test) accepts it.
 */
async function squeezePdf(filePath, { check, timeoutMs = 5 * 60_000 } = {}) {
  const originalSize = (await fs.promises.stat(filePath)).size;
  const command = await ghostscriptCommand();
  if (!command) return { size: originalSize, originalSize, squeezed: false };
  // Ghostscript works in a folder of its own that a confined process may read and write (nobody owns nothing under the uploads).
  const work = await fs.promises.mkdtemp(path.join(require('node:os').tmpdir(), 'gs-'));
  await fs.promises.chmod(work, 0o777).catch(() => {});
  const input = path.join(work, 'in.pdf');
  await fs.promises.copyFile(filePath, input);
  await fs.promises.chmod(input, 0o644).catch(() => {});
  const output = path.join(work, 'out.pdf');
  const args = [
    '-sDEVICE=pdfwrite', '-dCompatibilityLevel=1.5', '-dPDFSETTINGS=/ebook', '-dNOPAUSE', '-dQUIET', '-dBATCH', '-dSAFER',
    '-dDetectDuplicateImages=true', '-dCompressFonts=true', '-dSubsetFonts=true',
    '-dDownsampleColorImages=true', '-dColorImageDownsampleType=/Bicubic', '-dColorImageResolution=120',
    '-dDownsampleGrayImages=true', '-dGrayImageDownsampleType=/Bicubic', '-dGrayImageResolution=120',
    '-dDownsampleMonoImages=true', '-dMonoImageResolution=300',
    `-sOutputFile=${output}`, input,
  ];
  const [file, argv] = confinedCommand(command, args);
  try {
    await new Promise((resolve, reject) => execFile(file, argv, { timeout: timeoutMs, killSignal: 'SIGKILL', windowsHide: true }, error => (error ? reject(error) : resolve())));
    const size = (await fs.promises.stat(output)).size;
    if (size > 0 && size < originalSize && (!check || await check(output).then(() => true, () => false))) {
      await fs.promises.copyFile(output, filePath);
      return { size, originalSize, squeezed: true };
    }
  } catch (error) {
    logger.warn('a course PDF could not be squeezed; kept as uploaded', { err: error.message });
  } finally {
    await fs.promises.rm(work, { recursive: true, force: true }).catch(() => {});
  }
  return { size: originalSize, originalSize, squeezed: false };
}

/** Put a PDF on Drive; resolves its file id, or null when Drive is not set up. */
async function pdfToDrive(filePath, name) {
  if (!drive.isConfigured()) return null;
  const file = await drive.uploadFile({ name: path.basename(name || filePath), mimeType: 'application/pdf', buffer: await fs.promises.readFile(filePath) });
  return file.id;
}

/** A PDF kept on Drive, as a path on this disk. */
// Read from Drive ONCE and kept in `cacheDir` (the documents' own folder, which a release does not replace): the free PDF is open to every visitor, and reading 50 MB
// from Drive into memory on each request would let a few visitors exhaust the server and Drive's quota (code review, 6 Dec 2026). Asks for the same file at the same
// moment share the one read. Resolves the cached file's path.
const reading = new Map();
const cachedPdfPath = (cacheDir, fileId) => path.join(cacheDir, `${String(fileId).replace(/[^A-Za-z0-9_-]/g, '')}.pdf`);
async function pdfFromDrive(fileId, cacheDir) {
  const file = cachedPdfPath(cacheDir, fileId);
  if (await fs.promises.access(file).then(() => true, () => false)) return file;
  if (!reading.has(file)) {
    reading.set(file, (async () => {
      const { buffer } = await drive.readFile(fileId);
      await fs.promises.mkdir(cacheDir, { recursive: true });
      const temp = `${file}.${process.pid}.${Date.now()}.part`;
      await fs.promises.writeFile(temp, buffer, { mode: 0o600 });
      await fs.promises.rename(temp, file);
      return file;
    })().finally(() => reading.delete(file)));
  }
  return reading.get(file);
}

/** A replaced or removed PDF goes to Drive's bin (and out of the cache); a failure there loses nothing and is only logged. */
async function forgetDrivePdf(fileId, cacheDir = null) {
  if (fileId && cacheDir) await fs.promises.unlink(cachedPdfPath(cacheDir, fileId)).catch(() => {});
  if (!fileId || !drive.isConfigured()) return;
  await drive.trashFile(fileId).catch(error => logger.warn('an old course PDF stayed on Drive', { err: error.message }));
}

const _testing = { reset() { cache.clear(); cachedBytes = 0; ghostscript = undefined; }, setGhostscript(value) { ghostscript = Promise.resolve(value); }, confinedCommand };

module.exports = { IMAGE, squeezeImage, storeCourseImage, driveImage, squeezePdf, pdfToDrive, pdfFromDrive, forgetDrivePdf, _testing };
