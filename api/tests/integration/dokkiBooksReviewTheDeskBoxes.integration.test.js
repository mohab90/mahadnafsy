'use strict';
/**
 * 19 Nov 2026, the owner: «مراجعة الدفعات» in the Dokki books shows only the Dokki cash box and the Dokki visa; each has «تأكيد» (checked against the
 * receipts) and «ملاحظة» (kept and shown); what the branch confirmed shows in the accountant's review as reviewed by Dokki.
 * Real MariaDB, over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, signInCustomer, ensureTenant } = require('./support/http');

const T = 'tenant-dokki-desk-review-it';
let pool; let app; let dokki; let accountant; let tagamoa;

const pay = (id, method, status = 'paid', branch = 'DAQQI') => pool.query(
  `INSERT INTO payments (id, tenant_id, subscriber_id, amount, currency, payment_type, payment_method, status, date, branch, branch_id)
   VALUES (?, ?, 'sub-ddr-1', 500, 'EGP', 'COURSE', ?, ?, CURDATE(), ?, ?)`,
  [id, T, method, status, branch, branch === 'DAQQI' ? 'branch-daqqi' : 'branch-tagamoa']);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at)
     VALUES ('sub-ddr-1', ?, 'عميلة الدقي', '01044400011', 'ddr1@example.test', 'DAQQI', 'branch-daqqi', 1, UTC_TIMESTAMP())`, [T]);
  await pay('pay-ddr-cash', 'خزنة الدقي');
  await pay('pay-ddr-visa', 'فيزا الدقي');
  await pay('pay-ddr-insta', 'خزنة الدقي - انستا باي');
  await pay('pay-ddr-vodafone', 'فودافون كاش', 'pending');
  await pay('pay-ddr-tagamoa', 'كاش', 'paid', 'TAGAMOA');
  app = await startApp(pool);
  dokki = await signInStaff(pool, app, { tenantId: T, id: 'st-ddr-dokki', role: 'DAQQI_MANAGER', name: 'مديرة الدقي', branchId: 'branch-daqqi' });
  accountant = await signInStaff(pool, app, { tenantId: T, id: 'st-ddr-acc', role: 'ACCOUNTANT', name: 'المحاسب' });
  tagamoa = await signInStaff(pool, app, { tenantId: T, id: 'st-ddr-tag', role: 'TAGAMOA_MANAGER', name: 'مدير التجمع', branchId: 'branch-tagamoa' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

const review = (session, query) => app.call('GET', `/api/admin/payments/review?${query}`, { session });

test('the Dokki books list only the Dokki cash box and the Dokki visa', { skip }, async () => {
  const res = await review(dokki, 'branch=daqqi&desk=1&status=all');
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(res.body.rows.map(row => row.id).sort(), ['pay-ddr-cash', 'pay-ddr-visa']);
  assert.equal(res.body.total, 2);
});

test('«تأكيد» and «ملاحظة» are kept, and the accountant sees what Dokki confirmed', { skip }, async () => {
  const confirm = await app.call('POST', '/api/admin/payments/pay-ddr-cash/branch-review', { session: dokki, body: { action: 'confirm' } });
  assert.equal(confirm.status, 200, confirm.text);
  assert.equal(confirm.body.branchReviewedBy, 'مديرة الدقي');
  const note = await app.call('POST', '/api/admin/payments/pay-ddr-visa/branch-review', { session: dokki, body: { action: 'note', note: 'الإيصال ناقص توقيع' } });
  assert.equal(note.status, 200, note.text);
  const again = await review(dokki, 'branch=daqqi&desk=1&status=all');
  const visa = again.body.rows.find(row => row.id === 'pay-ddr-visa');
  assert.equal(visa.branchReviewNote, 'الإيصال ناقص توقيع');
  assert.equal(visa.branchReviewedAt, null);
  const general = await review(accountant, 'status=all&branchReview=done');
  assert.equal(general.status, 200, general.text);
  assert.deepEqual(general.body.rows.map(row => [row.id, row.branchReviewedBy]), [['pay-ddr-cash', 'مديرة الدقي']]);
  const waiting = await review(accountant, 'status=all&branchReview=waiting');
  assert.ok(!waiting.body.rows.some(row => row.id === 'pay-ddr-cash'));
  // 25 Nov 2026: the accounts' review tab is gone; the payments page carries the mark.
  const owner = await signInStaff(pool, app, { tenantId: T, id: 'st-ddr-admin', role: 'ADMIN', name: 'المدير' });
  const desk = await app.call('GET', '/api/staff/payments?limit=50', { session: owner });
  assert.equal(desk.status, 200, desk.text);
  assert.equal(desk.body.rows.find(row => row.id === 'pay-ddr-cash')?.branchReviewedBy, 'مديرة الدقي');
  assert.equal(desk.body.rows.find(row => row.id === 'pay-ddr-visa')?.branchReviewedBy, null, 'a note is not a review');
});

test('a transfer, a waiting payment or another branch\'s payment is not reviewed here', { skip }, async () => {
  const insta = await app.call('POST', '/api/admin/payments/pay-ddr-insta/branch-review', { session: dokki, body: { action: 'confirm' } });
  assert.equal(insta.status, 409, insta.text);
  assert.equal(insta.body.code, 'NOT_DESK_BOX');
  const other = await app.call('POST', '/api/admin/payments/pay-ddr-cash/branch-review', { session: tagamoa, body: { action: 'note', note: 'x' } });
  assert.equal(other.status, 404, other.text);
  const empty = await app.call('POST', '/api/admin/payments/pay-ddr-visa/branch-review', { session: dokki, body: { action: 'note', note: ' ' } });
  assert.equal(empty.status, 400);
});

test('only the finance roles review: a rep, a customer and nobody signed in are refused; a second «تأكيد» keeps the first', { skip }, async () => {
  const rep = await signInStaff(pool, app, { tenantId: T, id: 'st-ddr-rep', role: 'SALES', name: 'مندوب', branchId: 'branch-daqqi' });
  const customer = await signInCustomer(pool, app, { tenantId: T, id: 'sub-ddr-cust' });
  const before = (await pool.query('SELECT COUNT(*) AS n FROM payment_branch_reviews WHERE tenant_id=?', [T]))[0][0].n;
  for (const session of [rep, customer]) {
    const res = await app.call('POST', '/api/admin/payments/pay-ddr-visa/branch-review', { session, body: { action: 'confirm' } });
    assert.ok([401, 403].includes(res.status), `refused (${res.status})`);
  }
  assert.equal((await app.call('POST', '/api/admin/payments/pay-ddr-visa/branch-review', { body: { action: 'confirm' } })).status, 401);
  assert.equal((await pool.query('SELECT COUNT(*) AS n FROM payment_branch_reviews WHERE tenant_id=?', [T]))[0][0].n, before, 'nothing was written');
  const first = await app.call('POST', '/api/admin/payments/pay-ddr-visa/branch-review', { session: dokki, body: { action: 'confirm' } });
  const second = await app.call('POST', '/api/admin/payments/pay-ddr-visa/branch-review', { session: accountant, body: { action: 'confirm' } });
  assert.equal(first.body.branchReviewedBy, 'مديرة الدقي');
  assert.equal(second.body.branchReviewedBy, 'مديرة الدقي', 'the first confirmation stands');
  assert.equal((await pool.query('SELECT COUNT(*) AS n FROM payment_branch_reviews WHERE tenant_id=? AND payment_id=?', [T, 'pay-ddr-visa']))[0][0].n, 1);
});

test('the cards count every matching row on the server', { skip }, async () => {
  const res = await review(accountant, 'status=all');
  assert.equal(res.body.summary.pendingCount, 1);
  assert.equal(res.body.summary.pendingByCurrency.EGP, 500);
});
