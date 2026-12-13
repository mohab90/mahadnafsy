'use strict';
/**
 * 23 Nov 2026, the owner: when a sales rep, a collection officer or the Dokki desk adds that a client wants an additional certificate, the client's name in English (Latin letters, two words
 * at least) and the course's start and end dates are required — on the server as well as in the form — and the errors are in Arabic. Real MariaDB, over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-cert-details-it';
let pool; let app; let desk; let sales; let collection; let dokki;
const today = () => new Date().toISOString().slice(0, 10);
const daysFromNow = days => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('co-cd-1', ?, 'دبلومة', '', '', '', '', 'GENERAL', 'RECORDED', 3000)", [T]);
  for (const [index, id] of ['a', 'b', 'c', 'd', 'e', 'f', 'g'].entries()) {
    await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id) VALUES (?, ?, 'عميلة كاملة الاسم', ?, 'ONLINE_EGYPT', 'branch-online-egypt')", [`sub-cd-${id}`, T, `0101970003${index}`]);
    await pool.query("INSERT INTO enrollments (id, tenant_id, subscriber_id, course_id, status, access_type, enrolled_at) VALUES (UUID(), ?, ?, 'co-cd-1', 'active', 'full', NOW())", [T, `sub-cd-${id}`]);
    await pool.query("INSERT INTO course_completions (id, tenant_id, subscriber_id, course_id, certificate_code, status) VALUES (UUID(), ?, ?, 'co-cd-1', ?, 'active')", [T, `sub-cd-${id}`, `CC-CD-${id}`]);
  }
  app = await startApp(pool);
  desk = await signInStaff(pool, app, { tenantId: T, id: 'st-cd-admin', role: 'ADMIN', name: 'المدير' });
  sales = await signInStaff(pool, app, { tenantId: T, id: 'st-cd-sales', role: 'SALES', name: 'سيلز' });
  collection = await signInStaff(pool, app, { tenantId: T, id: 'st-cd-coll', role: 'COLLECTION', name: 'تحصيل' });
  dokki = await signInStaff(pool, app, { tenantId: T, id: 'st-cd-dokki', role: 'RECEPTION_DAQQI', name: 'الدقي', branchId: 'branch-daqqi' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

const ask = (session, subscriberId, body = {}) => app.call('POST', '/api/admin/certificate-requests', { session, body: { subscriberId, courseId: 'co-cd-1', type: 'INSTITUTE', nameEn: 'Mona Ali Hassan', courseStartDate: daysFromNow(-90), courseEndDate: daysFromNow(-10), ...body } });

test('a request with the English name and both dates is made, and keeps them', { skip }, async () => {
  const res = await ask(desk, 'sub-cd-a');
  assert.equal(res.status, 201, res.text);
  const [[row]] = await pool.query('SELECT name_en, course_start_date, course_end_date FROM certificate_requests WHERE id = ?', [res.body.id]);
  assert.equal(row.name_en, 'Mona Ali Hassan');
  // 13 Dec 2026, the owner: «خليه مكان واحد فقط»: the dates are the client's for the course, kept once (client_course_dates), not copied on the request.
  assert.deepEqual([row.course_start_date, row.course_end_date], [null, null], 'no second copy on the request');
  const [[kept]] = await pool.query("SELECT start_date, end_date FROM client_course_dates WHERE tenant_id = ? AND subscriber_id = 'sub-cd-a' AND item_id = 'co-cd-1'", [T]);
  assert.deepEqual([String(kept.start_date).slice(0, 10), String(kept.end_date).slice(0, 10)], [daysFromNow(-90), daysFromNow(-10)]);
});

// 13 Dec 2026, the owner: «عادي يطلبها قبل ما يبدا مفيهاش مشكله» — asking before the course starts is fine; the request only waits to go to the authority.
test('a certificate is asked for before its course starts, and keeps the dates', { skip }, async () => {
  const res = await ask(desk, 'sub-cd-g', { courseStartDate: daysFromNow(5), courseEndDate: daysFromNow(60) });
  assert.equal(res.status, 201, res.text);
  const [[kept]] = await pool.query("SELECT start_date FROM client_course_dates WHERE tenant_id = ? AND subscriber_id = 'sub-cd-g' AND item_id = 'co-cd-1'", [T]);
  assert.equal(String(kept.start_date).slice(0, 10), daysFromNow(5));
});

test('without the English name, the start date or the end date the server refuses, in Arabic, and writes nothing', { skip }, async () => {
  const cases = [
    [{ nameEn: '' }, 'ENGLISH_NAME_REQUIRED', /بالإنجليزي/],
    [{ nameEn: 'Mona' }, 'ENGLISH_NAME_INVALID', /اسمين/],
    [{ nameEn: 'منى علي' }, 'ENGLISH_NAME_INVALID', /إنجليزي/],
    [{ courseStartDate: '' }, 'COURSE_START_REQUIRED', /بداية الكورس/],
    [{ courseEndDate: '' }, 'COURSE_END_REQUIRED', /نهاية الكورس/],
    [{ courseStartDate: daysFromNow(-5), courseEndDate: daysFromNow(-30) }, 'COURSE_END_BEFORE_START', /بعد بدايته/],
    [{ courseEndDate: daysFromNow(900) }, 'COURSE_END_TOO_FAR', /بعيد/],
    [{ courseStartDate: '2026-02-30' }, 'COURSE_START_INVALID', /مش صحيح/],
  ];
  for (const [change, code, message] of cases) {
    const res = await ask(desk, 'sub-cd-b', change);
    assert.equal(res.status, 400, `${code}: ${res.text}`);
    assert.equal(res.body.code, code);
    assert.match(res.body.error, message);
  }
  const [[count]] = await pool.query("SELECT COUNT(*) AS n FROM certificate_requests WHERE tenant_id = ? AND subscriber_id = 'sub-cd-b'", [T]);
  assert.equal(Number(count.n), 0);
});

test('a sales rep, a collection officer and the Dokki desk are held to the same details', { skip }, async () => {
  for (const [session, id] of [[sales, 'sub-cd-c'], [collection, 'sub-cd-d'], [dokki, 'sub-cd-e']]) {
    const res = await ask(session, id, { nameEn: 'Mona' });
    assert.notEqual(res.status, 201, 'an English name of one word is never accepted');
    assert.ok([400, 403].includes(res.status), res.text);
    if (res.status === 400) assert.equal(res.body.code, 'ENGLISH_NAME_INVALID');
  }
});

test('the payment that opens a certificate request carries the same details', { skip }, async () => {
  const noDates = await app.call('POST', '/api/admin/subscriber-payments', { session: desk, body: { subscriber_id: 'sub-cd-f', payment: {
    amount: 500, currency: 'EGP', paymentType: 'CERTIFICATE', certType: 'INSTITUTE', courseId: 'co-cd-1', nameEn: 'Mona Ali Hassan', paymentMethod: 'كاش', status: 'paid' } } });
  assert.equal(noDates.status, 400, noDates.text);
  assert.match(noDates.body.error, /تاريخ بداية الكورس/);
  const oneWord = await app.call('POST', '/api/admin/subscriber-payments', { session: desk, body: { subscriber_id: 'sub-cd-f', payment: {
    amount: 500, currency: 'EGP', paymentType: 'CERTIFICATE', certType: 'INSTITUTE', courseId: 'co-cd-1', nameEn: 'Mona', courseStartDate: daysFromNow(-90), courseEndDate: daysFromNow(-10), paymentMethod: 'كاش', status: 'paid' } } });
  assert.equal(oneWord.status, 400, oneWord.text);
  assert.match(oneWord.body.error, /اسمين/);
});
