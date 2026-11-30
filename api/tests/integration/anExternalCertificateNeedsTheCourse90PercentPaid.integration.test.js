'use strict';
/**
 * 17 Nov 2026, the owner, on the external (extra) certificate requests:
 *   · starting the work needs the client to have paid 90% of the COURSE's agreed price (course money only — the certificate fee is separate); refused otherwise;
 *   · each request shows two indicators: the course paid ✓/✗ with its percent, and the certificate fee paid ✓/✗;
 *   · an employee creating a request must give the client's English name, and the request carries its course (or track) — a payment for a track used to leave it empty,
 *     and the old ones show the course their payment names.
 * The real handlers and lib on a real MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-cert90-it';
const { completeCertificateData } = require('./support/certificateData');
let pool; let router; let certificatePayments;

async function clean() {
  for (const table of ['payments', 'certificate_requests', 'bundle_courses', 'bundles', 'courses', 'subscribers']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
}
const handler = (method, path) => router.stack.find(l => l.route?.path === path && l.route.methods[method]).route.stack.at(-1).handle;
async function call(method, path, { params = {}, body = {}, query = {} } = {}) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await handler(method, path)({ params, body, query, tenantId: T, user: { uid: 'c90-staff', email: 'c90@x.test' }, staffRecord: { id: 'c90-staff', name: 'خدمة', role: 'SUPPORT' }, isSuperAdmin: true, headers: {}, ip: '1' }, res);
  return res;
}
const coursePay = (id, subId, amount, expected) => pool.query(
  `INSERT INTO payments (id, tenant_id, subscriber_id, branch, branch_id, amount, amount_egp, currency, payment_type, course_id, course_expected, is_installment, date, status)
   VALUES (?,?,?, 'ONLINE_EGYPT', 'branch-online-egypt', ?, ?, 'EGP', 'COURSE', 'c90-course', ?, 0, NOW(), 'paid')`, [id, T, subId, amount, amount, expected]);
const request = (id, subId, { courseId = 'c90-course', status = 'PAID', price = 500, paid = 500, type = 'AIN_SHAMS' } = {}) => pool.query(
  `INSERT INTO certificate_requests (id, certificate_code, subscriber_id, course_id, type, status, price, paid_amount, currency, tenant_id, requested_at)
   VALUES (?,?,?,?,?, ?, ?, ?, 'EGP', ?, NOW())`, [id, `CODE-${id}`, subId, courseId, type, status, price, paid, T]).then(() => completeCertificateData(pool, T));
const listed = async id => (await call('get', '/api/admin/certificate-requests')).body.find(row => row.id === id);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  router = require('../../routes/certificates');
  certificatePayments = require('../../lib/certificatePayments');
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type) VALUES ('c90-course', ?, 'دبلومة الإرشاد', 'x', 'x', 'x', 'x', 'GENERAL', 'LIVE')", [T]);
  await pool.query("INSERT INTO bundles (id, tenant_id, title, description) VALUES ('c90-track', ?, 'مسار العلاج', 'x')", [T]);
  for (const id of ['a', 'b', 'c', 'd']) {
    await pool.query("INSERT INTO subscribers (id, tenant_id, name, branch, branch_id, is_active, created_at) VALUES (?,?,?, 'ONLINE_EGYPT', 'branch-online-egypt', 1, NOW())", [`c90-${id}`, T, `عميل ${id}`]);
  }
  await coursePay('c90-p-a', 'c90-a', 800, 1000);   // 80%
  await coursePay('c90-p-b', 'c90-b', 900, 1000);   // 90%
  await request('c90-r-a', 'c90-a'); await request('c90-r-b', 'c90-b');
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('work starts only at 90% of the course price: 80% is refused with the figures, 90% starts', { skip }, async () => {
  const refused = await call('patch', '/api/admin/certificate-requests/:id', { params: { id: 'c90-r-a' }, body: { status: 'in_progress' } });
  assert.equal(refused.statusCode, 409, JSON.stringify(refused.body));
  assert.equal(refused.body.code, 'COURSE_NOT_PAID_ENOUGH');
  assert.deepEqual([refused.body.coursePaid, refused.body.coursePrice, refused.body.percent], [800, 1000, 80]);
  assert.match(refused.body.error, /90%/);
  assert.equal((await pool.query("SELECT status FROM certificate_requests WHERE id='c90-r-a'"))[0][0].status, 'PAID', 'it did not start');

  const started = await call('patch', '/api/admin/certificate-requests/:id', { params: { id: 'c90-r-b' }, body: { status: 'in_progress' } });
  assert.equal(started.statusCode, 200, JSON.stringify(started.body));
  assert.equal((await pool.query("SELECT status FROM certificate_requests WHERE id='c90-r-b'"))[0][0].status, 'IN_PROGRESS');
});

test('each request carries two indicators: the course paid ✓/✗ with its percent, and the certificate fee paid ✓/✗', { skip }, async () => {
  const a = await listed('c90-r-a');
  assert.deepEqual([a.coursePaid.met, a.coursePaid.percent, a.coursePaid.paid, a.coursePaid.price], [false, 80, 800, 1000]);
  assert.equal(a.feePaid, true, 'the 500 certificate fee is in');
  const b = await listed('c90-r-b');
  assert.deepEqual([b.coursePaid.met, b.coursePaid.percent], [true, 90]);
  await request('c90-r-unpaid', 'c90-a', { status: 'PRICED', price: 500, paid: 100, type: 'BOARD' });
  const unpaid = await listed('c90-r-unpaid');
  assert.equal(unpaid.feePaid, false);
  assert.equal(unpaid.coursePaid.percent, 80, 'the certificate fee never counts as course money');
});

test('a new request by an employee needs the client\'s English name and the course; with them it carries both', { skip }, async () => {
  const payment = (extra = {}) => ({ id: `c90-pay-${Math.random().toString(36).slice(2, 7)}`, subscriber_id: 'c90-c', amount: 300, currency: 'EGP', date: new Date(), cert_type: 'AIN_SHAMS', price: 300, course_start_date: '2026-01-01', course_end_date: '2026-02-01', ...extra });
  const apply = (extra, options = { requireDetails: true }) => certificatePayments.applyCertificatePayment({ ...payment(extra), certificate_request_id: `c90-new-${Math.random().toString(36).slice(2, 7)}` }, pool, T, options);

  await assert.rejects(apply({ course_id: 'c90-course' }), error => error.code === 'ENGLISH_NAME_REQUIRED' && /بالإنجليزي/.test(error.message), 'no English name anywhere');
  await assert.rejects(apply({ name_en: 'Mona Ali Hassan' }), error => error.code === 'CERTIFICATE_COURSE_REQUIRED', 'no course');
  await assert.rejects(apply({ course_id: 'c90-course', name_en: 'منى علي' }), error => error.code === 'ENGLISH_NAME_REQUIRED', 'Arabic letters are not an English name');

  const viaTrack = await apply({ bundle_id: 'c90-track', name_en: 'Mona Ali Hassan' });
  const row = (await pool.query('SELECT course_id, bundle_id, name_en FROM certificate_requests WHERE id=?', [viaTrack]))[0][0];
  assert.deepEqual([row.course_id, row.bundle_id], [null, 'c90-track'], 'a payment for a track used to leave the course empty — the track has its own column (course_id is a foreign key to courses)');
  assert.equal(row.name_en, 'MONA ALI HASSAN');
  assert.equal((await pool.query("SELECT name_en FROM subscribers WHERE id='c90-c'"))[0][0].name_en, 'MONA ALI HASSAN', 'the name goes to the client\'s file too');
  assert.equal((await listed(viaTrack)).courseTitle, 'مسار العلاج');

  // The client has a name on file now: the next request needs none typed. Paying an existing request, or a request opened by the system, is not held to this.
  const second = await apply({ course_id: 'c90-course' });
  assert.ok(second);
  const bySystem = await certificatePayments.applyCertificatePayment({ ...payment({ subscriber_id: 'c90-d' }), certificate_request_id: 'c90-sys' }, pool, T, {});
  assert.ok(bySystem, 'only the employee path insists');
});

test('an old request with no course shows the course its payment names, else the one it was paid on as a track', { skip }, async () => {
  await request('c90-old', 'c90-b', { courseId: null, status: 'PAID', type: 'BOARD' });
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, branch, branch_id, amount, amount_egp, currency, payment_type, course_id, certificate_request_id, is_installment, date, status)
     VALUES ('c90-old-pay', ?, 'c90-b', 'ONLINE_EGYPT', 'branch-online-egypt', 500, 500, 'EGP', 'CERTIFICATE', 'c90-course', 'c90-old', 0, NOW(), 'paid')`, [T]);
  assert.equal((await listed('c90-old')).courseTitle, 'دبلومة الإرشاد');
  await request('c90-old2', 'c90-a', { courseId: null, status: 'PAID', type: 'TRACK' });
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, branch, branch_id, amount, amount_egp, currency, payment_type, bundle_id, certificate_request_id, is_installment, date, status)
     VALUES ('c90-old2-pay', ?, 'c90-a', 'ONLINE_EGYPT', 'branch-online-egypt', 500, 500, 'EGP', 'CERTIFICATE', 'c90-track', 'c90-old2', 0, NOW(), 'paid')`, [T]);
  assert.equal((await listed('c90-old2')).courseTitle, 'مسار العلاج');
});

// 18 Nov 2026 (stage-2 suggestion 15): «رجوع خطوة» takes a started request one step back, and «العميل استلم» is the last step.
test('a request can be taken back a step along the flow up to «العميل استلم», and going back is never held to the 90%', { skip }, async () => {
  await request('c90-back', 'c90-a', { status: 'DELIVERED', type: 'BACK' });
  for (const [to, expected] of [['shipped', 'SHIPPED'], ['in_warehouse', 'IN_WAREHOUSE'], ['in_progress', 'IN_PROGRESS'], ['paid', 'PAID']]) {
    // «في الشحن» takes the client's address and governorate
    const moved = await call('patch', '/api/admin/certificate-requests/:id', { params: { id: 'c90-back' }, body: { status: to, ...(to === 'shipped' ? { shipping: { address: '12 شارع الهرم، الجيزة، الدور الثالث', governorate: 'الجيزة' } } : {}) } });
    assert.equal(moved.statusCode, 200, `${to}: ${JSON.stringify(moved.body)}`);
    assert.equal((await pool.query("SELECT status FROM certificate_requests WHERE id='c90-back'"))[0][0].status, expected);
  }
  // …but starting it again from «تحت المراجعة» asks the course share again: this client has paid 80%.
  const again = await call('patch', '/api/admin/certificate-requests/:id', { params: { id: 'c90-back' }, body: { status: 'delivered' } });
  assert.equal(again.body.code, 'COURSE_NOT_PAID_ENOUGH');
});
