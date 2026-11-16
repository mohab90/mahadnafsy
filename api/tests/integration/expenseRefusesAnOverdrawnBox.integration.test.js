'use strict';
/**
 * Review of 15 Nov 2026, finding 2: the expense form took any amount out of any box — only the newer withdrawal refused an empty one — so a box could go negative by a
 * typed expense. It now answers like the withdrawal: BOX_INSUFFICIENT (409) with the balance, nothing written, unless the desk confirms with force; editing an expense to
 * a larger amount (or another box) is checked the same way, counting the old amount back. Real MariaDB, the real handlers. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-expense-box-it';
const BOX = 'خزنة الدقي - كاش';
let pool; let expenses; let currentBalances;
const ACCOUNTANT = { id: 'st-eb-acc', name: 'محاسب', role: 'accountant', permissions_json: '["view_financial","manage_financial"]' };

async function call(method, route, { params = {}, body = {} } = {}) {
  const layer = expenses.stack.find(item => item.route?.path === route && item.route.methods[method]);
  assert.ok(layer, `${method} ${route}`);
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; }, set() { return this; }, setHeader() {} };
  const req = { params, body, query: {}, headers: {}, tenantId: T, user: { uid: 'u', email: 'acc-eb@example.test' }, staffRecord: ACCOUNTANT, isSuperAdmin: false, ip: '127.0.0.1', get: () => undefined };
  for (const handle of layer.route.stack.map(entry => entry.handle).filter(fn => !['requireAuth', 'requireAdminOrStaff'].includes(fn.name))) {
    let advanced = false;
    await handle(req, res, () => { advanced = true; });
    if (!advanced) break;
  }
  return res;
}
const add = body => call('post', '/api/admin/expenses', { body: { description: 'فاتورة', amount: 300, currency: 'EGP', category: 'OTHER', date: '2026-10-05', branchType: 'DAQQI', boxMethod: BOX, ...body } });
const balance = async () => (await currentBalances(pool, { tenantId: T })).get(`${BOX}|EGP`)?.balance ?? 0;
const count = async () => (await pool.query('SELECT COUNT(*) AS n FROM expenses WHERE tenant_id=? AND deleted_at IS NULL', [T]))[0][0].n;

async function clean() {
  await pool.query('DELETE FROM journal_entry_lines WHERE entry_id IN (SELECT id FROM journal_entries WHERE tenant_id=?)', [T]).catch(() => {});
  for (const table of ['journal_entries', 'financial_audit_log', 'expenses', 'payments', 'subscribers', 'box_balance_events', 'box_balances', 'staff']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  }
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  expenses = require('../../routes/admin-operations');
  ({ currentBalances } = require('../../lib/boxBalances'));
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query("INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at) VALUES ('st-eb-acc', ?, 'محاسب', 'acc-eb@example.test', '1019300001', 'ACCOUNTANT', 1, '2025-01-01')", [T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id) VALUES ('sub-eb-1', ?, 'عميل', '1019300010', 'DAQQI', 'branch-daqqi')", [T]);
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, status, payment_type, payment_method, date, branch_id, created_at)
     VALUES ('eb-p-1', ?, 'sub-eb-1', 1000, 1000, 'EGP', 'paid', 'OTHER', ?, NOW(), 'branch-daqqi', NOW())`, [T, BOX]);
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('an expense within the box goes through; one above it is refused with the balance and writes nothing; the desk can confirm it', { skip }, async () => {
  const ok = await add({ amount: 400 });
  assert.equal(ok.statusCode, 200, JSON.stringify(ok.body));
  assert.equal(await balance(), 600);

  const over = await add({ amount: 700 });
  assert.equal(over.statusCode, 409, JSON.stringify(over.body));
  assert.equal(over.body.code, 'BOX_INSUFFICIENT');
  assert.match(over.body.error, /600/, 'it says what the box holds');
  assert.equal(await count(), 1, 'nothing was written');
  assert.equal(await balance(), 600);

  // Confirming is a decision with a reason (16 Nov 2026 full test: a browser's confirm box let it through, and the box went to -334): without one, nothing is written.
  const noReason = await add({ amount: 700, force: true });
  assert.equal(noReason.statusCode, 400, JSON.stringify(noReason.body));
  assert.equal(noReason.body.code, 'BOX_OVERDRAW_REASON_REQUIRED');
  assert.equal(await count(), 1, 'nothing was written without a reason');

  const forced = await add({ amount: 700, force: true, forceReason: 'العهدة اتسلمت قبل ما التحويل يتسجّل' });
  assert.equal(forced.statusCode, 200, JSON.stringify(forced.body));
  const [[kept]] = await pool.query('SELECT note FROM expenses WHERE id=?', [forced.body.id]);
  assert.match(kept.note, /العهدة اتسلمت/, 'the reason is kept on the expense');
  assert.equal(await balance(), -100, 'confirmed by the desk, as a withdrawal can be');
});

test('editing an expense up is checked against the box with the old amount counted back', { skip }, async () => {
  await pool.query('DELETE FROM expenses WHERE tenant_id=?', [T]);
  await pool.query('DELETE FROM payments WHERE tenant_id=?', [T]);
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, status, payment_type, payment_method, date, branch_id, created_at)
     VALUES ('eb-p-2', ?, 'sub-eb-1', 1000, 1000, 'EGP', 'paid', 'OTHER', ?, NOW(), 'branch-daqqi', NOW())`, [T, BOX]);
  const made = await add({ amount: 400 });
  assert.equal(made.statusCode, 200, JSON.stringify(made.body));
  const edit = body => call('patch', '/api/admin/expenses/:id', { params: { id: made.body.id }, body: { description: 'فاتورة', category: 'OTHER', date: '2026-10-05', branchType: 'DAQQI', boxMethod: BOX, ...body } });
  assert.equal((await edit({ amount: 900 })).statusCode, 200, '900 fits: the 400 is counted back to a box of 1,000');
  assert.equal(await balance(), 100);
  const tooMuch = await edit({ amount: 1200 });
  assert.equal(tooMuch.statusCode, 409, JSON.stringify(tooMuch.body));
  assert.equal(tooMuch.body.code, 'BOX_INSUFFICIENT');
  assert.equal(await balance(), 100, 'the edit wrote nothing');
});
