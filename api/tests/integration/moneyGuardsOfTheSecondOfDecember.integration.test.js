'use strict';
/**
 * The money the 2 Dec 2026 live test let through (Real MariaDB):
 *   - a booking or a correction past the item's agreed price (99,999 on 3,300 left; a correction to 500,000 on a 2,800 course);
 *   - a back-dated payment's void dated today, which put the cockpit's December at −500,000;
 *   - a refund's own row voided alone, leaving its refund granted and the payment it came from undeletable;
 *   - a voided instalment that stayed «paid» on its plan.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const TENANT = 'tenant-moneyguard-it';
const SUB = 'sub-mg-1';
let pool; let payments; let corrections;

const ADMIN = { id: 'st-mg-adm', name: 'الأدمن', role: 'admin', permissions: '["manage_payments","manage_financial"]' };
async function call(router, method, route, { params = {}, body = {}, staff = null } = {}) {
  const layer = router.stack.find(item => item.route?.path === route && item.route.methods[method]);
  assert.ok(layer, `${method} ${route}`);
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; }, set() { return this; } };
  const req = {
    params, body, query: {}, headers: {}, tenantId: TENANT, user: { uid: 'u', email: 'boss@example.test' },
    staffRecord: staff, isSuperAdmin: !staff, ip: '127.0.0.1', get: () => undefined,
  };
  const handlers = layer.route.stack.map(entry => entry.handle).filter(fn => !['requireAuth', 'requireAdminOrStaff'].includes(fn.name));
  for (const handle of handlers) {
    let advanced = false;
    await handle(req, res, () => { advanced = true; });
    if (!advanced) break;
  }
  return res;
}

async function clean() {
  await pool.query('DELETE FROM journal_entry_lines WHERE entry_id IN (SELECT id FROM journal_entries WHERE tenant_id=?)', [TENANT]).catch(() => {});
  for (const table of ['journal_entries', 'payment_audit_log', 'financial_audit_log', 'crm_commissions', 'instructor_fees', 'financial_documents', 'installment_entries',
    'installment_plans', 'refunds', 'accounting_periods', 'entitlement_events', 'enrollments', 'orders', 'payments', 'subscribers', 'courses', 'tenant_settings', 'outbox']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [TENANT]).catch(() => {});
  }
}

let tx = 0;
const pay = (amount, extra = {}) => call(payments, 'post', '/api/admin/subscriber-payments', {
  body: { subscriber_id: SUB, payment: { amount, currency: 'EGP', paymentType: 'course', courseId: 'co-mg-1', paymentMethod: 'كاش', status: 'paid', transactionId: `TX-MG-${++tx}`, ...extra } },
});
const voidIt = id => call(corrections, 'delete', '/api/admin/payments/:id', { params: { id }, body: { reason: 'اتسجلت بالغلط' }, staff: ADMIN });
const live = async () => (await pool.query('SELECT id, amount FROM payments WHERE tenant_id=? AND deleted_at IS NULL ORDER BY created_at, id', [TENANT]))[0];

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [TENANT, TENANT]);
  payments = require('../../routes/subscriber-payments');
  corrections = require('../../routes/payment-corrections');
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp)
     VALUES ('co-mg-1', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 1000)`, [TENANT]);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id) VALUES (?, ?, 'عميل', '1019000093', 'ONLINE_EGYPT', 'branch-online-egypt')`, [SUB, TENANT]);
});
after(async () => {
  if (!ENABLED) return;
  await clean();
  await pool.end();
});

// 3 Dec 2026, the owner: «اي دفعه اكبر من المتبقي خصوصا في مدفوعات قبل السيستم لازم نقبلها لانها مدفوعات غير موكدة» — what is left on an item is not proven, so a
// booking or a correction above it is taken (the 2 Dec guard is gone).
test('a booking and a correction above what is left on the item are taken', { skip }, async () => {
  const first = await pay(600);
  assert.equal(first.statusCode, 200, JSON.stringify(first.body));
  const corrected = await call(corrections, 'patch', '/api/admin/payments/:id', { params: { id: first.body.id }, body: { amount: 1500, reason: 'تعديل' } });
  assert.equal(corrected.statusCode, 200, JSON.stringify(corrected.body));
  const over = await pay(600);
  assert.equal(over.statusCode, 200, JSON.stringify(over.body));
  assert.deepEqual((await live()).map(row => Number(row.amount)).sort((a, b) => a - b), [600, 1500]);
  assert.equal((await voidIt(over.body.id)).statusCode, 200);
  assert.equal((await voidIt(corrected.body.newId)).statusCode, 200);
});
test('a payment entered by mistake comes out of the day it was booked on; out of a closed month it is not voided at all', { skip }, async () => {
  // Within the year a payment may be dated back (lib/paymentDateWindow.js): about four and two months ago.
  const { cairoToday, addDaysToDateOnly } = require('../../lib/dates');
  const earlier = addDaysToDateOnly(cairoToday(), -120); const later = addDaysToDateOnly(cairoToday(), -60);
  const booked = await pay(100, { at: earlier });
  assert.equal(booked.statusCode, 200, JSON.stringify(booked.body));
  const voided = await voidIt(booked.body.id);
  assert.equal(voided.statusCode, 200, JSON.stringify(voided.body));
  const [[open]] = await pool.query("SELECT DATE_FORMAT(entry_date, '%Y-%m-%d') AS day FROM journal_entries WHERE tenant_id=? AND ref_type='payment_void' AND ref_id=?", [TENANT, booked.body.id]);
  assert.equal(open.day, earlier);

  const closedOne = await pay(100, { at: later });
  assert.equal(closedOne.statusCode, 200, JSON.stringify(closedOne.body));
  await pool.query("INSERT INTO accounting_periods (id, tenant_id, period_label, status) VALUES ('ap-mg-1', ?, ?, 'closed')", [TENANT, later.slice(0, 7)]);
  // A closed month keeps its figures (7 Dec 2026 review, L1): the payment is not voided out of it; money going back is a refund dated today.
  const refused = await voidIt(closedOne.body.id);
  assert.equal(refused.statusCode, 409, JSON.stringify(refused.body));
  assert.equal(refused.body.code, 'PERIOD_CLOSED');
  const [[still]] = await pool.query('SELECT deleted_at FROM payments WHERE id=?', [closedOne.body.id]);
  assert.equal(still.deleted_at, null, 'the payment stays in its closed month');
  await pool.query("DELETE FROM accounting_periods WHERE id='ap-mg-1'");
  await pool.query('DELETE FROM payments WHERE id=?', [closedOne.body.id]); // the next tests start from a course nobody paid for
  await pool.query('DELETE FROM installment_plans WHERE tenant_id=?', [TENANT]); // ...and with no plan: the booking above made one itself (lib/installmentAuto.js)
});

test('a refund\'s own row is not voided alone', { skip }, async () => {
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, currency, payment_type, payment_method, date, status, source)
     VALUES ('pay-mg-refund', ?, ?, 'co-mg-1', -50, 'EGP', 'COURSE', 'كاش', CURDATE(), 'paid', 'refund')`, [TENANT, SUB]);
  const res = await voidIt('pay-mg-refund');
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.code, 'REFUND_ROW');
  await pool.query("DELETE FROM payments WHERE id='pay-mg-refund'");
});

test('a voided instalment is open again on its plan, and the plan can go', { skip }, async () => {
  await pool.query(
    `INSERT INTO installment_plans (id, tenant_id, subscriber_id, course_id, title, total_amount, currency, installments_count, paid_count,
       installment_amounts, due_dates, paid_dates, payment_ids, paid_amounts, status, created_at)
     VALUES ('plan-mg-1', ?, ?, 'co-mg-1', 'خطة', 1000, 'EGP', 2, 0, '[500,500]', '["2026-12-10","2027-01-10"]', '[null,null]', '[null,null]', '[null,null]', 'active', NOW())`, [TENANT, SUB]);
  const first = await pay(500);
  assert.equal(first.statusCode, 200, JSON.stringify(first.body));
  const plan = async () => (await pool.query('SELECT paid_count, paid_dates, paid_amounts, payment_ids, status, total_amount FROM installment_plans WHERE id=?', ['plan-mg-1']))[0][0];
  assert.equal(Number((await plan()).paid_count), 1);
  assert.equal((await voidIt(first.body.id)).statusCode, 200);
  const after = await plan();
  assert.equal(Number(after.paid_count), 0, JSON.stringify(after));
  assert.equal(after.status, 'active');
  assert.equal(Number(after.total_amount), 1000);
  assert.ok(!String(after.payment_ids).includes(first.body.id));

  // One that paid the whole plan reopens it.
  const whole = await pay(1000);
  assert.equal(whole.statusCode, 200, JSON.stringify(whole.body));
  assert.equal((await plan()).status, 'completed');
  assert.equal((await voidIt(whole.body.id)).statusCode, 200);
  const reopened = await plan();
  assert.equal(reopened.status, 'active', JSON.stringify(reopened));
  assert.equal(Number(reopened.paid_count), 0);
});
