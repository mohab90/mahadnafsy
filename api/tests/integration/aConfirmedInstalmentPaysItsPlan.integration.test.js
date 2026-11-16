'use strict';
/**
 * A payment marked as an instalment that the accountant confirms pays its instalment plan (16 Nov 2026 full test: the first instalment was confirmed and the client
 * still read «🔴 قسط مستحق» and «اتدفع من الخطة 0»); a second plan for a course that has an open one is refused; and a plan made while a payment awaits confirmation
 * does not collect that payment twice. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-confplan-it';
const SUB = 'sub-cp-1'; const COURSE = 'co-cp-1';
let pool; let plansRouter; let payRouter;

const asList = value => (Array.isArray(value) ? value : JSON.parse(value));
const ADMIN = { isSuperAdmin: true, staffRecord: null };

async function call(router, method, path, { params = {}, body = {}, who = ADMIN } = {}) {
  const layer = router.stack.find(item => item.route?.path === path && item.route.methods[method]);
  assert.ok(layer, `${method} ${path}`);
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; }, set() { return this; } };
  const req = { params, body, query: {}, headers: {}, tenantId: T, user: { uid: 'u', email: 'boss@example.test' }, ip: '127.0.0.1', get: () => undefined, ...who };
  for (const handle of layer.route.stack.map(entry => entry.handle).filter(fn => !['requireAuth', 'requireAdminOrStaff'].includes(fn.name))) {
    let advanced = false;
    await handle(req, res, () => { advanced = true; });
    if (!advanced) break;
  }
  return res;
}

async function clean() {
  await pool.query('DELETE FROM journal_entry_lines WHERE entry_id IN (SELECT id FROM journal_entries WHERE tenant_id=?)', [T]).catch(() => {});
  for (const table of ['journal_entries', 'payment_audit_log', 'financial_audit_log', 'crm_commissions', 'instructor_fees', 'entitlement_events', 'enrollments', 'outbox', 'finance_outbox',
    'installment_entries', 'installment_plans', 'payments', 'subscribers', 'courses', 'staff', 'tenant_settings', 'receipt_counters']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  }
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  plansRouter = require('../../routes/installments');
  payRouter = require('../../routes/core/financepay');
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp)
     VALUES (?, ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 5000)`, [COURSE, T]);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id) VALUES (?, ?, 'عميل', '01019300002', 'ONLINE_EGYPT', 'branch-online-egypt')`, [SUB, T]);
});
after(async () => {
  if (!ENABLED) return;
  await clean();
  await pool.end();
});

const makePlan = () => call(plansRouter, 'post', '/api/admin/subscribers/:subscriberId/installment-plans', {
  params: { subscriberId: SUB },
  body: { courseId: COURSE, title: 'خطة', totalAmount: 5000, currency: 'EGP', entries: [{ amount: 1666, dueDate: '2026-11-01' }, { amount: 1666, dueDate: '2026-12-01' }, { amount: 1668, dueDate: '2027-01-01' }] },
});

const pending = (id, amount) => pool.query(
  `INSERT INTO payments (id, subscriber_id, course_id, amount, currency, payment_type, payment_method, is_installment, course_expected, date, status, source, tenant_id, branch, branch_id, staff_id, staff_name)
   VALUES (?, ?, ?, ?, 'EGP', 'COURSE', 'فودافون كاش', 1, 5000, CURDATE(), 'pending', 'manual', ?, 'ONLINE_EGYPT', 'branch-online-egypt', 'st-someone', 'موظف')`,
  [id, SUB, COURSE, amount, T]);

test('a confirmed instalment payment pays the plan: the entry is paid, nothing is overdue, and the plan still adds up', { skip }, async () => {
  const plan = await makePlan();
  assert.equal(plan.statusCode, 200, JSON.stringify(plan.body));
  await pending('pay-cp-1', 1666);
  const res = await call(payRouter, 'patch', '/api/admin/payments/:id/status', { params: { id: 'pay-cp-1' }, body: { status: 'paid', paymentMethod: 'فودافون كاش' } });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const [[row]] = await pool.query('SELECT paid_count, payment_ids, total_amount FROM installment_plans WHERE id=? AND tenant_id=?', [plan.body.id, T]);
  assert.equal(Number(row.paid_count), 1, 'the plan says one instalment is paid');
  assert.equal(asList(row.payment_ids)[0], 'pay-cp-1');
  const [entries] = await pool.query('SELECT seq, paid FROM installment_entries WHERE tenant_id=? AND plan_id=? ORDER BY seq', [T, plan.body.id]);
  assert.deepEqual(entries.map(entry => [Number(entry.seq), Number(entry.paid)]), [[0, 1], [1, 0], [2, 0]], 'the instalment row beside it is paid, so it is no longer overdue');
  assert.equal(Number(row.total_amount), 5000, 'the plan still adds up to the price: 1,666 paid + 3,334 to go');
});

test('a second plan for a course with an open plan is refused', { skip }, async () => {
  const again = await makePlan();
  assert.equal(again.statusCode, 409, JSON.stringify(again.body));
  assert.equal(again.body.code, 'PLAN_ALREADY_OPEN');
  const [[count]] = await pool.query('SELECT COUNT(*) AS n FROM installment_plans WHERE tenant_id=?', [T]);
  assert.equal(Number(count.n), 1);
});

test('a payment awaiting confirmation is not collected twice: confirming it brings the plan down to what is left', { skip }, async () => {
  await pool.query('DELETE FROM installment_entries WHERE tenant_id=?', [T]);
  await pool.query('DELETE FROM installment_plans WHERE tenant_id=?', [T]);
  await pool.query("UPDATE payments SET status='failed' WHERE tenant_id=?", [T]);
  const plan = await makePlan();
  assert.equal(plan.statusCode, 200, JSON.stringify(plan.body));
  await pending('pay-cp-2', 1000);
  const res = await call(payRouter, 'patch', '/api/admin/payments/:id/status', { params: { id: 'pay-cp-2' }, body: { status: 'paid', paymentMethod: 'فودافون كاش' } });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const [[row]] = await pool.query('SELECT installment_amounts, paid_amounts FROM installment_plans WHERE id=? AND tenant_id=?', [plan.body.id, T]);
  const amounts = asList(row.installment_amounts).map(Number);
  const paid = asList(row.paid_amounts).map(value => Number(value) || 0);
  const open = amounts.reduce((sum, amount, i) => sum + amount - paid[i], 0);
  assert.equal(Math.round(open), 4000, `the plan asks for 4,000 more, not 5,000: ${row.installment_amounts} / ${row.paid_amounts}`);
});
