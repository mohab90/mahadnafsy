'use strict';
/**
 * 18 Nov 2026, the owner: «اي عميل بيرفع صورته او صورة بطاقته تترفع علي جوجل درايف وتبقي علي
 * السيستم لينك فقط … تتاكد انها فعاله 100%». Real MariaDB, the real app over HTTP, and a local
 * stand-in for Google (tests/_fakeDrive.js) that answers the way Google does: a JWT checked
 * against the service account's own key, a folder not shared → 404, shared read-only → 403, a
 * service account on a personal Drive → storageQuotaExceeded. Runs only with DB_* (or TEST_DB_*).
 * What this cannot prove is the real Google account: «اختبار الاتصال» does that once the owner's keys are set.
 */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, signInCustomer, ensureTenant } = require('./support/http');
const { startFakeDrive, newKeyPair, FOLDER_ID, SA_EMAIL } = require('../_fakeDrive');
const { TEST_PIXEL, resetTokenCache } = require('../../lib/googleDrive');

const T = 'tenant-drivephotos-it';
// A real (tiny) JPEG and PNG: the server checks the bytes, not only the name.
const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
const PNG = `data:image/png;base64,${TEST_PIXEL.toString('base64')}`;
const DRIVE_ENV = ['GOOGLE_DRIVE_FAKE_URL', 'GOOGLE_SERVICE_ACCOUNT_EMAIL', 'GOOGLE_PRIVATE_KEY', 'GOOGLE_DRIVE_FOLDER_ID',
  'GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET', 'GOOGLE_OAUTH_REFRESH_TOKEN'];
const saved = Object.fromEntries(DRIVE_ENV.map(key => [key, process.env[key]]));

let pool; let app; let fake; let keys; let admin; let sales; let client; let other;
const OAUTH = { clientId: 'oauth-client-1.apps.googleusercontent.com', clientSecret: 'GOCSPX-fake-secret', refreshToken: '1//fake-refresh-token' };

function useServiceAccount(pem = keys.pem) {
  for (const key of DRIVE_ENV) delete process.env[key];
  Object.assign(process.env, {
    GOOGLE_DRIVE_FAKE_URL: fake.url, GOOGLE_SERVICE_ACCOUNT_EMAIL: SA_EMAIL,
    GOOGLE_PRIVATE_KEY: pem.replace(/\n/g, '\\n'), GOOGLE_DRIVE_FOLDER_ID: FOLDER_ID,
  });
  resetTokenCache();
}
function useOAuth(refreshToken = OAUTH.refreshToken) {
  for (const key of DRIVE_ENV) delete process.env[key];
  Object.assign(process.env, {
    GOOGLE_DRIVE_FAKE_URL: fake.url, GOOGLE_OAUTH_CLIENT_ID: OAUTH.clientId, GOOGLE_OAUTH_CLIENT_SECRET: OAUTH.clientSecret,
    GOOGLE_OAUTH_REFRESH_TOKEN: refreshToken, GOOGLE_DRIVE_FOLDER_ID: FOLDER_ID,
  });
  resetTokenCache();
}
function noDrive() { for (const key of DRIVE_ENV) delete process.env[key]; resetTokenCache(); }
const row = async id => (await pool.query('SELECT personal_photo_url, id_photo_url FROM subscribers WHERE tenant_id=? AND id=?', [T, id]))[0][0];

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  keys = newKeyPair();
  fake = await startFakeDrive({ serviceAccount: { email: SA_EMAIL, publicKey: keys.publicKey }, oauth: OAUTH });
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-dp-admin', role: 'ADMIN', name: 'مدير الدرايف' });
  sales = await signInStaff(pool, app, { tenantId: T, id: 'st-dp-sales', role: 'SALES', name: 'سيلز الدرايف' });
  client = await signInCustomer(pool, app, { tenantId: T, id: 'sub-dp-1', name: 'عميلة الصور', phone: '01077770001' });
  other = await signInCustomer(pool, app, { tenantId: T, id: 'sub-dp-2', name: 'عميل تاني', phone: '01077770002' });
});
beforeEach(() => {
  if (!ENABLED) return;
  Object.assign(fake.state.folder, { shared: true, role: 'writer', personal: false, sharedDrive: true });
  fake.state.driveFull = false;
  fake.state.apiDisabled = false;
  useServiceAccount();
});
after(async () => {
  if (!ENABLED) return;
  for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  resetTokenCache();
  if (app) await app.close();
  if (fake) await fake.close();
  await pool.end().catch(() => {});
});

test('a client uploads their photo from the site: it lands in the Drive folder and the row keeps only its link', { skip }, async () => {
  const res = await app.call('POST', '/api/me/photos', { session: client, body: { kind: 'personal', dataUrl: PNG } });
  assert.equal(res.status, 200, res.text);
  const stored = await row('sub-dp-1');
  assert.match(stored.personal_photo_url, /^https:\/\/drive\.google\.com\/file\/d\/1Fk[0-9a-f]+\/view/);
  const id = /\/d\/([^/]+)\//.exec(stored.personal_photo_url)[1];
  const file = fake.files.get(id);
  assert.ok(file, 'the file is in Drive');
  assert.equal(file.parent, FOLDER_ID);
  assert.ok(file.data.equals(TEST_PIXEL), 'the same bytes the client sent');
  assert.match(file.name, /^صورة-شخصية-/);
  // The client is told it is on file, never handed the link.
  const mine = await app.call('GET', '/api/me/photos', { session: client });
  assert.deepEqual(mine.body, { driveOn: true, personal: true, id: false, qualification: false });
  // The desk opens it by its link.
  const desk = await app.call('GET', '/api/admin/subscribers/sub-dp-1/photos', { session: admin });
  assert.equal(desk.status, 200, desk.text);
  assert.equal(desk.body.personal, stored.personal_photo_url);
  const [[logged]] = await pool.query("SELECT label FROM activity_logs WHERE tenant_id=? AND entity_id='sub-dp-1' AND action='client_photo' LIMIT 1", [T]);
  assert.match(logged.label, /من العميل على الموقع/);
});

test('the identity card too, and the desk can upload one onto the client file', { skip }, async () => {
  const mine = await app.call('POST', '/api/me/photos', { session: client, body: { kind: 'id', dataUrl: JPEG } });
  assert.equal(mine.status, 200, mine.text);
  assert.match((await row('sub-dp-1')).id_photo_url, /^https:\/\/drive\.google\.com\/file\/d\//);
  const desk = await app.call('POST', '/api/admin/subscribers/sub-dp-2/photos', { session: admin, body: { kind: 'id', dataUrl: PNG } });
  assert.equal(desk.status, 200, desk.text);
  assert.equal((await row('sub-dp-2')).id_photo_url, desk.body.url);
});

test('the qualification (28 Nov 2026) goes to Drive the same way: from the site, from the desk, and the client is told it is on file', { skip }, async () => {
  const mine = await app.call('POST', '/api/me/photos', { session: client, body: { kind: 'qualification', dataUrl: JPEG } });
  assert.equal(mine.status, 200, mine.text);
  const [[saved]] = await pool.query('SELECT qualification_photo_url FROM subscribers WHERE tenant_id=? AND id=?', [T, 'sub-dp-1']);
  assert.match(saved.qualification_photo_url, /^https:\/\/drive\.google\.com\/file\/d\//);
  const onFile = await app.call('GET', '/api/me/photos', { session: client });
  assert.equal(onFile.body.qualification, true);
  const desk = await app.call('POST', '/api/admin/subscribers/sub-dp-2/photos', { session: admin, body: { kind: 'qualification', dataUrl: PNG } });
  assert.equal(desk.status, 200, desk.text);
  const links = await app.call('GET', '/api/admin/subscribers/sub-dp-2/photos', { session: admin });
  assert.equal(links.body.qualification, desk.body.url);
});

test('29 Nov 2026: the desk opens a picture through the system — the bytes from Drive, never cached — and only for a client in its scope', { skip }, async () => {
  const res = await fetch(app.base + '/api/admin/subscribers/sub-dp-1/photos/personal/view', { headers: { Cookie: admin.cookie, 'X-Tenant-Id': T } });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'private, no-store');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(Buffer.from(await res.arrayBuffer()).equals(TEST_PIXEL), 'the same bytes the client sent');
  const none = await app.call('GET', '/api/admin/subscribers/sub-dp-2/photos/personal/view', { session: admin });
  assert.equal(none.status, 404, none.text);
  assert.equal(none.body.code, 'PHOTO_NOT_ON_FILE');
  const badKind = await app.call('GET', '/api/admin/subscribers/sub-dp-1/photos/receipt/view', { session: admin });
  assert.equal(badKind.status, 400);
  const outsider = await app.call('GET', '/api/admin/subscribers/sub-dp-1/photos/personal/view', { session: client });
  assert.ok([401, 403].includes(outsider.status), 'a client cannot read it');
});

test('a client cannot upload onto someone else\'s record', { skip }, async () => {
  const before = await row('sub-dp-2');
  const res = await app.call('POST', '/api/me/photos', { session: client, body: { kind: 'personal', dataUrl: PNG, subscriberId: 'sub-dp-2' } });
  assert.equal(res.status, 403, res.text);
  assert.equal(res.body.code, 'NOT_YOUR_RECORD');
  assert.deepEqual(await row('sub-dp-2'), before, 'the other client is untouched');
  // And the desk's own route is not a client's.
  const desk = await app.call('POST', '/api/admin/subscribers/sub-dp-2/photos', { session: client, body: { kind: 'personal', dataUrl: PNG } });
  assert.ok([401, 403].includes(desk.status), desk.text);
  assert.deepEqual(await row('sub-dp-2'), before);
});

test('a non-image, or a wrong kind, is refused before anything reaches Drive', { skip }, async () => {
  const uploads = fake.calls.filter(call => call.path.startsWith('/upload')).length;
  const html = await app.call('POST', '/api/me/photos', { session: other, body: { kind: 'personal', dataUrl: 'data:image/png;base64,PGh0bWw+PC9odG1sPg==' } });
  assert.equal(html.status, 400, html.text);
  assert.equal(html.body.code, 'PHOTO_INVALID');
  const kind = await app.call('POST', '/api/me/photos', { session: other, body: { kind: 'passport', dataUrl: PNG } });
  assert.equal(kind.status, 400, kind.text);
  assert.equal(fake.calls.filter(call => call.path.startsWith('/upload')).length, uploads);
});

test('Drive not set up: the client is told plainly, nothing is kept in the system', { skip }, async () => {
  noDrive();
  const before = await row('sub-dp-2');
  const status = await app.call('GET', '/api/me/photos', { session: other });
  assert.equal(status.body.driveOn, false);
  const res = await app.call('POST', '/api/me/photos', { session: other, body: { kind: 'personal', dataUrl: PNG } });
  assert.equal(res.status, 503, res.text);
  assert.match(res.body.error, /مش متاح/);
  assert.deepEqual(await row('sub-dp-2'), before);
  const test = await app.call('POST', '/api/admin/drive/test', { session: admin, body: {} });
  assert.equal(test.body.ok, false);
  assert.equal(test.body.steps[0].key, 'config');
  assert.match(test.body.steps[0].message, /مش متفعّل/);
});

test('«اختبار الاتصال» works end to end: token, folder, upload, read back, bin', { skip }, async () => {
  const res = await app.call('POST', '/api/admin/drive/test', { session: admin, body: {} });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.ok, true, JSON.stringify(res.body));
  assert.deepEqual(res.body.steps.map(step => step.key), ['config', 'token', 'folder', 'upload', 'read', 'cleanup']);
  assert.equal(res.body.folder.sharedDrive, true);
  const testFile = [...fake.files.values()].find(file => /^اختبار-الاتصال-/.test(file.name));
  assert.ok(testFile, 'the 1-pixel picture was uploaded');
  assert.equal(testFile.trashed, true, 'and put in the bin');
  const settings = await app.call('GET', '/api/admin/drive/settings', { session: admin });
  assert.deepEqual(settings.body, { configured: true, mode: 'service_account', account: SA_EMAIL, folderId: FOLDER_ID, missing: [] });
  assert.doesNotMatch(settings.text, /PRIVATE KEY/);
});

test('a folder not shared with the service account: the test names the account to share with; the client upload stores nothing', { skip }, async () => {
  fake.state.folder.shared = false;
  const res = await app.call('POST', '/api/admin/drive/test', { session: admin, body: {} });
  assert.equal(res.body.ok, false);
  const failed = res.body.steps.find(step => !step.ok);
  assert.equal(failed.key, 'folder');
  assert.match(failed.message, /مش متشارك مع حساب الخدمة/);
  assert.ok(failed.message.includes(SA_EMAIL));
  const before = await row('sub-dp-2');
  const upload = await app.call('POST', '/api/me/photos', { session: other, body: { kind: 'personal', dataUrl: PNG } });
  assert.equal(upload.status, 502, upload.text);
  assert.match(upload.body.error, /معرفناش نحفظ صورتك/);
  assert.deepEqual(await row('sub-dp-2'), before);
  // The desk is told the reason itself.
  const desk = await app.call('POST', '/api/admin/drive/photo', { session: admin, body: { kind: 'personal', dataUrl: PNG } });
  assert.equal(desk.status, 502);
  assert.match(desk.body.error, /مش متشارك/);
});

test('a folder shared as viewer only: told to make it «محرر»', { skip }, async () => {
  fake.state.folder.role = 'reader';
  const res = await app.call('POST', '/api/admin/drive/test', { session: admin, body: {} });
  const failed = res.body.steps.find(step => !step.ok);
  assert.equal(failed.key, 'folder');
  assert.match(failed.message, /«عرض» بس/);
  assert.match(failed.message, /محرر/);
});

test('a wrong key: Google refuses the service account and the test says to make a new key', { skip }, async () => {
  useServiceAccount(newKeyPair().pem);
  const res = await app.call('POST', '/api/admin/drive/test', { session: admin, body: {} });
  const failed = res.body.steps.find(step => !step.ok);
  assert.equal(failed.key, 'token');
  assert.match(failed.message, /رفض مفتاح حساب الخدمة/);
  const upload = await app.call('POST', '/api/admin/drive/photo', { session: admin, body: { kind: 'id', dataUrl: PNG } });
  assert.equal(upload.status, 502);
  assert.match(upload.body.error, /مفتاح/);
  // A key that is not a key at all is said so before Google is asked.
  useServiceAccount('-----BEGIN PRIVATE KEY-----\nnot-a-key\n-----END PRIVATE KEY-----');
  const broken = await app.call('POST', '/api/admin/drive/test', { session: admin, body: {} });
  assert.match(broken.body.steps.find(step => !step.ok).message, /مش مكتوب صح/);
});

test('a service account into a personal Drive: storageQuotaExceeded is explained with the way out', { skip }, async () => {
  Object.assign(fake.state.folder, { personal: true, sharedDrive: false });
  const res = await app.call('POST', '/api/admin/drive/test', { session: admin, body: {} });
  const failed = res.body.steps.find(step => !step.ok);
  assert.equal(failed.key, 'upload');
  assert.match(failed.message, /مالوش مساحة تخزين/);
  assert.match(failed.message, /Shared Drive/);
  const desk = await app.call('POST', '/api/admin/subscribers/sub-dp-2/photos', { session: admin, body: { kind: 'personal', dataUrl: PNG } });
  assert.equal(desk.status, 502);
  assert.match(desk.body.error, /Shared Drive/);
});

test('a full Drive (quota exceeded) on the institute\'s own account is said as such', { skip }, async () => {
  useOAuth();
  fake.state.driveFull = true;
  const res = await app.call('POST', '/api/admin/drive/test', { session: admin, body: {} });
  const failed = res.body.steps.find(step => !step.ok);
  assert.equal(failed.key, 'upload');
  assert.match(failed.message, /مساحة جوجل درايف خلصت/);
});

test('the institute\'s own Google account (refresh token) uploads; a revoked token is said so', { skip }, async () => {
  useOAuth();
  const ok = await app.call('POST', '/api/admin/drive/test', { session: admin, body: {} });
  assert.equal(ok.body.ok, true, JSON.stringify(ok.body));
  assert.equal(ok.body.mode, 'oauth');
  const upload = await app.call('POST', '/api/me/photos', { session: other, body: { kind: 'personal', dataUrl: PNG } });
  assert.equal(upload.status, 200, upload.text);
  useOAuth('1//revoked');
  const revoked = await app.call('POST', '/api/admin/drive/test', { session: admin, body: {} });
  assert.match(revoked.body.steps.find(step => !step.ok).message, /اتلغى أو انتهى/);
});

test('the Drive API switched off in the project is said so', { skip }, async () => {
  fake.state.apiDisabled = true;
  const res = await app.call('POST', '/api/admin/drive/test', { session: admin, body: {} });
  assert.match(res.body.steps.find(step => !step.ok).message, /Google Drive API/);
});

test('the move tool: a dry run writes nothing; --apply puts a kept-inline transfer screenshot on Drive and keeps only the link', { skip }, async () => {
  const { execFile } = require('node:child_process');
  const path = require('node:path');
  const os = require('node:os');
  await pool.query(
    `INSERT INTO payment_proofs (id, tenant_id, subscriber_id, amount, currency, payment_method, proof_image, status)
     VALUES ('pp-dp-inline', ?, 'sub-dp-2', 500, 'EGP', 'instapay', ?, 'APPROVED')`, [T, PNG]);
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, currency, payment_type, payment_method, transaction_id, status, date)
     VALUES ('pay-dp-inline', ?, 'sub-dp-2', 500, 'EGP', 'COURSE', 'instapay', 'pp-dp-inline', 'paid', CURDATE())`, [T]);
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'move-photos-'));
  const run = extra => new Promise(resolve => execFile(process.execPath,
    [path.join(__dirname, '../../tools/move-inline-photos-to-drive.cjs'), T, ...extra],
    { cwd, env: { ...process.env } }, (error, stdout, stderr) => resolve({ code: error ? error.code : 0, out: `${stdout}${stderr}` })));

  const dry = await run([]);
  assert.equal(dry.code, 0, dry.out);
  assert.match(dry.out, /Transfer screenshots kept in the row: 1/);
  const [[untouched]] = await pool.query("SELECT proof_image, proof_url FROM payment_proofs WHERE id='pp-dp-inline'");
  assert.equal(untouched.proof_image, PNG);
  assert.equal(untouched.proof_url, null);

  const applied = await run(['--apply']);
  assert.equal(applied.code, 0, applied.out);
  assert.match(applied.out, /Moved 1 picture/);
  const [[proof]] = await pool.query("SELECT proof_image, proof_url FROM payment_proofs WHERE id='pp-dp-inline'");
  assert.equal(proof.proof_image, null, 'the picture left the row');
  assert.match(proof.proof_url, /^https:\/\/drive\.google\.com\/file\/d\//);
  const [[payment]] = await pool.query("SELECT proof_url FROM payments WHERE id='pay-dp-inline'");
  assert.equal(payment.proof_url, proof.proof_url, 'the approved payment opens the same link');
  const file = fake.files.get(/\/d\/([^/]+)\//.exec(proof.proof_url)[1]);
  assert.ok(file.data.equals(TEST_PIXEL));
  const backup = fs.readdirSync(cwd).find(name => name.startsWith('move-inline-photos-backup-'));
  assert.ok(backup, 'the old values were backed up first');
  assert.equal(JSON.parse(fs.readFileSync(path.join(cwd, backup), 'utf8')).payment_proofs[0].proof_image, PNG);
});

test('the settings and the test are the administration\'s only', { skip }, async () => {
  assert.equal((await app.call('GET', '/api/admin/drive/settings', { session: sales })).status, 403);
  assert.equal((await app.call('POST', '/api/admin/drive/test', { session: sales, body: {} })).status, 403);
  assert.equal((await app.call('POST', '/api/admin/drive/test', { session: client, body: {} })).status, 403);
});
