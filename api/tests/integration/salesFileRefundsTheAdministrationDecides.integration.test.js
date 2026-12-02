'use strict';
/**
 * «ليه موظفين السيلز والتحصيل والدقي مش بيقدر يعملوا طلب استرداد ؟ … خلي عندهم الامكانيه لكن الادارة فقط اللى بتوافق علي طلب الاسترداد ومن الادارة دي حساب حازم»
 * (owner, 2 Dec 2026). A desk that takes money opens a request on its own client; only the administration (the owner, ADMIN, MANAGER) decides it —
 * not a branch or online manager, and not anyone else given approve_refunds. Real MariaDB, over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-salesrefund-it';
let pool; let app; let sales; let onlineManager; let manager;

async function clean() {
  for (const table of ['refund_requests', 'payments', 'subscribers', 'client_events', 'financial_audit_log']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  }
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await clean();
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, assigned_sales_id, is_active, created_at) VALUES
     ('sub-srf-own', ?, 'عميل السيلز', '01099990011', 'srf1@example.test', 'ONLINE_EGYPT', 'branch-online-egypt', 'st-srf-sales', 1, UTC_TIMESTAMP()),
     ('sub-srf-other', ?, 'عميل غيره', '01099990012', 'srf2@example.test', 'ONLINE_EGYPT', 'branch-online-egypt', 'st-srf-someone', 1, UTC_TIMESTAMP())`, [T, T]);
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, currency, payment_type, payment_method, status, date, branch, branch_id) VALUES
     ('pay-srf-own', ?, 'sub-srf-own', 1000, 'EGP', 'OTHER', 'كاش', 'paid', CURDATE(), 'ONLINE_EGYPT', 'branch-online-egypt'),
     ('pay-srf-other', ?, 'sub-srf-other', 1000, 'EGP', 'OTHER', 'كاش', 'paid', CURDATE(), 'ONLINE_EGYPT', 'branch-online-egypt')`, [T, T]);
  app = await startApp(pool);
  // As the live sales accounts hold them: payments and the money screens, no approve_refunds and no inbox.
  sales = await signInStaff(pool, app, { tenantId: T, id: 'st-srf-sales', role: 'SALES', name: 'سيلز', permissions: ['view_subscribers', 'manage_payments', 'view_financial'] });
  onlineManager = await signInStaff(pool, app, { tenantId: T, id: 'st-srf-om', role: 'ONLINE_MANAGER', name: 'مدير الأونلاين', permissions: ['view_subscribers', 'view_financial', 'approve_refunds'] });
  manager = await signInStaff(pool, app, { tenantId: T, id: 'st-srf-mgr', role: 'MANAGER', name: 'المدير' });
});
after(async () => {
  if (!ENABLED) return;
  await clean().catch(() => {});
  if (app) await app.close();
  await pool.end().catch(() => {});
});

const file = (session, sub, pay, amount = 300) => app.call('POST', '/api/admin/refund-requests/by-admin', {
  session, body: { subscriber_id: sub, payment_id: pay, amount, currency: 'EGP', reason: 'العميل طلب استرداد' },
});

test('a sales rep opens a refund request on their own client, not on another rep\'s', { skip }, async () => {
  const own = await file(sales, 'sub-srf-own', 'pay-srf-own');
  assert.equal(own.status, 200, own.text);
  const [[row]] = await pool.query('SELECT status, amount FROM refund_requests WHERE id=?', [own.body.id]);
  assert.deepEqual([row.status, Number(row.amount)], ['PENDING', 300]);
  const other = await file(sales, 'sub-srf-other', 'pay-srf-other');
  assert.equal(other.status, 404, other.text);
});

test('only the administration decides: the rep and a manager holding approve_refunds are refused, the MANAGER account approves', { skip }, async () => {
  const [[pending]] = await pool.query("SELECT id FROM refund_requests WHERE tenant_id=? AND status='PENDING' LIMIT 1", [T]);
  const byRep = await app.call('PUT', `/api/admin/finance/refunds/${pending.id}`, { session: sales, body: { status: 'APPROVED' } });
  assert.equal(byRep.status, 403, byRep.text);
  const byOnlineManager = await app.call('PUT', `/api/admin/finance/refunds/${pending.id}`, { session: onlineManager, body: { status: 'APPROVED' } });
  assert.equal(byOnlineManager.status, 403, byOnlineManager.text);
  assert.equal(byOnlineManager.body.code, 'ADMINISTRATION_ONLY');
  const [[still]] = await pool.query('SELECT status FROM refund_requests WHERE id=?', [pending.id]);
  assert.equal(still.status, 'PENDING');
  const byManager = await app.call('PUT', `/api/admin/finance/refunds/${pending.id}`, { session: manager, body: { status: 'REJECTED', decision_note: 'مرفوض' } });
  assert.equal(byManager.status, 200, byManager.text);
  const [[done]] = await pool.query('SELECT status FROM refund_requests WHERE id=?', [pending.id]);
  assert.equal(done.status, 'REJECTED');
});
