'use strict';
/**
 * 16 Nov 2026 full test: the refunds page had no «طلب استرداد جديد» for customer service — the button was for those who decide refunds, and the server asked the same permission to open
 * one. Customer service opens a request (it waits PENDING, deciding stays with approve_refunds), and a ticket opened as a refund stays in its opener's list.
 * Real MariaDB, over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-csrefund-it';
let pool; let app; let support; let accountant; let sales;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at)
     VALUES ('sub-csr-1', ?, 'عميل الاسترداد', '01099990001', 'csr1@example.test', 'ONLINE_EGYPT', 'branch-online-egypt', 1, UTC_TIMESTAMP())`, [T]);
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, currency, payment_type, payment_method, status, date, branch, branch_id)
     VALUES ('pay-csr-1', ?, 'sub-csr-1', 1000, 'EGP', 'OTHER', 'كاش', 'paid', CURDATE(), 'ONLINE_EGYPT', 'branch-online-egypt')`, [T]);
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, currency, payment_type, payment_method, status, date, branch, branch_id)
     VALUES ('pay-csr-cert', ?, 'sub-csr-1', 600, 'EGP', 'CERTIFICATE', 'كاش', 'paid', CURDATE(), 'ONLINE_EGYPT', 'branch-online-egypt')`, [T]);
  // An old booking with no payment behind it: a refund rests on the booking (7 Dec 2026).
  await pool.query("INSERT IGNORE INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('course-csr-old', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 1000)", [T]);
  await pool.query("INSERT INTO enrollments (id, tenant_id, subscriber_id, course_id, status, access_type, enrolled_at) VALUES ('en-csr-old', ?, 'sub-csr-1', 'course-csr-old', 'active', 'full', NOW())", [T]);
  app = await startApp(pool);
  support = await signInStaff(pool, app, { tenantId: T, id: 'st-csr-support', role: 'SUPPORT', name: 'خدمة العملاء' });
  accountant = await signInStaff(pool, app, { tenantId: T, id: 'st-csr-acc', role: 'ACCOUNTANT', name: 'المحاسب' });
  sales = await signInStaff(pool, app, { tenantId: T, id: 'st-csr-sales', role: 'SALES', name: 'سيلز' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('customer service opens a refund request from the refunds page; it waits for the accounts', { skip }, async () => {
  const res = await app.call('POST', '/api/admin/refund-requests/by-admin', {
    session: support, body: { subscriber_id: 'sub-csr-1', payment_id: 'pay-csr-1', amount: 400, currency: 'EGP', reason: 'العميل طلب استرداد جزء' },
  });
  assert.equal(res.status, 200, res.text);
  const [[row]] = await pool.query('SELECT status, amount FROM refund_requests WHERE id=?', [res.body.id]);
  assert.deepEqual([row.status, Number(row.amount)], ['PENDING', 400]);
  const decide = await app.call('PUT', `/api/admin/finance/refunds/${res.body.id}`, { session: support, body: { status: 'APPROVED' } });
  assert.equal(decide.status, 403, 'deciding is still the accounts\'');
});

// 19 Nov 2026 «اختيار الدفعة في طلب الاسترداد يبقى اختياري»: many old bookings have no payment row. The request
// still names the course, the amount, the reason and the box the money leaves from.
test('a refund with no payment is recorded against the course, with its amount and reason', { skip }, async () => {
  const res = await app.call('POST', '/api/admin/refund-requests/by-admin', {
    session: support,
    body: { subscriber_id: 'sub-csr-1', course_item: 'course-csr-old', amount: 750, currency: 'EGP', reason: 'حجز قديم من غير دفعة', refund_method: 'خزنة الدقي - كاش' },
  });
  assert.equal(res.status, 200, res.text);
  const [[row]] = await pool.query('SELECT payment_id, course_item, amount, reason, refund_method, status FROM refund_requests WHERE id=?', [res.body.id]);
  assert.deepEqual(
    [row.payment_id, row.course_item, Number(row.amount), row.reason, row.refund_method, row.status],
    [null, 'course-csr-old', 750, 'حجز قديم من غير دفعة', 'خزنة الدقي - كاش', 'PENDING'],
  );
  const noCourse = await app.call('POST', '/api/admin/refund-requests/by-admin', {
    session: support, body: { subscriber_id: 'sub-csr-1', amount: 100, currency: 'EGP', reason: 'x', refund_method: 'خزنة الدقي - كاش' },
  });
  assert.equal(noCourse.status, 400, 'neither a payment nor a course says nothing about what is refunded');
});

// 7 Dec 2026, the owner: «طلب الاسترداد لفلوس كورس ولا شهاده ولا استشارة ولا اخري لازم يتحدد ويكون بناءا علي حجزة».
test('a refund says what the money was for, and rests on what the client booked or paid', { skip }, async () => {
  const open = body => app.call('POST', '/api/admin/refund-requests/by-admin', {
    session: support, body: { subscriber_id: 'sub-csr-1', currency: 'EGP', reason: 'نوع الاسترداد', refund_method: 'خزنة الدقي - كاش', ...body },
  });
  const typeOf = async id => (await pool.query('SELECT refund_type FROM refund_requests WHERE id=?', [id]))[0][0].refund_type;

  const certificate = await open({ refund_type: 'CERTIFICATE', payment_id: 'pay-csr-cert', amount: 300 });
  assert.equal(certificate.status, 200, certificate.text);
  assert.equal(await typeOf(certificate.body.id), 'CERTIFICATE');

  const wrongKind = await open({ refund_type: 'CONSULTATION', payment_id: 'pay-csr-cert', amount: 100 });
  assert.equal(wrongKind.status, 400, 'a certificate payment is not given back as a consultation');
  const noPayment = await open({ refund_type: 'CERTIFICATE', course_item: 'course-csr-old', amount: 100 });
  assert.equal(noPayment.status, 400, 'anything but a course is given back from its payment');
  const notBooked = await open({ refund_type: 'COURSE', course_item: 'course-never-booked', amount: 100 });
  assert.equal(notBooked.status, 400, 'a course the client never booked is refused');
  const unknown = await open({ refund_type: 'GIFT', payment_id: 'pay-csr-cert', amount: 100 });
  assert.equal(unknown.status, 400);

  // Without a kind named, the payment says it: the other-kind payment is OTHER.
  const derived = await open({ payment_id: 'pay-csr-1', amount: 50 });
  assert.equal(derived.status, 200, derived.text);
  assert.equal(await typeOf(derived.body.id), 'OTHER');
});

test('a rep with no inbox or refund permission still cannot open one', { skip }, async () => {
  const res = await app.call('POST', '/api/admin/refund-requests/by-admin', {
    session: sales, body: { subscriber_id: 'sub-csr-1', payment_id: 'pay-csr-1', amount: 100, currency: 'EGP', reason: 'x' },
  });
  assert.ok([403, 404].includes(res.status), `a rep who does not hold the client: ${res.status} ${res.text}`);
});

test('a refund ticket customer service opened stays in their list after it went to the accounts', { skip }, async () => {
  await pool.query(
    `INSERT INTO support_tickets (id, tenant_id, ticket_code, subject, status, department, category, subscriber_id, created_by_id, created_by_name)
     VALUES ('tk-csr-1', ?, 'TK-CSR-1', 'طلب استرداد', 'open', 'accounting', 'refund', 'sub-csr-1', 'st-csr-support', 'خدمة العملاء')`, [T]);
  const mine = await app.call('GET', '/api/admin/tickets', { session: support });
  assert.equal(mine.status, 200, mine.text);
  const rows = Array.isArray(mine.body) ? mine.body : (mine.body.tickets || mine.body.rows || []);
  assert.ok(rows.some(row => row.id === 'tk-csr-1'), `not in the list: ${mine.text.slice(0, 300)}`);
  const detail = await app.call('GET', '/api/admin/tickets/tk-csr-1', { session: support });
  assert.equal(detail.status, 200, detail.text);
});
