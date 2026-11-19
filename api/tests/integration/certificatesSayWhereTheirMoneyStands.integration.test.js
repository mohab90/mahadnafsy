'use strict';
/**
 * 19 Nov 2026, «عدّاد الشهادات اللي لسه ما اتأكدتش غلط»: every request not paid in full read «في انتظار تأكيد الدفعة» — one whose part payment was confirmed,
 * one whose payment was rejected, one nobody paid for. The certificates list says where each one's money stands, counts each from the database, and filters by it.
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

const T = 'tenant-cert-paystate-it';
let pool; let app; let desk;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at)
     VALUES ('sub-cps-1', ?, 'عميلة الشهادات', '01055500001', 'cps1@example.test', 'ONLINE_EGYPT', 'branch-online-egypt', 1, UTC_TIMESTAMP())`, [T]);
  const request = (id, status, paid) => pool.query(
    `INSERT INTO certificate_requests (id, certificate_code, subscriber_id, type, status, price, paid_amount, currency, tenant_id, requested_at)
     VALUES (?, ?, 'sub-cps-1', 'AMERICAN_BOARD', ?, 1000, ?, 'EGP', ?, '2026-11-10')`, [id, `C-${id}`, status, paid, T]);
  const pay = (id, requestId, status, amount) => pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, currency, payment_type, payment_method, status, date, branch, branch_id, certificate_request_id)
     VALUES (?, ?, 'sub-cps-1', ?, 'EGP', 'CERTIFICATE', 'انستا باي', ?, CURDATE(), 'ONLINE_EGYPT', 'branch-online-egypt', ?)`, [id, T, amount, status, requestId]);
  await request('cr-awaiting', 'PRICED', 0); await pay('p-awaiting', 'cr-awaiting', 'pending', 1000);
  await request('cr-partial', 'PRICED', 400); await pay('p-partial', 'cr-partial', 'paid', 400);
  await request('cr-rejected', 'PRICED', 0); await pay('p-rejected', 'cr-rejected', 'failed', 1000);
  await request('cr-none', 'PENDING', 0);
  await request('cr-paid', 'PAID', 1000); await pay('p-paid', 'cr-paid', 'paid', 1000);
  app = await startApp(pool);
  desk = await signInStaff(pool, app, { tenantId: T, id: 'st-cps-desk', role: 'SUPPORT', name: 'خدمة العملاء' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

const list = query => app.call('GET', `/api/admin/certificate-requests?page=1&era=new${query}`, { session: desk });

test('each unpaid request says where its money stands, and the counts are the database\'s', { skip }, async () => {
  const res = await list('');
  assert.equal(res.status, 200, res.text);
  const state = Object.fromEntries(res.body.rows.map(row => [row.id, row.payState]));
  assert.deepEqual(state, { 'cr-awaiting': 'awaiting', 'cr-partial': 'partial', 'cr-rejected': 'rejected', 'cr-none': 'none', 'cr-paid': null });
  assert.deepEqual(
    ['pay_awaiting', 'pay_partial', 'pay_rejected', 'pay_none'].map(key => res.body.counts[key]), [1, 1, 1, 1],
    'only one of the four unpaid requests is waiting for a confirmation');
});

test('the filter keeps only the requests whose payment waits for the accounts', { skip }, async () => {
  const res = await list('&statuses=PENDING,PRICED&payState=awaiting');
  assert.deepEqual(res.body.rows.map(row => row.id), ['cr-awaiting']);
  assert.equal(res.body.total, 1);
});
