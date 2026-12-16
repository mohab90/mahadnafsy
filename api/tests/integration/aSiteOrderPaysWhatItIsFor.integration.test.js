'use strict';
// Seed rows stand for data already in the database: they go in as they are, with the table links unchecked (migration 492 keys new writes only).
/**
 * 1 Dec 2026, the owner: «في دفعات بتتسجل مش بتظهر في حساب الشهاده». A site order is paid by card, by a receipt, or confirmed on the orders screen. Whichever it was:
 * a certificate's payment carries its request and the request takes the money; the money is the client's the order names; one entry of an instalment plan is paid on
 * the plan; a consultation is settled. Real MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');
const T = 'tenant-order-pays-it';
let pool; let app; let accountant;

const one = async (sql, params = []) => (await pool.query(sql, params))[0][0];
const order = (id, type, itemId, amount, extra = {}) => pool.query(
  `INSERT INTO orders (id, tenant_id, type, item_id, item_title, amount, currency, payment_method, customer_name, customer_email, status, subscriber_id, notes, created_at)
   VALUES (?, ?, ?, ?, 'طلب', ?, 'EGP', 'كاش', 'عميلة', ?, 'pending', 'sub-op', ?, UTC_TIMESTAMP())`,
  [id, T, type, itemId, amount, extra.email || null, extra.notes || null]);
async function confirm(id) {
  const { confirmOrderPayment } = require('../../lib/orderPaymentConfirmation');
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[row]] = await conn.query('SELECT * FROM orders WHERE id=? FOR UPDATE', [id]);
    const result = await confirmOrderPayment({ order: row, transfer: null, linkedTransferId: null, tenantId: T, staffId: null, staffName: 'محاسب', actorEmail: 'acc@example.test' }, conn);
    await conn.commit();
    return one('SELECT * FROM payments WHERE id=?', [result.paymentId]);
  } catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
}
const request = id => pool.query(
  `INSERT INTO certificate_requests (id, certificate_code, subscriber_id, course_id, type, status, price, paid_amount, currency, tenant_id, requested_at)
   VALUES (?, ?, 'sub-op', 'co-op', 'AIN_SHAMS', 'PRICED', 800, 0, 'EGP', ?, NOW())`, [id, `CODE-${id}`, T]);
const state = id => one('SELECT status, paid_amount FROM certificate_requests WHERE id=?', [id]);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('co-op', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 1000)", [T]);
  // A second course of the same price: the instalment test pays on a course nothing else in this file paid in full.
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('co-op-2', ?, 'كورس تاني', '', '', '', '', 'GENERAL', 'RECORDED', 1000)", [T]);
  for (const [id, phone, email] of [['sub-op', '01066622001', null], ['sub-other', '01066622002', 'relative@example.test']]) {
    await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at) VALUES (?, ?, 'عميلة', ?, ?, 'ONLINE_EGYPT', 'branch-online-egypt', 1, NOW())", [id, T, phone, email]);
  }
  app = await startApp(pool);
  accountant = await signInStaff(pool, app, { tenantId: T, id: 'st-op', role: 'ACCOUNTANT', name: 'محاسب' });
});
after(async () => { if (!ENABLED) return; if (app) await app.close(); await pool.end().catch(() => {}); });

test('an order for a certificate, confirmed on the orders screen, is on the certificate\'s account', { skip }, async () => {
  await request('cr-op-1');
  await order('ord-op-1', 'CERTIFICATE', 'cr-op-1', 500);
  const payment = await confirm('ord-op-1');
  assert.equal(payment.certificate_request_id, 'cr-op-1');
  assert.equal(payment.cert_type, 'AIN_SHAMS');
  assert.equal(payment.course_id, 'co-op', 'and names the course the certificate is for');
  assert.deepEqual([(await state('cr-op-1')).status, Number((await state('cr-op-1')).paid_amount)], ['PRICED', 500]);
});

test('an approved receipt\'s payment carries the request, so re-reading what was paid keeps it', { skip }, async () => {
  await pool.query("UPDATE certificate_requests SET status='DELIVERED' WHERE id='cr-op-1'");
  await request('cr-op-2');
  await order('ord-op-2', 'CERTIFICATE', 'cr-op-2', 800);
  await pool.query(
    `INSERT INTO payment_proofs (id, tenant_id, order_id, subscriber_id, item_type, amount, currency, payment_method, status, second_review_required, risk_level)
     VALUES ('pp-op-2', ?, 'ord-op-2', 'sub-op', 'certificate', 800, 'EGP', 'instapay', 'PENDING', 0, 'standard')`, [T]);
  const res = await app.call('PATCH', '/api/admin/payment-proofs/pp-op-2', { session: accountant, body: { action: 'approve' } });
  assert.equal(res.status, 200, res.text);
  assert.equal((await one("SELECT certificate_request_id AS id FROM payments WHERE id='proof-pp-op-2'")).id, 'cr-op-2');
  await require('../../lib/certificatePayments').syncCertificateRequest(pool, T, 'cr-op-2');
  assert.deepEqual([(await state('cr-op-2')).status, Number((await state('cr-op-2')).paid_amount)], ['PAID', 800]);
});

test('a certificate paid by card is on its account; one its request can no longer take is recorded, not refused', { skip }, async () => {
  const { finalisePaymobOrder } = require('../../lib/paymobFinalise');
  await pool.query("UPDATE certificate_requests SET status='DELIVERED' WHERE id='cr-op-2'");
  await request('cr-op-3');
  await order('ord-op-3', 'CERTIFICATE', 'cr-op-3', 800);
  await finalisePaymobOrder('ord-op-3', 'TX-OP-3', null, T);
  assert.equal((await one("SELECT certificate_request_id AS id FROM payments WHERE id='paymob-ord-op-3'")).id, 'cr-op-3');
  assert.equal((await state('cr-op-3')).status, 'PAID');
  await order('ord-op-3b', 'CERTIFICATE', 'cr-op-3', 800);
  await finalisePaymobOrder('ord-op-3b', 'TX-OP-3B', null, T);
  assert.ok(await one("SELECT id FROM payments WHERE id='paymob-ord-op-3b'"), 'the money was taken: it is recorded');
  assert.equal(Number((await state('cr-op-3')).paid_amount), 800);
});

test('the money is the client\'s the order names, not whoever holds the e-mail typed at checkout', { skip }, async () => {
  // Its own course: the instalment plan below is on co-op, and a payment is held to what is left on the course.
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('co-op-4', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 1000)", [T]);
  await order('ord-op-4', 'COURSE', 'co-op-4', 1000, { email: 'relative@example.test' });
  assert.equal((await confirm('ord-op-4')).subscriber_id, 'sub-op');
});

test('an order for one instalment of a plan pays that instalment on the plan', { skip }, async () => {
  await pool.query(
    `INSERT INTO installment_plans (id, tenant_id, subscriber_id, course_id, title, total_amount, currency, installments_count, installment_amounts, due_dates, paid_dates, paid_amounts, payment_ids, status)
     VALUES ('plan-op', ?, 'sub-op', 'co-op-2', 'خطة', 1000, 'EGP', 2, '[400,600]', '["2026-10-01","2026-11-01"]', '[null,null]', '[0,0]', '[null,null]', 'active')`, [T]);
  await order('ord-op-5', 'COURSE', 'co-op-2', 400, { notes: JSON.stringify({ payMode: 'plan_entry', planId: 'plan-op', entryIndex: 0 }) });
  const payment = await confirm('ord-op-5');
  const plan = await one("SELECT paid_dates, payment_ids FROM installment_plans WHERE id='plan-op'");
  const list = value => (typeof value === 'string' ? JSON.parse(value) : value);
  assert.equal(list(plan.payment_ids)[0], payment.id);
  assert.ok(list(plan.paid_dates)[0], 'the instalment reads paid');
  assert.equal(Number(payment.is_installment), 1);
  assert.equal(Number(payment.course_expected), 1000, 'paid towards the price, not as the whole of it');
});

test('a consultation\'s order settles the consultation', { skip }, async () => {
  await pool.query("SET STATEMENT foreign_key_checks=0 FOR INSERT INTO consultations (id, tenant_id, client_name, session_date, status, order_id) VALUES ('con-op', ?, 'عميلة', '2026-12-20 10:00:00', 'PENDING', 'ord-op-6')", [T]);
  await order('ord-op-6', 'CONSULTATION', 'consultation', 300);
  await confirm('ord-op-6');
  assert.ok((await one("SELECT paid_at FROM consultations WHERE id='con-op'")).paid_at, 'it is not left unpaid');
});

test('the rest of a price paid on a certificate already shipped leaves it shipped', { skip }, async () => {
  const { applyCertificatePayment } = require('../../lib/certificatePayments');
  await request('cr-op-7').catch(() => {});
  await pool.query("UPDATE certificate_requests SET course_id=NULL, status='SHIPPED', price=1000, paid_amount=800 WHERE id='cr-op-3'");
  await applyCertificatePayment({ certificate_request_id: 'cr-op-3', subscriber_id: 'sub-op', amount: 200, currency: 'EGP', date: '2026-11-20' }, pool, T);
  assert.deepEqual([(await state('cr-op-3')).status, Number((await state('cr-op-3')).paid_amount)], ['SHIPPED', 1000]);
});

test('a client with no officer gets one when a course order is confirmed; one who has an officer keeps them (9 Dec 2026)', { skip }, async () => {
  await signInStaff(pool, app, { tenantId: T, id: 'st-op-collect', role: 'COLLECTION', name: 'تحصيل' });
  await pool.query("UPDATE subscribers SET assigned_cs_id=NULL, assigned_cs_name=NULL WHERE id='sub-op'");
  await order('ord-op-officer', 'COURSE', 'co-op-2', 100);
  await confirm('ord-op-officer');
  const first = (await one("SELECT assigned_cs_id AS id FROM subscribers WHERE id='sub-op'")).id;
  assert.ok(first, 'somebody follows them');
  await order('ord-op-officer-2', 'COURSE', 'co-op-2', 50);
  await confirm('ord-op-officer-2');
  assert.equal((await one("SELECT assigned_cs_id AS id FROM subscribers WHERE id='sub-op'")).id, first);
});
