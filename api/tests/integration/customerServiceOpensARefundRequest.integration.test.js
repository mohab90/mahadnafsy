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
