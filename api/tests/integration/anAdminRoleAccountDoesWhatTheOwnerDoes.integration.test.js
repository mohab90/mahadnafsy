'use strict';
/**
 * 23 Nov 2026, the owner: «وليد» is on production as an ADMIN-role account with no saved grid, and must be able to do everything the owner does — edit and delete a client, a lead, a payment,
 * a receipt, an expense, a transfer, a staff member; pay an advance and salaries; manage permissions and the delete list; open every screen — except the owner's own file. What a
 * check meant for the owner alone (isOwnerRequest) now admits his role too (middleware/auth.js holdsOwnerPowers); who may DELETE still comes from the saved delete list (walid is in it),
 * and a MANAGER role holds none of the owner's powers. Real MariaDB, over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
process.env.ADMIN_EMAILS = 'the-owner-ad@example.test';
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-admin-role-it';
let pool; let app; let walid; let manager;

const call = (session, method, path, body) => app.call(method, path, { session, body });
const today = () => new Date().toISOString().slice(0, 10);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active) VALUES ('sub-ad-1', ?, 'عميل', '1019700051', 'sub-ad-1@example.test', 'ONLINE_EGYPT', 'branch-online-egypt', 1)", [T]);
  await pool.query("INSERT INTO leads (id, tenant_id, name, phone, status, source, hidden) VALUES ('lead-ad-1', ?, 'عميل محتمل', '1019700052', 'new', 'test', 0)", [T]);
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, status, payment_type, payment_method, date, branch_id, created_at)
     VALUES ('pay-ad-1', ?, 'sub-ad-1', 300, 300, 'EGP', 'paid', 'OTHER', 'كاش', NOW(), 'branch-online-egypt', NOW())`, [T]);
  app = await startApp(pool);
  walid = await signInStaff(pool, app, { tenantId: T, id: 'st-ad-walid', role: 'ADMIN', name: 'وليد' });
  manager = await signInStaff(pool, app, { tenantId: T, id: 'st-ad-mgr', role: 'MANAGER', name: 'مدير' });
  await pool.query("UPDATE staff SET permissions_json = NULL WHERE id = 'st-ad-walid'");
  const { saveDeleteRights } = require('../../lib/deleteRights');
  await saveDeleteRights(T, ['st-ad-walid']);
  await pool.query("INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at) VALUES ('st-ad-owner', ?, 'المالك', 'the-owner-ad@example.test', '1019700061', 'ADMIN', 1, NOW())", [T]);
  await pool.query("INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at) VALUES ('st-ad-emp', ?, 'موظف', 'emp-ad@example.test', '1019700062', 'SALES', 1, NOW())", [T]);
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('the ADMIN role without a grid edits and deletes a receipt, an expense and a transfer', { skip }, async () => {
  const del = await call(walid, 'DELETE', '/api/admin/payments/pay-ad-1', { reason: 'اختبار حذف' });
  assert.equal(del.status, 200, `receipt: ${del.text}`);
  const added = await call(walid, 'POST', '/api/admin/expenses', { description: 'مصروف', amount: 10, currency: 'EGP', category: 'أخرى', boxMethod: 'كاش', date: today(), force: true, forceReason: 'اختبار' });
  assert.equal(added.status, 200, added.text);
  const edit = await call(walid, 'PATCH', `/api/admin/expenses/${added.body.id}`, { description: 'مصروف معدل', amount: 12, currency: 'EGP', category: 'أخرى', boxMethod: 'كاش', date: today(), force: true, forceReason: 'اختبار' });
  assert.equal(edit.status, 200, `expense edit: ${edit.text}`);
  assert.equal((await call(walid, 'DELETE', `/api/admin/expenses/${added.body.id}`)).status, 200, 'expense delete');
  const transfer = await call(walid, 'POST', '/api/admin/incoming-transfers', { amount: 100, currency: 'EGP', method: 'انستا باي', reference: 'AD-REF-1' });
  assert.equal(transfer.status, 200, transfer.text);
  const changed = await call(walid, 'PUT', `/api/admin/incoming-transfers/${transfer.body.id}`, { amount: 120, currency: 'EGP', method: 'انستا باي', reference: 'AD-REF-1' });
  assert.equal(changed.status, 200, `transfer edit: ${changed.text}`);
  assert.equal((await call(walid, 'DELETE', `/api/admin/incoming-transfers/${transfer.body.id}`)).status, 200, 'transfer delete');
});

test('the ADMIN role without a grid deletes a client and a lead (he is on the saved delete list)', { skip }, async () => {
  assert.equal((await call(walid, 'DELETE', '/api/admin/leads/lead-ad-1')).status, 200, 'lead');
  assert.equal((await call(walid, 'DELETE', '/api/admin/subscribers/sub-ad-1')).status, 200, 'client');
});

test('the ADMIN role makes and changes other administrators\' accounts, which a MANAGER role cannot; the owner\'s own file stays the owner\'s', { skip }, async () => {
  const made = await call(walid, 'POST', '/api/admin/staff', { name: 'أدمن جديد', email: 'new-admin-ad@example.test', role: 'ADMIN' });
  assert.equal(made.status, 200, `create an admin: ${made.text}`);
  const refused = await call(manager, 'POST', '/api/admin/staff', { name: 'أدمن تاني', email: 'other-admin-ad@example.test', role: 'ADMIN' });
  assert.equal(refused.status, 403, 'a manager is not the owner');
  const touchOwner = await call(walid, 'POST', '/api/admin/staff', { id: 'st-ad-owner', name: 'تغيير', email: 'the-owner-ad@example.test', role: 'ADMIN' });
  assert.equal(touchOwner.status, 403, touchOwner.text);
  assert.equal(touchOwner.body.code, 'OWNER_FILE');
  // set-password and toggle-active are requireSuperAdmin routes, which already admit the ADMIN and MANAGER roles (they answer 503 for a tenant other than the default one, so not run here)
});

test('the ADMIN role manages the delete list and the permissions; a MANAGER does not', { skip }, async () => {
  const seen = await call(walid, 'GET', '/api/admin/delete-rights');
  assert.equal(seen.status, 200, seen.text);
  const saved = await call(walid, 'PUT', '/api/admin/delete-rights', { staffIds: ['st-ad-walid', 'st-ad-emp'] });
  assert.equal(saved.status, 200, saved.text);
  assert.equal((await call(manager, 'GET', '/api/admin/delete-rights')).status, 403);
  const me = await call(walid, 'GET', '/api/auth/me');
  assert.equal(me.status, 200, me.text);
  assert.equal(me.body.permissions, '*', 'every screen: the whole permission list');
  assert.equal(me.body.canManageDeleteRights, true);
});

test('the ADMIN role pays an advance and a salary: nothing the owner passes is refused him', { skip }, async () => {
  await pool.query("INSERT INTO tenant_chart_of_accounts (tenant_id, code, name, type, is_active) VALUES (?, '1100', 'نقدية وبنوك', 'asset', 1) ON DUPLICATE KEY UPDATE is_active = 1", [T]).catch(() => {});
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, status, payment_type, payment_method, date, branch_id, created_at)
     VALUES ('pay-ad-2', ?, 'sub-ad-1', 5000, 5000, 'EGP', 'paid', 'OTHER', 'كاش', NOW(), 'branch-online-egypt', NOW())`, [T]);
  // the advance is asked for by someone else (nobody approves his own)
  await pool.query("INSERT INTO salary_advances (id, tenant_id, staff_id, amount, currency, reason, requested_by, status) VALUES ('adv-ad-1', ?, 'st-ad-emp', 200, 'EGP', 'سلفة', 'st-ad-mgr', 'PENDING')", [T]);
  const advance = { body: { id: 'adv-ad-1' } };
  const approved = await call(walid, 'PUT', `/api/admin/hr/advances/${advance.body.id}/status`, { status: 'APPROVED', deduct_month: 12, deduct_year: 2026 });
  assert.equal(approved.status, 200, `approve: ${approved.text}`);
  const paid = await call(walid, 'PUT', `/api/admin/hr/advances/${advance.body.id}/disburse`, { box: 'كاش', force: true });
  assert.notEqual(paid.status, 403, `disburse: ${paid.text}`);
  const payout = await call(walid, 'POST', '/api/admin/hr/payouts', { payee: 'employee', staffId: 'st-ad-emp', month: 8, year: 2026, method: 'كاش', currency: 'EGP' });
  assert.notEqual(payout.status, 403, `salary payout is not refused him: ${payout.text}`);
  assert.equal((await call(walid, 'GET', '/api/admin/hr/payouts/payees?month=8&year=2026')).status, 200);
});

test('the ADMIN role opens every list the panel opens', { skip }, async () => {
  for (const path of ['/api/admin/finance/boxes', '/api/admin/incoming-transfers', '/api/admin/expenses/page', '/api/admin/hr/advances', '/api/admin/staff', '/api/admin/finance/payments-register', '/api/admin/activity-logs']) {
    const res = await call(walid, 'GET', path);
    assert.ok(res.status < 400, `${path}: ${res.status} ${res.text}`);
  }
});
