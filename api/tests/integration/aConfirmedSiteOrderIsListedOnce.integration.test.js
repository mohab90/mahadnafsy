'use strict';
/**
 * 17 Nov 2026, a consultation booked on staging and confirmed by the accountant with a transfer: «مدفوعات مؤكدة» listed the order AND the payment its confirmation
 * made — 500 twice in the list and its totals. The payment carried the transfer's number and the order the payment's id, so the desk's rule «a payment an order
 * already covers is not listed again» (routes/orders-page.js) missed it. The confirmation now gives both the same number, and the desk also knows an order by the
 * payment's id (orders confirmed before the fix). Real MariaDB, over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-orderonce-it';
let pool; let app; let admin;
const accepted = async () => (await app.call('GET', '/api/admin/orders/page?tab=accepted&pageSize=100', { session: admin })).body;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-oo-admin', role: 'ADMIN', name: 'المدير' });
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at)
     VALUES ('sub-oo-1', ?, 'عميلة الاستشارة', '01044400771', 'oo@example.test', 'ONLINE_EGYPT', 'branch-online-egypt', 1, UTC_TIMESTAMP())`, [T]);
  await pool.query(
    `INSERT INTO orders (id, tenant_id, type, item_id, item_title, amount, currency, payment_method, customer_name, customer_email, status, subscriber_id, created_at)
     VALUES ('ord-oo-1', ?, 'CONSULTATION', 'th-1', 'Consultation - د. تجربة', 500, 'EGP', 'تحويل بنكي', 'عميلة الاستشارة', 'oo@example.test', 'pending', 'sub-oo-1', UTC_TIMESTAMP())`, [T]);
  await pool.query(
    `INSERT INTO incoming_transfers (id, tenant_id, amount, currency, method, reference, sender_name, received_on)
     VALUES ('tr-oo-1', ?, 500, 'EGP', 'فودافون كاش', 'OO-500-1711', 'عميلة', CURDATE())`, [T]);
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('an order confirmed with a transfer is one row of 500 in «مدفوعات مؤكدة», not two', { skip }, async () => {
  const res = await app.call('POST', '/api/admin/orders/ord-oo-1/confirm-payment', { session: admin, body: { linkedTransferId: 'tr-oo-1' } });
  assert.equal(res.status, 200, res.text);
  const [[payments]] = await pool.query("SELECT COUNT(*) AS n FROM payments WHERE tenant_id=? AND subscriber_id='sub-oo-1' AND status='paid'", [T]);
  assert.equal(Number(payments.n), 1, 'one payment');
  const page = await accepted();
  const mine = page.rows.filter(row => Number(row.amount) === 500);
  assert.equal(mine.length, 1, JSON.stringify(page.rows.map(row => [row.id, row.src, row.transaction_id])));
  const [[paid]] = await pool.query("SELECT id FROM payments WHERE tenant_id=? AND subscriber_id='sub-oo-1' AND status='paid'", [T]);
  assert.equal(mine[0].payment_id, paid.id, 'the row carries its payment, so «تعديل» and «مسح» correct the money (5 Dec 2026)');
});

test('an order confirmed before the fix (its number is the payment\'s id) is not listed twice either', { skip }, async () => {
  const [[payment]] = await pool.query("SELECT id FROM payments WHERE tenant_id=? AND subscriber_id='sub-oo-1' LIMIT 1", [T]);
  await pool.query("UPDATE orders SET transaction_id=? WHERE tenant_id=? AND id='ord-oo-1'", [payment.id, T]);
  const page = await accepted();
  const rows = page.rows.filter(row => Number(row.amount) === 500);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].payment_id, payment.id, 'found by the payment id as its number too');
});
