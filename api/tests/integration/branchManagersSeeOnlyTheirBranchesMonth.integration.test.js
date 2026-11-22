'use strict';
/**
 * 22 Nov 2026, the owner: the Dokki and Tagamoa managers «عندهم صلاحيات كتير وده غلط». The accounts shell, the waiting-bookings queue with «ربط واعتماد», the boxes page, the reports
 * and every company-wide or old figure are not theirs: those routes refuse them. What they get is their own branch's cash box and visa box, and their branch's month — bookings,
 * course money received, expenses — worked out on the server (GET /api/admin/branch-books/summary). The Dokki desk (the review of the desk boxes) keeps working.
 * Real MariaDB, over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-branch-books-it';
let pool; let app; let dokki; let tagamoa; let admin; let accountant;

const pay = (id, { branch = 'DAQQI', method, amount, type = 'COURSE', days = 0, status = 'paid', instalment = 0 }) => pool.query(
  `INSERT INTO payments (id, tenant_id, subscriber_id, amount, currency, amount_egp, payment_type, payment_method, status, is_installment, date, branch, branch_id)
   VALUES (?, ?, ?, ?, 'EGP', ?, ?, ?, ?, ?, DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? DAY), ?, ?)`,
  [id, T, branch === 'DAQQI' ? 'sub-bb-d' : 'sub-bb-t', amount, amount, type, method, status, instalment, days, branch, branch === 'DAQQI' ? 'branch-daqqi' : 'branch-tagamoa']);
const spend = (id, branchId, amount, days = 0) => pool.query(
  `INSERT INTO expenses (id, tenant_id, category, description, amount, currency, amount_egp, date, branch_id)
   VALUES (?, ?, 'RENT', 'مصروف', ?, 'EGP', ?, DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? DAY), ?)`, [id, T, amount, amount, days, branchId]);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  for (const [id, branch, branchId] of [['sub-bb-d', 'DAQQI', 'branch-daqqi'], ['sub-bb-t', 'TAGAMOA', 'branch-tagamoa']]) {
    await pool.query(
      `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at)
       VALUES (?, ?, 'عميلة', ?, ?, ?, ?, 1, UTC_TIMESTAMP())`, [id, T, id === 'sub-bb-d' ? '01077700001' : '01077700002', `${id}@example.test`, branch, branchId]);
  }
  await pay('pay-bb-cash', { method: 'خزنة الدقي - كاش', amount: 1000 });
  await pay('pay-bb-visa', { method: 'فيزا الدقي', amount: 300, instalment: 1 });
  await pay('pay-bb-cert', { method: 'خزنة الدقي - كاش', amount: 200, type: 'CERTIFICATE' });
  await pay('pay-bb-old', { method: 'انستا باي', amount: 999, days: 45 });
  await pay('pay-bb-wait', { method: 'انستا باي', amount: 400, status: 'pending' });
  await pay('pay-bb-tag', { branch: 'TAGAMOA', method: 'كاش التجمع', amount: 700 });
  await spend('exp-bb-d1', 'branch-daqqi', 150);
  await spend('exp-bb-d2', 'branch-daqqi', 80, 45);
  await spend('exp-bb-t1', 'branch-tagamoa', 60);
  app = await startApp(pool);
  dokki = await signInStaff(pool, app, { tenantId: T, id: 'st-bb-dokki', role: 'DAQQI_MANAGER', name: 'مديرة الدقي', branchId: 'branch-daqqi' });
  tagamoa = await signInStaff(pool, app, { tenantId: T, id: 'st-bb-tag', role: 'TAGAMOA_MANAGER', name: 'مدير التجمع', branchId: 'branch-tagamoa' });
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-bb-admin', role: 'ADMIN', name: 'المدير' });
  accountant = await signInStaff(pool, app, { tenantId: T, id: 'st-bb-acc', role: 'ACCOUNTANT', name: 'المحاسب' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

const get = (session, path) => app.call('GET', path, { session });

test('the Dokki manager gets the two boxes and the current month of the Dokki branch, and nothing of the company', { skip }, async () => {
  const res = await get(dokki, '/api/admin/branch-books/summary');
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.branch, 'DAQQI');
  assert.match(res.body.month, /^\d{4}-\d{2}$/);
  assert.equal(res.body.boxes.cash.balance, 1200, 'the cash box: 1000 course + 200 certificate');
  assert.equal(res.body.boxes.visa.balance, 300);
  assert.equal(res.body.bookings.count, 1, 'a booking is the first payment of an item, not an instalment, and not certificate money');
  assert.equal(res.body.received.total, 1300, 'course money of this month: the instalment counts, the certificate, the old payment and the one still waiting do not');
  assert.equal(res.body.certificates.total, 200, 'certificate money is its own line');
  assert.equal(res.body.expenses.total, 150, 'this month\'s branch expenses only');
  for (const key of ['balances', 'partners', 'totals', 'general', 'unboxedExpenses']) assert.equal(JSON.stringify(res.body).includes(`"${key}"`), false, `no company figure: ${key}`);
});

test('the Tagamoa manager gets his own branch only, and is refused the other one', { skip }, async () => {
  const res = await get(tagamoa, '/api/admin/branch-books/summary');
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.branch, 'TAGAMOA');
  assert.equal(res.body.boxes.cash.balance, 700);
  assert.equal(res.body.boxes.visa.balance, 0);
  assert.equal(res.body.received.total, 700);
  assert.equal(res.body.bookings.count, 1);
  assert.equal(res.body.expenses.total, 60);
  assert.equal((await get(tagamoa, '/api/admin/branch-books/summary?branch=DAQQI')).status, 403);
  assert.equal((await get(dokki, '/api/admin/branch-books/summary?branch=TAGAMOA')).status, 403);
});

test('the accounts shell, the boxes page, the reports and the approvals answer the two managers 403', { skip }, async () => {
  const reads = [
    '/api/admin/finance/boxes', '/api/admin/finance/boxes?branch=DAQQI', '/api/admin/finance/summary/options', '/api/admin/finance/rep-commissions',
    '/api/admin/payments', '/api/admin/payments/summary', '/api/admin/payment-proofs', '/api/admin/financial/pnl?from=2000-01-01&to=2099-01-01',
    '/api/admin/subscriber-requests?status=pending', '/api/admin/incoming-transfers',
  ];
  for (const session of [dokki, tagamoa]) {
    for (const path of reads) assert.equal((await get(session, path)).status, 403, `${session.staffId} ${path}`);
    const approve = await app.call('POST', '/api/admin/subscriber-requests/none/approve', { session, body: {} });
    assert.equal(approve.status, 403, `${session.staffId} approve: ${approve.text}`);
    const status = await app.call('PATCH', '/api/admin/payments/pay-bb-wait/status', { session, body: { status: 'paid' } });
    assert.equal(status.status, 403, `${session.staffId} link and approve: ${status.text}`);
  }
  const [[wait]] = await pool.query("SELECT status FROM payments WHERE id='pay-bb-wait'");
  assert.equal(wait.status, 'pending', 'nothing was approved');
});

test('the Dokki desk still works: the review lists only the desk boxes, and «تأكيد» is kept', { skip }, async () => {
  const review = await get(dokki, '/api/admin/payments/review?branch=daqqi&desk=1&status=all');
  assert.equal(review.status, 200, review.text);
  assert.deepEqual(review.body.rows.map(row => row.id).sort(), ['pay-bb-cash', 'pay-bb-cert', 'pay-bb-visa']);
  const everything = await get(dokki, '/api/admin/payments/review?status=all&limit=200');
  assert.equal(everything.status, 200, everything.text);
  assert.deepEqual(everything.body.rows.map(row => row.id).sort(), ['pay-bb-cash', 'pay-bb-cert', 'pay-bb-visa'], 'the manager is held to the desk boxes even when the screen does not ask');
  const confirm = await app.call('POST', '/api/admin/payments/pay-bb-cash/branch-review', { session: dokki, body: { action: 'confirm' } });
  assert.equal(confirm.status, 200, confirm.text);
});

test('admin and the accountant keep what they had', { skip }, async () => {
  for (const session of [admin, accountant]) {
    for (const path of ['/api/admin/finance/boxes', '/api/admin/finance/boxes?branch=DAQQI', '/api/admin/payments/review?status=all', '/api/admin/payment-proofs', '/api/admin/subscriber-requests?status=pending']) {
      assert.equal((await get(session, path)).status, 200, `${session.staffId} ${path}`);
    }
  }
  const boxes = await get(accountant, '/api/admin/finance/boxes');
  assert.ok(boxes.body.balances, 'the accountant still sees the institute\'s balances');
  assert.equal((await get(admin, '/api/admin/branch-books/summary?branch=DAQQI')).status, 200, 'admin may open a branch\'s summary');
  assert.equal((await get(accountant, '/api/admin/branch-books/summary?branch=DAQQI')).status, 403, 'the summary is the branch manager\'s screen');
});
