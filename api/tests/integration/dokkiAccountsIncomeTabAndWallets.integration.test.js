'use strict';
/**
 * 25 Nov 2026, the owner, for the Dokki manager's accounts page: a «الإيرادات» tab and a «المصروفات» tab with their own filters, the periods اليوم / أمس / الأسبوع / آخر 15 يوم /
 * الشهر in Cairo days worked out by the server, and beside «رصيد فيزا الدقي» the branch's income into its Vodafone Cash boxes and into its InstaPay boxes for the period.
 * «خزنة الإداري» is a box of its own (the owner, 25 Nov 2026), not Dokki's: she neither sees it, nor counts its money, nor records into it.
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

const T = 'tenant-dokki-income-it';
let pool; let app; let dokki; let tagamoa;

const pay = (id, { branch = 'DAQQI', method, amount, days = 0, status = 'paid', type = 'COURSE' }) => pool.query(
  `INSERT INTO payments (id, tenant_id, subscriber_id, amount, currency, amount_egp, payment_type, payment_method, status, is_installment, date, branch, branch_id, item_title)
   VALUES (?, ?, ?, ?, 'EGP', ?, ?, ?, ?, 0, DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? DAY), ?, ?, 'كورس العلاج المعرفي')`,
  [id, T, branch === 'DAQQI' ? 'sub-di-d' : 'sub-di-t', amount, amount, type, method, status, days, branch, branch === 'DAQQI' ? 'branch-daqqi' : 'branch-tagamoa']);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  const { setTenantSetting } = require('../../lib/tenantSettings');
  // The stored list: the administrative safe is a box of its own beside the Dokki desk's cash.
  await setTenantSetting('content', { 'finance.payment_methods': 'خزنة الدقي||خزنة الإداري||فيزا الدقي||فودافون كاش 7722||فودافون كاش 4645||انستا باي الدقي||كاش التجمع' }, { tenantId: T, actorId: 'it' });
  for (const [id, branch, branchId, phone] of [['sub-di-d', 'DAQQI', 'branch-daqqi', '01077711001'], ['sub-di-t', 'TAGAMOA', 'branch-tagamoa', '01077711002']]) {
    await pool.query(
      `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at)
       VALUES (?, ?, 'منى عادل', ?, ?, ?, ?, 1, UTC_TIMESTAMP())`, [id, T, phone, `${id}@example.test`, branch, branchId]);
  }
  await pay('pay-di-cash', { method: 'خزنة الدقي', amount: 1000 });
  await pay('pay-di-admin-safe', { method: 'خزنة الإداري', amount: 400 });
  await pay('pay-di-vf1', { method: 'فودافون كاش 7722', amount: 500 });
  await pay('pay-di-vf2', { method: 'فودافون كاش 4645', amount: 250, days: 1 });
  await pay('pay-di-vf-wait', { method: 'فودافون كاش 7722', amount: 90, status: 'pending' });
  await pay('pay-di-insta', { method: 'انستا باي الدقي', amount: 300, days: 3 });
  await pay('pay-di-insta-old', { method: 'انستا باي', amount: 700, days: 20 });
  await pay('pay-di-visa', { method: 'فيزا الدقي', amount: 120 });
  await pay('pay-di-tag-vf', { branch: 'TAGAMOA', method: 'فودافون كاش 7722', amount: 999 });
  app = await startApp(pool);
  dokki = await signInStaff(pool, app, { tenantId: T, id: 'st-di-dokki', role: 'DAQQI_MANAGER', name: 'نشوى', branchId: 'branch-daqqi' });
  tagamoa = await signInStaff(pool, app, { tenantId: T, id: 'st-di-tag', role: 'TAGAMOA_MANAGER', name: 'مدير التجمع', branchId: 'branch-tagamoa' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

const get = (session, path) => app.call('GET', path, { session });

test('«خزنة الإداري» is not Dokki\'s box: not her box, not in her balance, not offered to her, refused for her expense and her payment', { skip }, async () => {
  const res = await get(dokki, '/api/admin/branch-books/summary');
  assert.equal(res.status, 200, res.text);
  assert.match(res.body.boxes.cash.method, /الدقي/);
  assert.equal(res.body.boxes.cash.balance, 1000, 'the 400 in the administrative safe is not hers');
  assert.equal(res.body.boxes.visa.method, 'فيزا الدقي');
  assert.equal(JSON.stringify(res.body).includes('الإداري'), false);
  const options = await get(dokki, '/api/admin/finance/box-options');
  assert.equal(options.status, 200, options.text);
  assert.equal(options.body.some(box => /الإداري/.test(box.method)), false, options.text);
  const income = await get(dokki, '/api/admin/branch-books/income?period=today&status=all');
  assert.equal(income.body.boxes.some(box => /الإداري/.test(box.method)), false, 'her income list has no such box');
  assert.equal(income.body.rows.some(row => row.box === 'خزنة الإداري'), false);
  const expense = await app.call('POST', '/api/admin/expenses', { session: dokki, body: { date: new Date().toISOString().slice(0, 10), description: 'ورق', amount: 10, currency: 'EGP', category: 'أخرى', boxMethod: 'خزنة الإداري', branchType: 'DAQQI' } });
  assert.equal(expense.status, 403, expense.text);
  const payment = await app.call('POST', '/api/admin/subscriber-payments', { session: dokki, body: { subscriber_id: 'sub-di-d', payment: { amount: 50, currency: 'EGP', paymentType: 'OTHER', paymentMethod: 'خزنة الإداري', status: 'pending', note: 'x' } } });
  assert.equal(payment.status, 403, payment.text);
  assert.equal(payment.body.code, 'BRANCH_MANAGER_OWN_BOX_ONLY');
  const [[stored]] = await pool.query("SELECT COUNT(*) AS n FROM payments WHERE tenant_id = ? AND payment_method = 'خزنة الإداري'", [T]);
  assert.equal(Number(stored.n), 1, 'nothing was written');
});

test('the periods are Cairo days from the server, and the wallets are the branch\'s Vodafone Cash and InstaPay income of the period chosen', { skip }, async () => {
  const today = await get(dokki, '/api/admin/branch-books/summary?period=today');
  assert.equal(today.status, 200, today.text);
  assert.deepEqual(today.body.periods.map(period => period.key), ['today', 'yesterday', 'week', 'd15', 'month']);
  const [day, yesterday, week, d15] = today.body.periods;
  assert.equal(day.from, day.to);
  assert.equal(yesterday.from, yesterday.to);
  assert.notEqual(yesterday.from, day.from);
  assert.equal(week.to, day.to);
  assert.equal((Date.parse(week.to) - Date.parse(week.from)) / 86400000, 6, 'the week is seven days with today');
  assert.equal((Date.parse(d15.to) - Date.parse(d15.from)) / 86400000, 14, 'fifteen days with today');
  assert.deepEqual(today.body.wallets.vodafone, { total: 500, count: 1, pending: 90, pendingCount: 1 }, 'today: one confirmed, one waiting; the Tagamoa wallet payment is not hers');
  assert.deepEqual(today.body.wallets.instapay, { total: 0, count: 0, pending: 0, pendingCount: 0 });

  const week7 = await get(dokki, '/api/admin/branch-books/summary?period=week');
  assert.equal(week7.body.wallets.vodafone.total, 750, 'both Vodafone Cash boxes add up');
  assert.equal(week7.body.wallets.instapay.total, 300);
  const half = await get(dokki, '/api/admin/branch-books/summary?period=d15');
  assert.equal(half.body.wallets.instapay.total, 300, 'twenty days ago is outside fifteen');
  assert.equal((await get(dokki, '/api/admin/branch-books/summary?period=year')).status, 400);
});

test('«الإيرادات»: the branch\'s payments of the period, with box, status and search filters and the server\'s total', { skip }, async () => {
  const today = await get(dokki, '/api/admin/branch-books/income?period=today');
  assert.equal(today.status, 200, today.text);
  assert.deepEqual(today.body.rows.map(row => row.id).sort(), ['pay-di-cash', 'pay-di-vf1', 'pay-di-visa'], 'the money in «خزنة الإداري» is not a box of her branch, even filed under Dokki');
  assert.equal(today.body.totals.egp, 1620);
  const cash = today.body.rows.find(row => row.id === 'pay-di-cash');
  assert.equal(cash.box, 'خزنة الدقي - كاش', 'every spelling of the cash box is the one box');

  const vf = await get(dokki, `/api/admin/branch-books/income?period=week&box=${encodeURIComponent('فودافون كاش 7722')}`);
  assert.deepEqual(vf.body.rows.map(row => row.id), ['pay-di-vf1']);
  const waiting = await get(dokki, '/api/admin/branch-books/income?period=today&status=pending');
  assert.deepEqual(waiting.body.rows.map(row => row.id), ['pay-di-vf-wait']);
  const yesterday = await get(dokki, '/api/admin/branch-books/income?period=yesterday');
  assert.deepEqual(yesterday.body.rows.map(row => row.id), ['pay-di-vf2']);
  const searched = await get(dokki, `/api/admin/branch-books/income?period=month&q=${encodeURIComponent('منى')}`);
  assert.ok(searched.body.rows.length >= 3);
  assert.ok(searched.body.rows.every(row => row.client.name === 'منى عادل'));
  assert.equal((await get(dokki, '/api/admin/branch-books/income?branch=TAGAMOA')).status, 403, 'not the other branch');
  const theirs = await get(tagamoa, '/api/admin/branch-books/income?period=today');
  assert.deepEqual(theirs.body.rows.map(row => row.id), ['pay-di-tag-vf']);
});
