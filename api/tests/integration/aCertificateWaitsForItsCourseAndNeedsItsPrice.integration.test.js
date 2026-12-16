'use strict';
/**
 * 13 Dec 2026, the owner, on certificates:
 *  «عادي يطلبها قبل ما يبدا مفيهاش مشكله لكن مش هتتحرك وتتنفذ وتروح الجهه قبل ما يبدا» — asked for before the course starts, but not moved to the authority before it does;
 *  «مينفعش أصلا يدفع قسط في شهاده ملهاش سعر … لازم تترفض لازم اي رفع فلوس يكون واضح لإيه» — no payment on a certificate with no price.
 * Real MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-cert-wait-it';
const { completeCertificateData } = require('./support/certificateData');
let pool; let router; let certificatePayments; let cairoToday; let addDaysToDateOnly;

async function clean() {
  for (const table of ['payments', 'client_course_dates', 'certificate_requests', 'courses', 'subscribers', 'tenant_settings']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
}
const handler = (method, path) => router.stack.find(l => l.route?.path === path && l.route.methods[method]).route.stack.at(-1).handle;
async function call(method, path, { params = {}, body = {}, query = {} } = {}) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await handler(method, path)({ params, body, query, tenantId: T, user: { uid: 'cw-staff', email: 'cw@x.test' }, staffRecord: { id: 'cw-staff', name: 'خدمة', role: 'SUPPORT' }, isSuperAdmin: true, headers: {}, ip: '1' }, res);
  return res;
}
const move = (id, status) => call('patch', '/api/admin/certificate-requests/:id', { params: { id }, body: { status } });
const statusOf = async id => (await pool.query('SELECT status FROM certificate_requests WHERE id=? AND tenant_id=?', [id, T]))[0][0]?.status;
const startOn = (id, subscriberId, day) => pool.query('UPDATE client_course_dates SET start_date=?, end_date=? WHERE tenant_id=? AND subscriber_id=? AND item_id=?', [day, addDaysToDateOnly(day, 60), T, subscriberId, 'cw-course']);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  router = require('../../routes/certificates');
  certificatePayments = require('../../lib/certificatePayments');
  ({ cairoToday, addDaysToDateOnly } = require('../../lib/dates'));
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type) VALUES ('cw-course', ?, 'دبلومة الإرشاد', 'x', 'x', 'x', 'x', 'GENERAL', 'LIVE')", [T]);
  for (const id of ['a', 'b', 'c']) {
    await pool.query("INSERT INTO subscribers (id, tenant_id, name, branch, branch_id, is_active, created_at) VALUES (?,?,?, 'ONLINE_EGYPT', 'branch-online-egypt', 1, NOW())", [`cw-${id}`, T, `عميل ${id}`]);
    // The course paid in full, so only the start date can hold the certificate back.
    await pool.query(
      `INSERT INTO payments (id, tenant_id, subscriber_id, branch, branch_id, amount, amount_egp, currency, payment_type, course_id, course_expected, is_installment, date, status)
       VALUES (?,?,?, 'ONLINE_EGYPT', 'branch-online-egypt', 1000, 1000, 'EGP', 'COURSE', 'cw-course', 1000, 0, NOW(), 'paid')`, [`cw-pay-${id}`, T, `cw-${id}`]);
  }
  for (const id of ['a', 'b']) {
    await pool.query(
      `INSERT INTO certificate_requests (id, certificate_code, subscriber_id, course_id, type, status, price, paid_amount, currency, tenant_id, requested_at)
       VALUES (?,?,?, 'cw-course', 'AIN_SHAMS', 'PAID', 500, 500, 'EGP', ?, NOW())`, [`cw-r-${id}`, `CODE-CW-${id}`, `cw-${id}`, T]);
  }
  await completeCertificateData(pool, T);
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('a certificate whose course starts later stays where it is, says when it can move, and moves once the course has started', { skip }, async () => {
  const later = addDaysToDateOnly(cairoToday(), 7);
  await startOn('cw-r-a', 'cw-a', later);
  for (const status of ['in_progress', 'in_warehouse']) {
    const held = await move('cw-r-a', status);
    assert.equal(held.statusCode, 409, JSON.stringify(held.body));
    assert.equal(held.body.code, 'COURSE_NOT_STARTED');
    assert.equal(held.body.startsOn, later);
    assert.match(held.body.error, /لسه مبدأش/);
    assert.ok(held.body.error.includes(later), 'the refusal says the day it starts');
  }
  assert.equal(await statusOf('cw-r-a'), 'PAID', 'it did not move');

  await startOn('cw-r-b', 'cw-b', cairoToday());
  const today = await move('cw-r-b', 'in_progress');
  assert.equal(today.statusCode, 200, `the course starting today is started: ${JSON.stringify(today.body)}`);
  assert.equal(await statusOf('cw-r-b'), 'IN_PROGRESS');
});

test('a payment on a certificate with no price anywhere is refused with its code, and the request and the money stay as they were', { skip }, async () => {
  // The tenant's price list has no price for this type.
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const payment = { id: 'cw-pay-cert', subscriber_id: 'cw-c', certificate_request_id: 'cw-r-c', cert_type: 'AMERICAN_BOARD', course_id: 'cw-course', amount: 300, currency: 'EGP', date: cairoToday(), is_installment: 1 };
    await assert.rejects(certificatePayments.applyCertificatePayment(payment, conn, T), error => error.status === 409 && error.code === 'CERTIFICATE_PRICE_MISSING');
    await conn.rollback();
  } finally { conn.release(); }
  assert.equal(await statusOf('cw-r-c'), undefined, 'no request was opened for a certificate with no price');

  await pool.query(
    `INSERT INTO certificate_requests (id, certificate_code, subscriber_id, course_id, type, status, price, paid_amount, currency, tenant_id, requested_at)
     VALUES ('cw-r-c', 'CODE-CW-c', 'cw-c', 'cw-course', 'AMERICAN_BOARD', 'PENDING', NULL, 0, 'EGP', ?, NOW())`, [T]);
  const again = await pool.getConnection();
  try {
    await again.beginTransaction();
    await assert.rejects(certificatePayments.applyCertificatePayment({ id: 'cw-pay-cert', subscriber_id: 'cw-c', certificate_request_id: 'cw-r-c', amount: 300, currency: 'EGP', is_installment: 1 }, again, T), { code: 'CERTIFICATE_PRICE_MISSING' });
    await again.rollback();
  } finally { again.release(); }
  const [[row]] = await pool.query("SELECT status, price, paid_amount FROM certificate_requests WHERE id='cw-r-c'");
  assert.deepEqual([row.status, row.price, Number(row.paid_amount)], ['PENDING', null, 0], 'never «PAID» on money with no price');
});
