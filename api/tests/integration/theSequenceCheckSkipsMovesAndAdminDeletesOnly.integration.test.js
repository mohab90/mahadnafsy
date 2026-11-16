'use strict';
/**
 * Receipts / expenses sequence and deleting (16 Nov 2026, the owner). Real MariaDB, the real handlers.
 *  - only the owner and an ADMIN-role account delete an expense or a receipt: an accountant, a manager and a Dokki manager are refused (403, nothing changes);
 *  - the sequence check does not warn for an expense that moved to another branch and was renumbered, nor for a record the owner/admin deleted;
 *  - a deletion that happened some other way (an old one, by someone else) stays flagged.
 * Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
process.env.ADMIN_EMAILS = 'owner-sd@example.test';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-seqdelete-it';
const BOX = 'خزنة الدقي - كاش';
let pool; let expenses; let corrections; let gaps;
const staff = role => ({ id: `st-sd-${role}`, name: role, role, permissions_json: '["view_financial","manage_financial"]' });
const OWNER = { user: { uid: 'u-owner', email: 'owner-sd@example.test' }, staffRecord: undefined, isSuperAdmin: true };

async function call(router, method, route, { params = {}, body = {} } = {}, who) {
  const layer = router.stack.find(item => item.route?.path === route && item.route.methods[method]);
  assert.ok(layer, `${method} ${route}`);
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; }, set() { return this; }, setHeader() {} };
  const req = { params, body, query: {}, headers: {}, tenantId: T, ip: '127.0.0.1', get: () => undefined, ...who };
  for (const handle of layer.route.stack.map(entry => entry.handle).filter(fn => !['requireAuth', 'requireAdminOrStaff'].includes(fn.name))) {
    let advanced = false;
    await handle(req, res, () => { advanced = true; });
    if (!advanced) break;
  }
  return res;
}
const asStaff = role => ({ user: { uid: `u-${role}`, email: `${role}-sd@example.test` }, staffRecord: staff(role), isSuperAdmin: role === 'admin' || role === 'manager' });
const addExpense = (branchType, who) => call(expenses, 'post', '/api/admin/expenses', { body: { description: 'فاتورة', amount: 10, currency: 'EGP', category: 'OTHER', date: '2026-10-05', branchType, boxMethod: BOX, force: true, forceReason: 'اختبار' } }, who);
const expenseGaps = async branch => (await gaps.findExpenseGaps(pool, { tenantId: T, branches: [branch] }))[0];
const receiptGaps = async branch => (await gaps.findReceiptGaps(pool, { tenantId: T, branches: [branch] }))[0];

async function clean() {
  await pool.query('DELETE FROM journal_entry_lines WHERE entry_id IN (SELECT id FROM journal_entries WHERE tenant_id=?)', [T]).catch(() => {});
  for (const table of ['journal_entries', 'financial_audit_log', 'expenses', 'payments', 'subscribers', 'box_balance_events', 'box_balances', 'staff', 'sequence_exemptions', 'receipt_counters', 'notifications']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  }
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  expenses = require('../../routes/admin-operations');
  corrections = require('../../routes/payment-corrections');
  gaps = require('../../lib/receiptNumbers');
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  for (const role of ['admin', 'manager', 'accountant', 'daqqi_manager']) {
    await pool.query("INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at) VALUES (?, ?, ?, ?, ?, ?, 1, '2025-01-01')",
      [`st-sd-${role}`, T, role, `${role}-sd@example.test`, `10${Math.floor(Math.random() * 1e8)}`, role.toUpperCase()]);
  }
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id) VALUES ('sub-sd-1', ?, 'عميل', '1019400010', 'DAQQI', 'branch-daqqi')", [T]);
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('only the owner and an admin-role account delete an expense; the others are refused and nothing changes', { skip }, async () => {
  const made = [];
  for (let i = 0; i < 5; i += 1) { const res = await addExpense('DAQQI', OWNER); assert.equal(res.statusCode, 200, JSON.stringify(res.body)); made.push(res.body); }
  assert.deepEqual(made.map(row => row.expenseNo), [1, 2, 3, 4, 5]);
  assert.deepEqual((await expenseGaps('DAQQI')).missing, []);
  for (const role of ['accountant', 'manager', 'daqqi_manager']) {
    const refused = await call(expenses, 'delete', '/api/admin/expenses/:id', { params: { id: made[1].id } }, asStaff(role));
    assert.equal(refused.statusCode, 403, role);
    assert.equal(refused.body.code, 'MONEY_DELETE_ADMIN_ONLY');
  }
  assert.equal((await pool.query('SELECT COUNT(*) AS n FROM expenses WHERE id=? AND deleted_at IS NULL', [made[1].id]))[0][0].n, 1);
  // the admin role deletes #2 and #3 (in another institute the admin account is its owner): neither is a warning
  assert.equal((await call(expenses, 'delete', '/api/admin/expenses/:id', { params: { id: made[1].id } }, asStaff('admin'))).statusCode, 200);
  { const r = await call(expenses, 'delete', '/api/admin/expenses/:id', { params: { id: made[2].id } }, asStaff('admin')); assert.equal(r.statusCode, 200, JSON.stringify(r.body)); }
  const afterAdmin = await expenseGaps('DAQQI');
  assert.deepEqual([afterAdmin.missing, afterAdmin.removed], [[], []]);
  // an expense moved to Tagamoa takes Tagamoa's next number; the Dokki number it leaves is not a gap
  const moved = await call(expenses, 'patch', '/api/admin/expenses/:id', { params: { id: made[3].id }, body: { description: 'فاتورة', amount: 10, category: 'OTHER', date: '2026-10-05', branchType: 'TAGAMOA', boxMethod: BOX, force: true, forceReason: 'اختبار' } }, OWNER);
  assert.equal(moved.statusCode, 200, JSON.stringify(moved.body));
  const afterMove = await expenseGaps('DAQQI');
  assert.deepEqual([afterMove.missing, afterMove.removed], [[], []]);
  // an old deletion made some other way stays flagged
  await pool.query('UPDATE expenses SET deleted_at=NOW() WHERE id=? AND tenant_id=?', [made[4].id, T]);
  const flagged = await expenseGaps('DAQQI');
  assert.deepEqual(flagged.removed.map(row => row.receiptNo), [5]);
  assert.deepEqual(flagged.missing, []);
});

test('a flagged deletion by someone else stays flagged; the admin\'s receipt deletion does not', { skip }, async () => {
  const receipt = (id, no) => pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, status, payment_type, payment_method, date, branch, branch_id, receipt_no, created_at)
     VALUES (?, ?, 'sub-sd-1', 100, 100, 'EGP', 'pending', 'OTHER', ?, NOW(), 'DAQQI', 'branch-daqqi', ?, NOW())`, [id, T, BOX, no]);
  for (const [id, no] of [['sd-r1', 1], ['sd-r2', 2], ['sd-r3', 3], ['sd-r4', 4]]) await receipt(id, no);
  for (const role of ['accountant', 'manager']) {
    const refused = await call(corrections, 'delete', '/api/admin/payments/:id', { params: { id: 'sd-r2' }, body: { reason: 'تجربة' } }, asStaff(role));
    assert.equal(refused.statusCode, 403, role);
  }
  const done = await call(corrections, 'delete', '/api/admin/payments/:id', { params: { id: 'sd-r2' }, body: { reason: 'اتسجل بالغلط' } }, asStaff('admin'));
  assert.equal(done.statusCode, 200, JSON.stringify(done.body));
  assert.deepEqual((await receiptGaps('DAQQI')).removed, []);
  // number 3 deleted straight in the table (an earlier deletion by someone else): still flagged
  await pool.query('UPDATE payments SET deleted_at=NOW() WHERE id=? AND tenant_id=?', ['sd-r3', T]);
  assert.deepEqual((await receiptGaps('DAQQI')).removed.map(row => row.receiptNo), [3]);
});
