'use strict';
// 3 Dec 2026, the owner: «في صفحه الطلبات والمدفوعات محتاجين نخلي في عمود جديد فيه تكلفه الكورس كامل … سواء كورس او شهاده عشان بردو المحاسب يراجعه».
// GET /api/admin/orders/page names, on each row, the whole price it pays towards: a course by what its booking recorded, a certificate by its request.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-orders-full-price-it';
let pool, router;

async function page() {
  const layer = router.stack.find(l => l.route?.path === '/api/admin/orders/page' && l.route.methods.get);
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, set() { return this; } };
  await layer.route.stack.at(-1).handle({ params: {}, query: { tab: 'accepted', pageSize: '100' }, body: {}, headers: {}, tenantId: T, user: { uid: 'admin' }, staffRecord: null, isSuperAdmin: true, ip: '127.0.0.1', get: () => undefined }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  return res.body;
}
async function clean() {
  for (const t of ['payments', 'certificate_requests', 'client_item_money', 'subscribers', 'courses']) await pool.query(`DELETE FROM ${t} WHERE tenant_id=?`, [T]).catch(() => {});
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  router = require('../../routes/orders-page');
  await clean();
  await pool.query(`INSERT INTO subscribers (id, tenant_id, client_code, name, phone) VALUES ('fp-sub', ?, 'FP1', 'هبة', '1017770009')`, [T]);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('fp-course', ?, 'دبلومة', '', '', '', '', 'GENERAL', 'RECORDED', 3000)", [T]);
  await pool.query(`INSERT INTO certificate_requests (id, tenant_id, subscriber_id, type, status, price, paid_amount, currency) VALUES ('fp-cert', ?, 'fp-sub', '001', 'PRICED', 1200, 300, 'EGP')`, [T]);
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, payment_type, payment_method, status, date, course_id, course_expected, certificate_request_id) VALUES ?`,
    [[
      ['fp-p1', T, 'fp-sub', 1500, 1500, 'EGP', 'COURSE', 'CASH', 'paid', '2026-11-02', 'fp-course', 6000, null],
      ['fp-p2', T, 'fp-sub', 300, 300, 'EGP', 'CERTIFICATE', 'CASH', 'paid', '2026-11-03', null, null, 'fp-cert'],
      ['fp-p3', T, 'fp-sub', 200, 200, 'EGP', 'OTHER', 'CASH', 'paid', '2026-11-04', null, null, null],
    ]]);
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('each row names the whole price of the course or the certificate it pays towards', { skip }, async () => {
  const rows = new Map((await page()).rows.map(row => [row.id, row]));
  assert.equal(rows.get('fp-p1').full_price, 6000, 'the course as booked');
  assert.equal(rows.get('fp-p2').full_price, 1200, 'the certificate as its request prices it');
  assert.equal(rows.get('fp-p3').full_price, null, 'nothing to price');
});
