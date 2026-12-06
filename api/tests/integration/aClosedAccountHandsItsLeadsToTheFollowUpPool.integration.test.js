'use strict';
/**
 * 6 Dec 2026, the owner: «اقفل حسابها واتوماتك اي حساب سيلز بيتقفل بيروح الداتا بتاعته لتاب داتا متابعه». Closing an account — the toggle button or saving the
 * employee as not active — hands the open leads and active clients to «داتا متابعة» with the leaver's mark (it used to leave them unassigned with no mark, in
 * «محلي جديد»), and a won lead keeps its seller. Real MariaDB; the route handlers are called without the sign-in middleware.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-closed-acct-it';
let pool;

async function call(router, method, path, { params = {}, body = {} } = {}) {
  const layer = router.stack.find(item => item.route?.path === path && item.route.methods[method]);
  assert.ok(layer, `${method} ${path}`);
  const handle = layer.route.stack[layer.route.stack.length - 1].handle;
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; } };
  await handle({ params, body, query: {}, headers: {}, tenantId: T, isSuperAdmin: true, staffRecord: { id: 'ca-boss', name: 'المدير' }, user: { email: 'boss-ca@example.test' }, get: () => undefined }, res);
  return res;
}

async function clean() {
  for (const table of ['tasks', 'lead_timeline', 'activity_logs', 'leads', 'subscribers', 'users', 'staff']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  }
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query(
    `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at, branch_id) VALUES
       ('ca-menna', ?, 'منة', 'menna-ca@example.test', '1019500001', 'SALES', 1, '2024-01-01', 'branch-daqqi'),
       ('ca-sara', ?, 'سارة', 'sara-ca@example.test', '1019500002', 'SALES', 1, '2024-01-01', 'branch-daqqi')`, [T, T]);
  await pool.query(
    `INSERT INTO leads (id, tenant_id, name, phone, source, status, assigned_sales_id, assigned_sales_name) VALUES
       ('ca-l1', ?, 'ليد مفتوح', '1019501001', 'test', 'contacted', 'ca-menna', 'منة'),
       ('ca-won', ?, 'ليد اشترك', '1019501002', 'test', 'won', 'ca-menna', 'منة'),
       ('ca-l2', ?, 'ليد سارة', '1019501003', 'test', 'new', 'ca-sara', 'سارة')`, [T, T, T]);
});
after(async () => {
  if (!ENABLED) return;
  await clean();
  await pool.end().catch(() => {});
});

const lead = async id => (await pool.query('SELECT assigned_sales_id, followup_pool_at, followup_pool_from FROM leads WHERE tenant_id=? AND id=?', [T, id]))[0][0];

test('the toggle closes the account and its open leads wait in «داتا متابعة» with her mark; the won lead keeps her', { skip }, async () => {
  const res = await call(require('../../routes/misc/admincfg'), 'post', '/api/admin/staff/:id/toggle-active', { params: { id: 'ca-menna' } });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(res.body.is_active, false);
  assert.equal(res.body.handedBack.leads, 1);
  const open = await lead('ca-l1');
  assert.equal(open.assigned_sales_id, null);
  assert.ok(open.followup_pool_at, 'in «داتا متابعة»');
  assert.equal(open.followup_pool_from, 'ca-menna');
  assert.equal((await lead('ca-won')).assigned_sales_id, 'ca-menna', 'a won lead keeps its seller');
  assert.equal((await lead('ca-l2')).assigned_sales_id, 'ca-sara');
});

test('saving an employee as not active does the same', { skip }, async () => {
  const res = await call(require('../../routes/staff'), 'post', '/api/admin/staff', {
    body: { id: 'ca-sara', name: 'سارة', email: 'sara-ca@example.test', role: 'sales', status: 'inactive', branch_id: 'branch-daqqi' },
  });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(res.body.handedBack.leads, 1);
  const moved = await lead('ca-l2');
  assert.equal(moved.assigned_sales_id, null);
  assert.equal(moved.followup_pool_from, 'ca-sara');
});
