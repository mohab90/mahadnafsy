'use strict';
/**
 * 17 Dec 2026, the owner: a test client whose site orders were rejected and deleted still showed, on his file, the receipts «تحت المراجعة», a
 * consultation waiting and three certificates «PRICED», each with its own English name and national ID. An order of the site's that only opened a
 * payment page is not a payment waiting for review either. lib/orderClosure.js and lib/waitingReview.js. Real MariaDB. Only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-orderclose-it';
let pool;

async function clean() {
  for (const table of ['payment_attempts', 'payment_intents', 'payment_proofs', 'consultations', 'certificate_requests', 'payments', 'orders', 'subscribers']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  }
}
const order = (id, type, itemId, status = 'pending', extra = {}) => pool.query(
  `INSERT INTO orders (id, tenant_id, type, item_id, item_title, amount, currency, payment_method, status, subscriber_id, transaction_id, customer_name, customer_email, created_at)
   VALUES (?, ?, ?, ?, 'بند', 600, 'EGP', 'TRANSFER', ?, 'sub-oc', ?, 'عميل تجربة', 'oc@example.test', NOW())`, [id, T, type, itemId, status, extra.tx || null]);
const proof = (id, orderId) => pool.query(
  `INSERT INTO payment_proofs (id, tenant_id, order_id, subscriber_id, item_type, amount, currency, payment_method, status, submitted_at)
   VALUES (?, ?, ?, 'sub-oc', 'certificate', 600, 'EGP', 'instapay', 'PENDING', NOW())`, [id, T, orderId]);
const certificate = (id, status = 'PRICED') => pool.query(
  `INSERT INTO certificate_requests (id, certificate_code, subscriber_id, type, status, price, tenant_id, requested_at, name_en, id_number)
   VALUES (?, ?, 'sub-oc', 'AIN_SHAMS', ?, 600, ?, NOW(), 'Test Name', '29801010101010')`, [id, `OC-${id}`, status, T]);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await clean();
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch) VALUES ('sub-oc', ?, 'عميل تجربة', '1017300001', 'ONLINE_EGYPT')", [T]);
});
after(async () => {
  if (!ENABLED) return;
  await clean();
  await pool.end();
});

test('an order deleted or refused takes its waiting receipt, its payment intent, its waiting consultation and its unpaid certificate with it', { skip }, async () => {
  const { closeWhatHangsOnOrders } = require('../../lib/orderClosure');
  await certificate('cr-oc-1');
  await order('ord-oc-1', 'certificate', 'cr-oc-1');
  await proof('pp-oc-1', 'ord-oc-1');
  await pool.query(`INSERT INTO payment_intents (id, tenant_id, order_id, subscriber_id, provider, amount, currency, status, idempotency_hash, expires_at, created_by)
                    VALUES ('pi-oc-1', ?, 'ord-oc-1', 'sub-oc', 'manual', 600, 'EGP', 'under_review', 'h-oc-1', DATE_ADD(NOW(), INTERVAL 2 DAY), 'it')`, [T]);
  await order('ord-oc-2', 'CONSULTATION', 'cons');
  await pool.query(`INSERT INTO consultations (id, tenant_id, subscriber_id, order_id, status, created_at) VALUES ('cs-oc-1', ?, 'sub-oc', 'ord-oc-2', 'PENDING', NOW())`, [T]).catch(async error => {
    if (!/doesn't have a default value|cannot be null/i.test(error.message)) throw error;
  });
  await pool.query("UPDATE orders SET deleted_at=NOW() WHERE tenant_id=? AND id IN ('ord-oc-1','ord-oc-2')", [T]);
  const closed = await closeWhatHangsOnOrders(pool, { tenantId: T, orderIds: ['ord-oc-1', 'ord-oc-2'], reason: 'الطلب اتمسح' });
  assert.deepEqual(closed.certificates, ['cr-oc-1']);
  const [[receipt]] = await pool.query("SELECT status, reviewer_note FROM payment_proofs WHERE tenant_id=? AND id='pp-oc-1'", [T]);
  assert.deepEqual([receipt.status, receipt.reviewer_note], ['REJECTED', 'الطلب اتمسح']);
  const [[intent]] = await pool.query("SELECT status FROM payment_intents WHERE tenant_id=? AND id='pi-oc-1'", [T]);
  assert.equal(intent.status, 'cancelled');
  const [[gone]] = await pool.query("SELECT COUNT(*) n FROM certificate_requests WHERE tenant_id=? AND id='cr-oc-1'", [T]);
  assert.equal(Number(gone.n), 0, 'the unpaid certificate is not left as wanted');
  const [[consultation]] = await pool.query("SELECT status FROM consultations WHERE tenant_id=? AND id='cs-oc-1'", [T]);
  if (consultation) assert.equal(consultation.status, 'CANCELLED');
});

test('a certificate with money on it, or started, stays', { skip }, async () => {
  const { closeWhatHangsOnOrders } = require('../../lib/orderClosure');
  await certificate('cr-oc-2');
  await order('ord-oc-3', 'certificate', 'cr-oc-2');
  await pool.query(`INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, status, payment_type, payment_method, date, certificate_request_id, created_at)
                    VALUES ('pay-oc-1', ?, 'sub-oc', 300, 300, 'EGP', 'paid', 'CERTIFICATE', 'instapay', NOW(), 'cr-oc-2', NOW())`, [T]);
  await certificate('cr-oc-3', 'IN_PROGRESS');
  await order('ord-oc-4', 'certificate', 'cr-oc-3');
  await pool.query("UPDATE orders SET status='failed' WHERE tenant_id=? AND id IN ('ord-oc-3','ord-oc-4')", [T]);
  const closed = await closeWhatHangsOnOrders(pool, { tenantId: T, orderIds: ['ord-oc-3', 'ord-oc-4'] });
  assert.deepEqual(closed.certificates, []);
  const [[left]] = await pool.query("SELECT COUNT(*) n FROM certificate_requests WHERE tenant_id=? AND id IN ('cr-oc-2','cr-oc-3')", [T]);
  assert.equal(Number(left.n), 2);
});

test('an order that only opened a payment page is not waiting for review; one with a receipt or a reference is', { skip }, async () => {
  const { waitingReview } = require('../../lib/waitingReview');
  await order('ord-oc-5', 'course', 'co-1');                       // a card declined, a page closed: nothing sent
  await order('ord-oc-6', 'course', 'co-1');
  await proof('pp-oc-6', 'ord-oc-6');                               // a receipt sent
  await order('ord-oc-7', 'course', 'co-1', 'pending', { tx: 'TX-OC-7' }); // a reference given
  const counts = await waitingReview(pool, { tenantId: T });
  assert.equal(counts.orders, 2);
  const { UNFINISHED_CHECKOUT_SQL } = require('../../lib/waitingReview');
  const [rows] = await pool.query(`SELECT o.id FROM orders o WHERE o.tenant_id=? AND o.deleted_at IS NULL AND ${UNFINISHED_CHECKOUT_SQL('o')} ORDER BY o.id`, [T]);
  assert.deepEqual(rows.map(row => row.id), ['ord-oc-5']);
});
