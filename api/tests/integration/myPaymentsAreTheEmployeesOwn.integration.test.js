'use strict';
/**
 * 8 Dec 2026, the owner: «ازاي بيظهر في تاب مدفوعاتي في حساب الموظفين كل مدفوعات الشركه؟». «مدفوعاتي» (GET /api/staff/payments) answers an employee with the payments
 * they took or that are theirs — recorded by them, or of a client whose seller or collection officer they are — even when their data scope reaches every client;
 * the administration, the managers and the accounts desk read their whole scope. The filter is the server's, so the figures above the list follow it too. Real MariaDB.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-my-payments-it';
let pool; let app; let sales; let collector; let admin; let accountant;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  // Both reach every client (data scope «all»): the list is still their own.
  sales = await signInStaff(pool, app, { tenantId: T, id: 'st-mp-sales', role: 'SALES', name: 'سيلز', dataScope: 'all' });
  collector = await signInStaff(pool, app, { tenantId: T, id: 'st-mp-coll', role: 'COLLECTION', name: 'تحصيل', dataScope: 'all' });
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-mp-admin', role: 'ADMIN', name: 'الإدارة' });
  accountant = await signInStaff(pool, app, { tenantId: T, id: 'st-mp-acc', role: 'ACCOUNTANT', name: 'الحسابات', dataScope: 'all', permissions: ['view_subscribers'] });
  const sub = (id, salesId, csId) => [id, T, `عميل ${id}`, `0105556${id.slice(-4)}`, 'ONLINE_EGYPT', 1, salesId, csId];
  await pool.query('INSERT INTO subscribers (id, tenant_id, name, phone, branch, is_active, assigned_sales_id, assigned_cs_id) VALUES ?',
    [[sub('mp-s001', 'st-mp-sales', null), sub('mp-s002', null, 'st-mp-coll'), sub('mp-s003', null, null)]]);
  const pay = (id, subId, staffId, amount) => [id, T, subId, amount, amount, 'EGP', 'COURSE', 'CASH', 'paid', new Date(), staffId];
  await pool.query('INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, payment_type, payment_method, status, date, staff_id) VALUES ?',
    [[pay('mp-p1', 'mp-s001', 'st-mp-other', 1000),   // the seller's client
      pay('mp-p2', 'mp-s002', 'st-mp-other', 2000),   // the collection officer's client
      pay('mp-p3', 'mp-s003', 'st-mp-sales', 300),    // recorded by the seller, someone else's client
      pay('mp-p4', 'mp-s003', 'st-mp-other', 5000)]]); // nobody's of the two
});
after(async () => {
  if (!ENABLED) return;
  for (const table of ['payments', 'subscribers']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  if (app) await app.close();
  await pool.end().catch(() => {});
});

const idsOf = async session => {
  const answer = await app.call('GET', '/api/staff/payments?limit=50&summary=1', { session });
  assert.equal(answer.status, 200, answer.text);
  return { ids: answer.body.rows.map(row => row.id).sort(), summary: answer.body.summary };
};

// 10 Dec 2026, the owner: «السيلز بيظهر الدفعات اللى هو رفعها فقط فقط» — a payment someone else recorded on the seller's client (mp-p1) is no longer his.
test('a seller reads only the payments they recorded themselves, and the figures above count only those', { skip }, async () => {
  const { ids, summary } = await idsOf(sales);
  assert.deepEqual(ids, ['mp-p3']);
  assert.equal(summary.month, 300);
});

test('a collection officer reads their own clients\' payments only', { skip }, async () => {
  assert.deepEqual((await idsOf(collector)).ids, ['mp-p2']);
});

test('the administration and the accounts desk read every payment', { skip }, async () => {
  assert.deepEqual((await idsOf(admin)).ids, ['mp-p1', 'mp-p2', 'mp-p3', 'mp-p4']);
  assert.deepEqual((await idsOf(accountant)).ids, ['mp-p1', 'mp-p2', 'mp-p3', 'mp-p4']);
});
