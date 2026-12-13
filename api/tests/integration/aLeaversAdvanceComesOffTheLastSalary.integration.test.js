'use strict';
/**
 * The owner, 13 Dec 2026: «لازم السلفه تتخصم من آخر مرتب». Closing an offboarding makes whatever is still owed on a paid-out advance due, whole, in the month
 * of the last working day, so the final payroll takes it: an advance split over months that ran past that month was never recovered, since nobody who has
 * left is in a later run. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-leaver-advance-it';
let pool; let router;
const HR = { id: 'st-la-hr', name: 'الموارد', role: 'hr', permissions_json: '["manage_hr","view_hr"]' };

async function call(method, path, { params = {}, body = {} } = {}) {
  const layer = router.stack.find(item => item.route?.path === path && item.route.methods[method]);
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; }, set() { return this; } };
  const req = { params, body, query: {}, headers: {}, tenantId: T, user: { uid: 'u-hr', email: 'hr-la@example.test', tenant_id: T }, staffRecord: HR, isSuperAdmin: false, ip: '127.0.0.1', get: () => undefined };
  for (const handle of layer.route.stack.map(entry => entry.handle).filter(fn => !['requireAuth', 'requireAdminOrStaff'].includes(fn.name))) {
    let advanced = false;
    await handle(req, res, () => { advanced = true; });
    if (!advanced) break;
  }
  return res;
}
async function clean() {
  for (const table of ['staff_offboarding', 'salary_advances', 'audit_logs', 'staff']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  router = require('../../routes/hr/offboarding');
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query(
    `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at) VALUES
       ('st-la-hr', ?, 'الموارد', 'hr-la@example.test', '1019600001', 'HR', 1, '2024-01-01'),
       ('st-la-out', ?, 'مغادر', 'out-la@example.test', '1019600002', 'SUPPORT', 1, '2024-01-01')`, [T, T]);
  await pool.query(
    `INSERT INTO salary_advances (id, tenant_id, staff_id, amount, recovered_amount, installments, currency, status, deduct_month, deduct_year) VALUES
       ('adv-la-split', ?, 'st-la-out', 3000, 1000, 3, 'EGP', 'DISBURSED', 11, 2026),
       ('adv-la-later', ?, 'st-la-out', 900, 0, 1, 'EGP', 'DISBURSED', 3, 2027),
       ('adv-la-paid', ?, 'st-la-out', 500, 500, 1, 'EGP', 'DISBURSED', 10, 2026)`, [T, T, T]);
});
after(async () => {
  if (!ENABLED) return;
  await clean();
  await pool.end();
});

test('what a leaver still owes on an advance is due, whole, in the month of the last working day', { skip }, async () => {
  const started = await call('post', '/api/admin/hr/offboarding', { body: { staff_id: 'st-la-out', reason: 'resignation' } });
  assert.equal(started.statusCode, 200, JSON.stringify(started.body));
  const closed = await call('put', '/api/admin/hr/offboarding/:id', {
    params: { id: started.body.id },
    body: { status: 'completed', last_working_day: '2026-12-20', checklist: [{ task: 'تسليم الأجهزة', done: true }] },
  });
  assert.equal(closed.statusCode, 200, JSON.stringify(closed.body));
  const [rows] = await pool.query('SELECT id, installments, deduct_month, deduct_year FROM salary_advances WHERE tenant_id=? ORDER BY id', [T]);
  const by = Object.fromEntries(rows.map(row => [row.id, [Number(row.installments), Number(row.deduct_month), Number(row.deduct_year)]]));
  assert.deepEqual(by['adv-la-split'], [1, 11, 2026], 'the rest of a split advance is due at once (its first month already passed)');
  assert.deepEqual(by['adv-la-later'], [1, 12, 2026], 'an advance set for a later month comes forward to the last month');
  assert.deepEqual(by['adv-la-paid'], [1, 10, 2026], 'a recovered advance is left as it was');
});
