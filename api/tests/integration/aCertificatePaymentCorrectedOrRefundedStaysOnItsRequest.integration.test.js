'use strict';
/**
 * 1 Dec 2026, «دفعات بتتسجل مش بتظهر في حساب الشهاده»: a certificate's payment corrected (its amount typed wrong) stays on its request, and what is paid on the request
 * is the corrected figure; a refund of it, part or whole, comes off the request. Over HTTP, real MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');
const T = 'tenant-cert-corr-it';
let pool; let app; let admin; let paymentId;
const one = async (sql, params = []) => (await pool.query(sql, params))[0][0];
const request = async () => { const row = await one("SELECT status, paid_amount FROM certificate_requests WHERE id='cr-cc'"); return [row.status, Number(row.paid_amount)]; };
const correct = body => app.call('PATCH', `/api/admin/payments/${paymentId}`, { session: admin, body: { reason: 'رقم غلط', ...body } });

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  for (const id of ['co-cc', 'co-cc-2']) await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES (?, ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 1000)", [id, T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id, is_active, created_at) VALUES ('sub-cc', ?, 'عميلة', '01066633001', 'ONLINE_EGYPT', 'branch-online-egypt', 1, NOW())", [T]);
  await pool.query("INSERT INTO certificate_requests (id, certificate_code, subscriber_id, course_id, type, status, price, paid_amount, currency, tenant_id, requested_at) VALUES ('cr-cc', 'CODE-CC', 'sub-cc', 'co-cc', 'AIN_SHAMS', 'PRICED', 800, 0, 'EGP', ?, NOW())", [T]);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-cc', role: 'ADMIN' });
  const paid = await app.call('POST', '/api/admin/subscriber-payments', {
    session: admin, body: { subscriber_id: 'sub-cc', payment: { paymentType: 'certificate', certReqId: 'cr-cc', amount: 800, currency: 'EGP', paymentMethod: 'خزنة الدقي', status: 'paid', date: '2026-11-05' } } });
  assert.equal(paid.status, 200, paid.text);
  paymentId = paid.body.id;
  await pool.query("UPDATE payments SET status='paid' WHERE id=?", [paymentId]);
  await require('../../lib/certificatePayments').syncCertificateRequest(pool, T, 'cr-cc');
});
after(async () => { if (!ENABLED) return; if (app) await app.close(); await pool.end().catch(() => {}); });

test('the amount corrected on a certificate paid in full: one request, and it holds the corrected figure', { skip }, async () => {
  assert.deepEqual(await request(), ['PAID', 800]);
  const res = await correct({ amount: 500 });
  assert.equal(res.status, 200, res.text);
  paymentId = res.body.newId;
  assert.equal((await one('SELECT certificate_request_id AS id FROM payments WHERE id=?', [paymentId])).id, 'cr-cc');
  assert.equal(Number((await one('SELECT COUNT(*) AS n FROM certificate_requests WHERE tenant_id=?', [T])).n), 1);
  assert.deepEqual(await request(), ['PRICED', 500]);
});

test('its course is the certificate\'s own: correcting a payment never moves it', { skip }, async () => {
  const res = await correct({ courseId: 'co-cc-2' });
  assert.equal(res.status, 409, res.text);
  assert.equal(res.body.code, 'CERTIFICATE_COURSE_IS_ITS_OWN');
});

for (const [name, amount, box, left] of [['part of it', 200, 'كاش', 300], ['the rest, out of a box', 300, 'خزنة الدقي', 0]]) {
  test(`refunded — ${name} — it comes off the certificate`, { skip }, async () => {
    const { applyRefundReversal } = require('../../lib/refunds');
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await applyRefundReversal({ paymentId, subscriberId: 'sub-cc', refundAmount: amount, refundCurrency: 'EGP', tenantId: T, actor: 'a', box }, conn);
      await conn.commit();
    } finally { conn.release(); }
    assert.deepEqual(await request(), ['PRICED', left]);
  });
}

test('a whole payment refunded in one go, out of its box, comes off it too (one refund model since 7 Dec 2026)', { skip }, async () => {
  const { applyRefundReversal } = require('../../lib/refunds');
  await pool.query("INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, payment_type, payment_method, status, date, certificate_request_id) VALUES ('p-cc-3', ?, 'sub-cc', 800, 800, 'EGP', 'CERTIFICATE', 'كاش', 'paid', NOW(), 'cr-cc')", [T]);
  await require('../../lib/certificatePayments').syncCertificateRequest(pool, T, 'cr-cc');
  assert.deepEqual(await request(), ['PAID', 800]);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await applyRefundReversal({ paymentId: 'p-cc-3', subscriberId: 'sub-cc', refundAmount: 800, refundCurrency: 'EGP', tenantId: T, actor: 'a', box: 'كاش' }, conn);
    await conn.commit();
  } finally { conn.release(); }
  assert.deepEqual(await request(), ['PRICED', 0]);
});
