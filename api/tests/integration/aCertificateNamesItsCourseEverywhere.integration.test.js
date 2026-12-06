'use strict';
/**
 * 1 Dec 2026, the owner: «اسم الكورس اللى محجوز عليه الشهاده مش بيظهر في حساب العميل» and «دفعات بتتسجل مش بتظهر في حساب الشهاده». A certificate of a course, of a track,
 * and one whose course only its payment names read one name on the client's page, the desk, the payment dialog and the client's own account, and money recorded on it
 * that the accounts have not confirmed shows beside what is paid. Over HTTP, real MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, signInCustomer, ensureTenant } = require('./support/http');
const T = 'tenant-cert-name-it'; const SUB = 'sub-cn';
let pool; let app; let admin; let customer;
const one = async (sql, params = []) => (await pool.query(sql, params))[0][0];
const request = (id, type, courseId, bundleId) => pool.query(
  `INSERT INTO certificate_requests (id, certificate_code, subscriber_id, course_id, bundle_id, type, status, price, paid_amount, currency, tenant_id, requested_at)
   VALUES (?, ?, ?, ?, ?, ?, 'PRICED', 800, 0, 'EGP', ?, NOW())`, [id, `CODE-${id}`, SUB, courseId, bundleId, type, T]);
const payment = (id, requestId, courseId, status = 'paid', amount = 100) => pool.query(
  `INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, amount_egp, currency, payment_type, payment_method, status, date, certificate_request_id)
   VALUES (?, ?, ?, ?, ?, ?, 'EGP', 'CERTIFICATE', 'كاش', ?, NOW(), ?)`, [id, T, SUB, courseId, amount, amount, status, requestId]);
const NAMES = { 'cr-cn-c': 'علم النفس', 'cr-cn-b': 'مسار الإرشاد', 'cr-cn-p': 'علم النفس' };
const pick = (rows, key = 'courseTitle') => Object.fromEntries(rows.map(row => [row.id, row[key]]));

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query("INSERT INTO courses (id, tenant_id, title, title_ar, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('co-cn', ?, 'Psychology', 'علم النفس', '', '', '', '', 'GENERAL', 'RECORDED', 1000)", [T]);
  await pool.query("INSERT INTO bundles (id, tenant_id, title, description, price_egp) VALUES ('bu-cn', ?, 'مسار الإرشاد', '', 2000)", [T]);
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-cn', role: 'ADMIN' });
  customer = await signInCustomer(pool, app, { tenantId: T, id: SUB, name: 'عميلة', phone: '01066644001' });
  await pool.query("UPDATE subscribers SET branch='ONLINE_EGYPT', branch_id='branch-online-egypt', name_en='HANA ALI', national_id='29001011234567' WHERE id=?", [SUB]);
  await request('cr-cn-c', 'AIN_SHAMS', 'co-cn', null);
  await request('cr-cn-b', 'AIN_SHAMS', null, 'bu-cn');
  await request('cr-cn-p', 'NATIONAL_COUNCIL', null, null);
  await payment('p-cn-p', 'cr-cn-p', 'co-cn');
  await payment('p-cn-c', 'cr-cn-c', null, 'pending', 300);
  await pool.query("INSERT INTO client_course_dates (tenant_id, subscriber_id, item_id, start_date, end_date) VALUES (?, ?, 'bu-cn', '2026-01-05', '2026-03-05')", [T, SUB]);
});
after(async () => { if (!ENABLED) return; if (app) await app.close(); await pool.end().catch(() => {}); });

test('the client\'s page names the course or track of each certificate, its dates, the client\'s id, and what waits for the accounts', { skip }, async () => {
  const rows = (await require('../../lib/clientView').loadCertificateRequests(T, [SUB]))[SUB];
  assert.deepEqual(pick(rows), NAMES);
  const of = id => rows.find(row => row.id === id);
  assert.equal(of('cr-cn-b').bundleId, 'bu-cn');
  assert.deepEqual([of('cr-cn-b').courseStartDate, of('cr-cn-b').courseEndDate], ['2026-01-05', '2026-03-05']);
  assert.equal(of('cr-cn-b').idNumber, '29001011234567');
  assert.equal(of('cr-cn-b').nameEn, 'HANA ALI');
  assert.deepEqual([of('cr-cn-c').paidAmount, of('cr-cn-c').pendingAmount], [0, 300], 'recorded, not confirmed: not paid, and not nothing');
  assert.equal('pendingAmount' in of('cr-cn-b'), false);
});

test('the desk, the payment dialog, the shipping sheet and the client\'s own account read the same name', { skip }, async () => {
  const desk = await app.call('GET', `/api/admin/certificate-requests?subscriber_id=${SUB}`, { session: admin });
  assert.deepEqual(pick(desk.body), NAMES, desk.text);
  assert.deepEqual(pick(desk.body, 'pending'), { 'cr-cn-c': 300, 'cr-cn-b': 0, 'cr-cn-p': 0 });
  const money = await require('../../lib/clientMoney').clientMoney(pool, { tenantId: T, subscriberId: SUB });
  assert.deepEqual(pick(money.certificates, 'title'), NAMES);
  assert.deepEqual(pick(money.certificates, 'pending'), { 'cr-cn-c': 300, 'cr-cn-b': 0, 'cr-cn-p': 0 });
  const mine = await app.call('GET', '/api/me/subscriber', { session: customer });
  assert.deepEqual(pick(mine.body.extraCertificateRequests), NAMES, mine.text);
  const found = await app.call('GET', `/api/admin/certificate-requests?page=1&q=${encodeURIComponent('الإرشاد')}`, { session: admin });
  assert.deepEqual(found.body.rows.map(row => row.id), ['cr-cn-b'], 'and the desk finds a track\'s certificate by the track\'s name');
});

test('a payment made on the request alone is named by the request', { skip }, async () => {
  const rows = (await require('../../lib/clientView').loadPayments(T, [SUB]))[SUB];
  assert.equal(rows.find(row => row.id === 'p-cn-c').itemTitle, 'علم النفس');
});

test('editing a track\'s certificate keeps its track, and a track can be given to one', { skip }, async () => {
  const put = (id, body) => app.call('PUT', `/api/admin/certificate-requests/${id}/details`, { session: admin, body });
  const kept = await put('cr-cn-b', { courseId: 'bu-cn', adminNote: 'ملاحظة' });
  assert.equal(kept.status, 200, kept.text);
  assert.deepEqual(kept.body.changed, ['الملاحظات']);
  const moved = await put('cr-cn-p', { courseId: 'bu-cn' });
  assert.equal(moved.status, 200, moved.text);
  assert.deepEqual({ ...await one("SELECT course_id, bundle_id FROM certificate_requests WHERE id='cr-cn-p'") }, { course_id: null, bundle_id: 'bu-cn' });
  assert.equal((await put('cr-cn-p', { courseId: 'co-cn' })).status, 200);
  assert.deepEqual({ ...await one("SELECT course_id, bundle_id FROM certificate_requests WHERE id='cr-cn-p'") }, { course_id: 'co-cn', bundle_id: null });
  await pool.query("UPDATE certificate_requests SET course_id=NULL WHERE id='cr-cn-p'");
});

test('the work on a certificate whose course its payment names is measured on that course, as the list measures it', { skip }, async () => {
  await pool.query("UPDATE certificate_requests SET paid_amount=800 WHERE id='cr-cn-p'");
  await pool.query("INSERT INTO enrollments (id, tenant_id, subscriber_id, course_id, enrolled_at, status, access_type) VALUES ('en-cn', ?, ?, 'co-cn', NOW(), 'active', 'full')", [T, SUB]);
  await pool.query("INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, amount_egp, currency, payment_type, payment_method, status, date, course_expected) VALUES ('p-cn-course', ?, ?, 'co-cn', 1000, 1000, 'EGP', 'COURSE', 'كاش', 'paid', NOW(), 1000)", [T, SUB]);
  const move = await app.call('PATCH', '/api/admin/certificate-requests/cr-cn-p', { session: admin, body: { status: 'IN_PROGRESS' } });
  assert.notEqual(move.body?.code, 'COURSE_NOT_PAID_ENOUGH', move.text);
});

// 6 Dec 2026, R7: the owner filter listed «donia» and «donia hassan» — one person, the copy on some clients older than her name. It lists the staff list's name, once,
// and that name finds every certificate of hers.
test('the owner filter names each owner once, as the staff list does, and finds all their certificates', { skip }, async () => {
  await pool.query("INSERT INTO staff (id, tenant_id, name, email, phone, role, joined_at, is_active) VALUES ('st-cn-owner', ?, 'donia hassan', 'cn-owner@example.test', '', 'COLLECTION', CURDATE(), 1)", [T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id, assigned_cs_id, assigned_cs_name) VALUES ('sub-cn-2', ?, 'عميلة تانية', '01066644002', 'ONLINE_EGYPT', 'branch-online-egypt', 'st-cn-owner', 'donia')", [T]);
  await pool.query("UPDATE subscribers SET assigned_cs_id='st-cn-owner', assigned_cs_name='donia hassan' WHERE id=?", [SUB]);
  await pool.query(`INSERT INTO certificate_requests (id, certificate_code, subscriber_id, course_id, type, status, price, paid_amount, currency, tenant_id, requested_at)
    VALUES ('cr-cn-2', 'CODE-cr-cn-2', 'sub-cn-2', 'co-cn', 'AIN_SHAMS', 'PRICED', 800, 0, 'EGP', ?, NOW())`, [T]);
  const all = await app.call('GET', '/api/admin/certificate-requests?page=1', { session: admin });
  assert.equal(all.status, 200, all.text);
  assert.deepEqual(all.body.paging?.owners ?? all.body.owners, ['donia hassan'], 'one person, one name');
  const hers = await app.call('GET', `/api/admin/certificate-requests?page=1&owner=${encodeURIComponent('donia hassan')}`, { session: admin });
  const rows = hers.body.rows || hers.body.requests || hers.body;
  assert.ok(rows.some(row => row.id === 'cr-cn-2') && rows.some(row => row.id === 'cr-cn-c'), 'both clients\' certificates, whatever their copy says');
});
