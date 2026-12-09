'use strict';
/**
 * 9 Dec 2026 report: a confirmed payment was deleted from the register and its order stayed «مؤكد» in «مدفوعات مؤكدة», counted as revenue with no
 * money under it. Real MariaDB, over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-ordergone-it';
let pool; let app; let admin;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-og-admin', role: 'ADMIN', name: 'المدير' });
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at)
     VALUES ('sub-og-1', ?, 'عميل الاختبار', '01044400772', 'og@example.test', 'ONLINE_EGYPT', 'branch-online-egypt', 1, UTC_TIMESTAMP())`, [T]);
  await pool.query(
    `INSERT INTO orders (id, tenant_id, type, item_id, item_title, amount, currency, payment_method, customer_name, customer_email, status, subscriber_id, created_at)
     VALUES ('ord-og-1', ?, 'CONSULTATION', 'th-1', 'Consultation', 700, 'EGP', 'تحويل بنكي', 'عميل الاختبار', 'og@example.test', 'pending', 'sub-og-1', UTC_TIMESTAMP())`, [T]);
  await pool.query(
    `INSERT INTO incoming_transfers (id, tenant_id, amount, currency, method, reference, sender_name, received_on)
     VALUES ('tr-og-1', ?, 700, 'EGP', 'فودافون كاش', 'OG-700-0912', 'عميل', CURDATE())`, [T]);
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('deleting the payment of a confirmed order takes the order off «مدفوعات مؤكدة» too', { skip }, async () => {
  const confirmed = await app.call('POST', '/api/admin/orders/ord-og-1/confirm-payment', { session: admin, body: { linkedTransferId: 'tr-og-1' } });
  assert.equal(confirmed.status, 200, confirmed.text);
  const [[pay]] = await pool.query("SELECT id FROM payments WHERE tenant_id=? AND subscriber_id='sub-og-1' AND status='paid'", [T]);
  // By the payment's own id, as the client's file and the register do it.
  const gone = await app.call('DELETE', `/api/admin/payments/${pay.id}`, { session: admin, body: { reason: 'اتسجلت غلط' } });
  assert.equal(gone.status, 200, gone.text);
  const [[order]] = await pool.query("SELECT deleted_at FROM orders WHERE tenant_id=? AND id='ord-og-1'", [T]);
  assert.ok(order.deleted_at, 'the order went with its money');
  const page = (await app.call('GET', '/api/admin/orders/page?tab=accepted&pageSize=100', { session: admin })).body;
  assert.equal(page.rows.filter(row => Number(row.amount) === 700).length, 0, JSON.stringify(page.rows));
});

test('a paid order that never had a payment, or still has one, is left alone', { skip }, async () => {
  const { ORDER_WITHOUT_MONEY } = require('../../lib/orderWithoutMoney');
  await pool.query(
    `INSERT INTO orders (id, tenant_id, type, item_id, item_title, amount, currency, customer_name, customer_email, status, transaction_id, subscriber_id, created_at)
     VALUES ('ord-og-2', ?, 'CONSULTATION', 'th-1', 'Consultation', 90, 'EGP', 'x', 'og@example.test', 'paid', 'OG-NEVER', 'sub-og-1', UTC_TIMESTAMP())`, [T]);
  const [rows] = await pool.query(`SELECT o.id FROM orders o WHERE o.tenant_id=? AND ${ORDER_WITHOUT_MONEY}`, [T]);
  assert.deepEqual(rows.map(r => r.id), []);
});
