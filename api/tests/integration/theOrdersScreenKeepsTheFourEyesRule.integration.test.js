'use strict';
/**
 * A payment of 50,000 EGP or more needs a second reviewer, and the Orders screen's «تأكيد» is one more way to approve it (POST /api/admin/orders/:id/confirm-payment):
 * it used to book the money on one person's word and leave the receipt pending for ever (shown as overdue). Now it takes the receipt's review step — the first approval
 * is recorded, a second person confirms — marks the receipt approved, and a collection officer approves nobody's. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-four-eyes-it';
const COURSE = 'co-fe-1';
let pool; let app; let first; let second; let collection;

const one = async (sql, params) => (await pool.query(sql, params))[0][0];
// Each order is for a course of its own: a payment is held to what is left on its course (lib/orderPaymentConfirmation.js), and the first one pays this one in full.
async function order(id, amount, withProof) {
  const course = id === 'ord-fe-big' ? COURSE : `${COURSE}-${id}`;
  if (course !== COURSE) {
    await pool.query(
      `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp)
       VALUES (?, ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 60000)`, [course, T]);
  }
  await pool.query(
    `INSERT INTO orders (id, tenant_id, type, item_id, item_title, amount, currency, payment_method, customer_name, status, subscriber_id, course_id, staff_id, created_at)
     VALUES (?, ?, 'course', ?, 'كورس', ?, 'EGP', 'cash', 'عميلة', 'pending', 'sub-fe-1', ?, 'st-fe-rep', UTC_TIMESTAMP())`, [id, T, course, amount, course]);
  if (withProof) {
    await pool.query(
      `INSERT INTO payment_proofs (id, tenant_id, order_id, subscriber_id, course_id, item_type, amount, currency, payment_method, status, second_review_required, risk_level)
       VALUES (?, ?, ?, 'sub-fe-1', ?, 'course', ?, 'EGP', 'instapay', 'PENDING', ?, ?)`, [`pp-${id}`, T, id, course, amount, amount >= 50000 ? 1 : 0, amount >= 50000 ? 'high' : 'standard']);
  }
}
const confirm = (session, id) => app.call('POST', `/api/admin/orders/${id}/confirm-payment`, { session, body: {} });
const statusOf = async id => String((await one('SELECT status FROM orders WHERE id=?', [id])).status).toLowerCase();

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp)
     VALUES (?, ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 60000)`, [COURSE, T]);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at)
     VALUES ('sub-fe-1', ?, 'عميلة', '01044400001', 'fe1@example.test', 'ONLINE_EGYPT', 'branch-online-egypt', 1, UTC_TIMESTAMP())`, [T]);
  app = await startApp(pool);
  first = await signInStaff(pool, app, { tenantId: T, id: 'st-fe-a', role: 'ACCOUNTANT', name: 'محاسب أول' });
  second = await signInStaff(pool, app, { tenantId: T, id: 'st-fe-b', role: 'ACCOUNTANT', name: 'محاسب ثان' });
  collection = await signInStaff(pool, app, { tenantId: T, id: 'st-fe-col', role: 'COLLECTION', name: 'تحصيل' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('a payment over the threshold is confirmed by two different people, and the receipt follows', { skip }, async () => {
  await order('ord-fe-big', 60000, true);
  const one_ = await confirm(first, 'ord-fe-big');
  assert.equal(one_.status, 200, one_.text);
  assert.equal(one_.body.pendingSecondApproval, true, 'the first approval is recorded, nothing is booked');
  assert.equal(await statusOf('ord-fe-big'), 'pending');
  assert.equal((await one("SELECT first_reviewer_id FROM payment_proofs WHERE id='pp-ord-fe-big'")).first_reviewer_id, 'st-fe-a');

  const same = await confirm(first, 'ord-fe-big');
  assert.equal(same.status, 409, same.text);
  assert.equal(same.body.code, 'SECOND_REVIEWER_REQUIRED');
  assert.equal(await statusOf('ord-fe-big'), 'pending');

  const done = await confirm(second, 'ord-fe-big');
  assert.equal(done.status, 200, done.text);
  assert.ok(done.body.paymentId);
  assert.equal(await statusOf('ord-fe-big'), 'paid');
  assert.equal((await one("SELECT status FROM payment_proofs WHERE id='pp-ord-fe-big'")).status, 'APPROVED', 'not left pending to show as overdue');
});

test('an ordinary amount is confirmed by one person and its receipt is approved with it', { skip }, async () => {
  await order('ord-fe-small', 3000, true);
  const done = await confirm(first, 'ord-fe-small');
  assert.equal(done.status, 200, done.text);
  assert.equal(done.body.pendingSecondApproval, undefined);
  assert.equal(await statusOf('ord-fe-small'), 'paid');
  assert.equal((await one("SELECT status FROM payment_proofs WHERE id='pp-ord-fe-small'")).status, 'APPROVED');
});

test('a collection officer approves nobody\'s payment', { skip }, async () => {
  await order('ord-fe-col', 3000, false);
  const refused = await confirm(collection, 'ord-fe-col');
  assert.equal(refused.status, 403, refused.text);
  assert.equal(refused.body.code, 'COLLECTION_CANNOT_APPROVE');
  assert.equal(await statusOf('ord-fe-col'), 'pending');
});

test('an order over the threshold with no receipt uploaded is held to the same two people, by its own amount', { skip }, async () => {
  await order('ord-fe-norcpt', 55000, false);
  const firstTry = await confirm(first, 'ord-fe-norcpt');
  assert.equal(firstTry.status, 200, firstTry.text);
  assert.equal(firstTry.body.pendingSecondApproval, true, 'the first approval is recorded, nothing is booked');
  assert.equal(await statusOf('ord-fe-norcpt'), 'pending');
  assert.equal((await one("SELECT first_approver_id FROM orders WHERE id='ord-fe-norcpt'")).first_approver_id, 'st-fe-a');

  const same = await confirm(first, 'ord-fe-norcpt');
  assert.equal(same.status, 409, same.text);
  assert.equal(same.body.code, 'SECOND_REVIEWER_REQUIRED');
  assert.match(same.body.error, /[؀-ۿ]/, 'the refusal is written in Arabic like the other refusals on this screen');
  assert.equal(await statusOf('ord-fe-norcpt'), 'pending');

  const done = await confirm(second, 'ord-fe-norcpt');
  assert.equal(done.status, 200, done.text);
  assert.ok(done.body.paymentId);
  assert.equal(await statusOf('ord-fe-norcpt'), 'paid');
});

test('an order under the threshold with no receipt is still confirmed by one person', { skip }, async () => {
  await order('ord-fe-norcpt-small', 3000, false);
  const done = await confirm(first, 'ord-fe-norcpt-small');
  assert.equal(done.status, 200, done.text);
  assert.equal(done.body.pendingSecondApproval, undefined);
  assert.equal(await statusOf('ord-fe-norcpt-small'), 'paid');
});
