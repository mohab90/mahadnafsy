'use strict';
/**
 * 6 Dec 2026, the owner: «في تفاصيل كل كورس اقدر ارفع صورة للكورس والمهم انها لازم تضغط جدا جدا وتبقي باقل حجم ممكن ... واقدر كمان ارفع نسخه pdf للمحتوي ,,, بس الpdf
 * والصور تروح للسيرفر الخارجي اللي هو جوجل درايف بس الاهم انها تضغط وتبقي خفيفه». Real MariaDB, the real app over HTTP and the stand-in for Google (tests/_fakeDrive.js):
 * a course picture is squeezed under 90 KB, goes to Drive once, and the site reads it back at its own address with nobody signed in; a name Drive does not hold is not
 * looked for there; a PDF over Google's multipart limit goes up resumably, is handed back from Drive to whoever may open it, and leaves nothing on this disk; replacing
 * it sends the old one to Drive's bin. Runs only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
process.env.COURSE_DOCUMENT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'course-docs-drive-'));
const { startApp, signInStaff, ensureTenant } = require('./support/http');
const { startFakeDrive } = require('../_fakeDrive');
const { resetTokenCache } = require('../../lib/googleDrive');

const T = 'tenant-default';
const DRIVE_ENV = ['GOOGLE_DRIVE_FAKE_URL', 'GOOGLE_SERVICE_ACCOUNT_EMAIL', 'GOOGLE_PRIVATE_KEY', 'GOOGLE_DRIVE_FOLDER_ID',
  'GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET', 'GOOGLE_OAUTH_REFRESH_TOKEN'];
const saved = Object.fromEntries(DRIVE_ENV.map(key => [key, process.env[key]]));
const OAUTH = { clientId: 'oauth-cm.apps.googleusercontent.com', clientSecret: 'GOCSPX-cm', refreshToken: '1//cm-refresh' };
let pool; let app; let fake; let admin; let media; let router; let docs;

// A 2400×1600 photo-like picture — light and shade with a camera's grain — at a phone's JPEG quality: well over a megabyte.
async function bigPhoto() {
  const sharp = require('sharp');
  const width = 2400; const height = 1600;
  const raw = Buffer.alloc(width * height * 3);
  let seed = 7;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const grain = (seed % 25) - 12;
      const at = (y * width + x) * 3;
      raw[at] = Math.max(0, Math.min(255, 128 + 100 * Math.sin(x / 180) + grain));
      raw[at + 1] = Math.max(0, Math.min(255, 128 + 90 * Math.cos(y / 140) + grain));
      raw[at + 2] = Math.max(0, Math.min(255, 128 + 80 * Math.sin((x + y) / 260) + grain));
    }
  }
  const jpeg = await sharp(raw, { raw: { width, height, channels: 3 } }).jpeg({ quality: 92 }).toBuffer();
  return `data:image/jpeg;base64,${jpeg.toString('base64')}`;
}
// A PDF over Google's 5 MB multipart limit.
const bigPdf = tag => Buffer.concat([Buffer.from(`%PDF-1.4\n% ${tag}\n`), Buffer.alloc(5 * 1024 * 1024, 0x41), Buffer.from('\n%%EOF\n')]);

async function uploadPdf(tier, bytes) {
  const tempPath = path.join(docs.TEMP_DIR, `t-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  fs.mkdirSync(docs.TEMP_DIR, { recursive: true });
  fs.writeFileSync(tempPath, bytes);
  const req = { params: { id: 'cm-course', tier }, body: { title: 'المحتوى' }, file: { path: tempPath, originalname: 'محتوى.pdf' }, tenantId: T, user: { uid: 'st-cm-admin' }, ip: '1', headers: {}, get: () => undefined };
  const res = { statusCode: 200, body: undefined, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await router.afterUpload(req, res);
  return res;
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  fake = await startFakeDrive({ oauth: OAUTH, folder: { personal: true, sharedDrive: false } });
  for (const key of DRIVE_ENV) delete process.env[key];
  Object.assign(process.env, {
    GOOGLE_DRIVE_FAKE_URL: fake.url, GOOGLE_OAUTH_CLIENT_ID: OAUTH.clientId, GOOGLE_OAUTH_CLIENT_SECRET: OAUTH.clientSecret,
    GOOGLE_OAUTH_REFRESH_TOKEN: OAUTH.refreshToken, GOOGLE_DRIVE_FOLDER_ID: fake.state.folder.id,
  });
  resetTokenCache();
  media = require('../../lib/courseMediaDrive');
  media._testing.reset();
  media._testing.setGhostscript(null);
  router = require('../../routes/course-documents');
  docs = require('../../lib/courseDocuments');
  await ensureTenant(pool, T);
  await pool.query("DELETE FROM course_documents WHERE course_id='cm-course'");
  await pool.query("DELETE FROM courses WHERE id='cm-course'");
  await pool.query(`INSERT INTO courses (id, tenant_id, slug, title, description, short_description, instructor, thumbnail, category, type, price_egp, is_published)
    VALUES ('cm-course', ?, 'cm-course-it', 'كورس الدرايف', '', '', '', '', 'GENERAL', 'RECORDED', 0, 1)`, [T]);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-cm-admin', role: 'ADMIN', name: 'مدير' });
});
after(async () => {
  if (!ENABLED) return;
  await pool.query("DELETE FROM course_documents WHERE course_id='cm-course'").catch(() => {});
  await pool.query("DELETE FROM courses WHERE id='cm-course'").catch(() => {});
  await app?.close(); await fake?.close();
  for (const key of DRIVE_ENV) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; }
  resetTokenCache();
  await pool.end().catch(() => {});
  fs.rmSync(process.env.COURSE_DOCUMENT_DIR, { recursive: true, force: true });
});

test('a course picture is squeezed under 90 KB, kept on Drive once, and shown by the site from there', { skip }, async () => {
  const dataUrl = await bigPhoto();
  const res = await app.call('POST', '/api/admin/media/course-images', { session: admin, body: { dataUrl } });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.onDrive, true);
  assert.ok(res.body.size <= 90 * 1024, `squeezed to ${res.body.size} bytes`);
  assert.ok(res.body.originalSize > res.body.size * 3, `${res.body.originalSize} → ${res.body.size}`);
  assert.match(res.body.url, /^\/api\/media\/tenant-default\/[a-f0-9]{24}\.webp$/);
  const onDrive = [...fake.files.values()].filter(file => /course-picture-/.test(file.name));
  assert.equal(onDrive.length, 1);
  assert.ok(!fs.existsSync(path.join(require('../../lib/mediaImages').ROOT, 'tenant-default', res.body.url.split('/').pop())), 'nothing written on this disk');

  media._testing.reset(); media._testing.setGhostscript(null);
  const shown = await fetch(`${app.base}${res.body.url}`);
  assert.equal(shown.status, 200);
  assert.equal(shown.headers.get('content-type'), 'image/webp');
  assert.match(shown.headers.get('cache-control'), /immutable/);
  assert.deepEqual(Buffer.from(await shown.arrayBuffer()), onDrive[0].data);

  const again = await app.call('POST', '/api/admin/media/course-images', { session: admin, body: { dataUrl } });
  assert.equal(again.body.url, res.body.url);
  assert.equal([...fake.files.values()].filter(file => /course-picture-/.test(file.name)).length, 1, 'the same picture twice is one file');
});

test('a lecturer\'s photo (7 Dec 2026) is squeezed to a portrait of about 40 KB and kept on Drive the same way', { skip }, async () => {
  const res = await app.call('POST', '/api/admin/media/course-images', { session: admin, body: { dataUrl: await bigPhoto(), kind: 'photo' } });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.onDrive, true);
  assert.ok(res.body.size <= 40 * 1024, `squeezed to ${res.body.size} bytes`);
  const sharp = require('sharp');
  const file = [...fake.files.values()].find(item => /^lecturer-photo-/.test(item.name));
  assert.ok(file, 'on Drive, named as a lecturer\'s photo');
  const { width, height } = await sharp(file.data).metadata();
  assert.ok(Math.max(width, height) <= 600, `${width}×${height}`);
});

test('a picture name Drive does not hold is not looked for there', { skip }, async () => {
  const calls = fake.calls.length;
  const res = await fetch(`${app.base}/api/media/tenant-default/${'0'.repeat(24)}.webp`);
  assert.equal(res.status, 404);
  assert.equal(fake.calls.filter(call => call.path.startsWith('/drive/')).length, fake.calls.slice(0, calls).filter(call => call.path.startsWith('/drive/')).length);
});

test('only the course desk uploads a course picture', { skip }, async () => {
  const sales = await signInStaff(pool, app, { tenantId: T, id: 'st-cm-sales', role: 'SALES', name: 'سيلز' });
  const res = await app.call('POST', '/api/admin/media/course-images', { session: sales, body: { dataUrl: 'data:image/png;base64,AAAA' } });
  assert.equal(res.status, 403);
});

test('a course PDF over 5 MB goes to Drive resumably, opens from there, and replacing it bins the old one', { skip }, async () => {
  const first = await uploadPdf('FREE', bigPdf('one'));
  assert.equal(first.statusCode, 200, JSON.stringify(first.body));
  assert.equal(first.body.document.onDrive, true);
  const [[row]] = await pool.query("SELECT drive_file_id, stored_name FROM course_documents WHERE course_id='cm-course' AND tier='FREE'");
  assert.ok(row.drive_file_id);
  assert.ok(fake.calls.some(call => call.method === 'PUT' && call.path === '/upload/drive/v3/files'), 'sent resumably');
  assert.ok(!fs.existsSync(docs.filePathOf({ ...row, tenant_id: T, course_id: 'cm-course' })), 'not kept on this disk');

  const opened = await fetch(`${app.base}/api/courses/cm-course/documents/FREE/file`, { headers: { 'X-Tenant-Id': T } });
  assert.equal(opened.status, 200);
  assert.deepEqual(Buffer.from(await opened.arrayBuffer()), bigPdf('one'));
  const reads = () => fake.calls.filter(call => call.method === 'GET' && call.path === `/drive/v3/files/${row.drive_file_id}`).length;
  const readsBefore = reads();
  assert.ok(readsBefore >= 1, 'the first open read it from Drive');
  const twice = await Promise.all([1, 2, 3].map(() => fetch(`${app.base}/api/courses/cm-course/documents/FREE/file`, { headers: { 'X-Tenant-Id': T } })));
  for (const again of twice) assert.deepEqual(Buffer.from(await again.arrayBuffer()), bigPdf('one'));
  assert.equal(reads(), readsBefore, 'read from Drive once, then from the documents\' cache');

  const second = await uploadPdf('FREE', bigPdf('two'));
  assert.equal(second.statusCode, 200);
  assert.equal(fake.files.get(row.drive_file_id).trashed, true, 'the old one is in Drive\'s bin');
  const reopened = await fetch(`${app.base}/api/courses/cm-course/documents/FREE/file`, { headers: { 'X-Tenant-Id': T } });
  assert.deepEqual(Buffer.from(await reopened.arrayBuffer()), bigPdf('two'));
});
