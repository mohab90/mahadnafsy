'use strict';
/**
 * QA report, 12 Dec 2026, item 24: a payment taken at the desk, or confirmed by the accounts, moves the item's instalment plan
 * (lib/planFollowsMoney.js), but a card payment, an order confirmed on the orders screen and an approved receipt did not. A client who
 * paid the first instalment on the site had no plan (no reminder for the rest), and a plan went on asking for money paid online.
 * Real MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');
const T = 'tenant-planfollows-it';
let pool; let app; let accountant;

const one = async (sql, params = []) => (await pool.query(sql, params))[0][0];
const list = value => (typeof value === 'string' ? JSON.parse(value) : value);
const order = (id, courseId, amount, subscriberId, notes = null) => pool.query(
  `INSERT INTO orders (id, tenant_id, type, item_id, item_title, amount, currency, payment_method, customer_name, status, subscriber_id, notes, created_at)
   VALUES (?, ?, 'COURSE', ?, 'كورس', ?, 'EGP', 'كاش', 'عميلة', 'pending', ?, ?, UTC_TIMESTAMP())`, [id, T, courseId, amount, subscriberId, notes]);
async function confirm(id) {
  const { confirmOrderPayment } = require('../../lib/orderPaymentConfirmation');
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[row]] = await conn.query('SELECT * FROM orders WHERE id=? FOR UPDATE', [id]);
    const result = await confirmOrderPayment({ order: row, transfer: null, linkedTransferId: null, tenantId: T, staffId: null, staffName: 'محاسب', actorEmail: 'acc@example.test' }, conn);
    await conn.commit();
    return result.paymentId;
  } catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
}
// A client booked on the course at 1,000 with 200 paid at the desk, and a plan for the 800 left: 400 on 1 Jan, 400 on 1 Feb.
async function bookedWithPlan(n) {
  const sub = `sub-pf-${n}`; const course = `co-pf-${n}`;
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES (?, ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 1000)", [course, T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id, is_active, created_at) VALUES (?, ?, 'عميلة', ?, 'ONLINE_EGYPT', 'branch-online-egypt', 1, NOW())", [sub, T, `0106662310${n}`]);
  await pool.query("INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, amount_egp, currency, status, payment_type, is_installment, course_expected, date) VALUES (?, ?, ?, ?, 200, 200, 'EGP', 'paid', 'COURSE', 1, 1000, '2026-12-01')", [`p-pf-${n}`, T, sub, course]);
  await pool.query(
    `INSERT INTO installment_plans (id, tenant_id, subscriber_id, course_id, title, total_amount, currency, installments_count, installment_amounts, due_dates, paid_dates, paid_amounts, payment_ids, status)
     VALUES (?, ?, ?, ?, 'خطة', 800, 'EGP', 2, '[400,400]', '["2027-01-01","2027-02-01"]', '[null,null]', '[0,0]', '[null,null]', 'active')`, [`plan-pf-${n}`, T, sub, course]);
  return { sub, course, plan: `plan-pf-${n}` };
}
const firstPaid = async plan => {
  const row = await one('SELECT paid_dates, payment_ids FROM installment_plans WHERE id=?', [plan]);
  return { paid: Boolean(list(row.paid_dates)[0]), by: list(row.payment_ids)[0], secondOpen: !list(row.paid_dates)[1] };
};

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  accountant = await signInStaff(pool, app, { tenantId: T, id: 'st-pf', role: 'ACCOUNTANT', name: 'محاسب' });
});
after(async () => { if (!ENABLED) return; if (app) await app.close(); await pool.end().catch(() => {}); });

test('the next instalment paid by card pays it on the plan', { skip }, async () => {
  const { finalisePaymobOrder } = require('../../lib/paymobFinalise');
  const { sub, course, plan } = await bookedWithPlan(1);
  await order('ord-pf-1', course, 400, sub);
  await finalisePaymobOrder('ord-pf-1', 'TX-PF-1', null, T);
  assert.deepEqual(await firstPaid(plan), { paid: true, by: 'paymob-ord-pf-1', secondOpen: true });
});

test('the next instalment confirmed on the orders screen pays it on the plan', { skip }, async () => {
  const { sub, course, plan } = await bookedWithPlan(2);
  await order('ord-pf-2', course, 400, sub);
  const paymentId = await confirm('ord-pf-2');
  assert.deepEqual(await firstPaid(plan), { paid: true, by: paymentId, secondOpen: true });
});

test('the next instalment paid by an approved receipt pays it on the plan', { skip }, async () => {
  const { sub, course, plan } = await bookedWithPlan(3);
  await order('ord-pf-3', course, 400, sub);
  await pool.query(
    `INSERT INTO payment_proofs (id, tenant_id, order_id, subscriber_id, course_id, item_type, amount, currency, payment_method, status, second_review_required, risk_level)
     VALUES ('pp-pf-3', ?, 'ord-pf-3', ?, ?, 'course', 400, 'EGP', 'instapay', 'PENDING', 0, 'standard')`, [T, sub, course]);
  const res = await app.call('PATCH', '/api/admin/payment-proofs/pp-pf-3', { session: accountant, body: { action: 'approve' } });
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(await firstPaid(plan), { paid: true, by: 'proof-pp-pf-3', secondOpen: true });
});

test('a first instalment paid by card on the site gets a plan for the rest', { skip }, async () => {
  const { finalisePaymobOrder } = require('../../lib/paymobFinalise');
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('co-pf-site', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 4000)", [T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id, is_active, created_at) VALUES ('sub-pf-site', ?, 'عميلة', '01066623199', 'ONLINE_EGYPT', 'branch-online-egypt', 1, NOW())", [T]);
  await order('ord-pf-site', 'co-pf-site', 1000, 'sub-pf-site', JSON.stringify({ payMode: 'installment', planTotal: 4000 }));
  await finalisePaymobOrder('ord-pf-site', 'TX-PF-SITE', null, T);
  const plan = await one("SELECT total_amount, currency, status FROM installment_plans WHERE tenant_id=? AND subscriber_id='sub-pf-site' AND course_id='co-pf-site'", [T]);
  assert.ok(plan, 'the 3,000 left has a plan, so the client is reminded of it');
  assert.equal(Number(plan.total_amount), 3000);
});
