'use strict';
/**
 * A bonus or deduction typed by hand always belongs to a month: payroll reads only the rows whose month and year match the run, so one saved without them was
 * never paid. With neither given it takes the current month; one without the other is refused. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-bonus-month-it';
let pool; let router; let cairoYearMonth;

async function post(body) {
  const layer = router.stack.find(item => item.route?.path === '/api/admin/hr/employees/:staffId/bonuses' && item.route.methods.post);
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; }, set() { return this; } };
  await layer.route.stack.at(-1).handle({ params: { staffId: 'bm-a' }, query: {}, body, headers: {}, tenantId: T, user: { uid: 'u-bm' }, staffRecord: { id: 'bm-hr', role: 'hr' }, ip: '1', get: () => undefined }, res);
  return res;
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  router = require('../../routes/hr/compensation');
  ({ cairoYearMonth } = require('../../lib/dates'));
  await pool.query('DELETE FROM employee_bonuses WHERE tenant_id=?', [T]).catch(() => {});
  await pool.query('DELETE FROM staff WHERE tenant_id=?', [T]).catch(() => {});
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query("INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at) VALUES ('bm-a', ?, 'أ', 'bm-a@x.t', '1021000001', 'SALES', 1, '2025-01-01')", [T]);
});

after(async () => {
  if (!ENABLED) return;
  await pool.query('DELETE FROM employee_bonuses WHERE tenant_id=?', [T]).catch(() => {});
  await pool.query('DELETE FROM staff WHERE tenant_id=?', [T]).catch(() => {});
  await pool.end();
});

test('a bonus with no month takes the current one, and a half-given month is refused', { skip }, async () => {
  const now = cairoYearMonth();
  const bare = await post({ type: 'bonus', amount: 300, reason: 'x' });
  assert.equal(bare.statusCode, 200, JSON.stringify(bare.body));
  assert.deepEqual([bare.body.for_month, bare.body.for_year], [now.month, now.year], 'it lands in a month payroll reads');
  const named = await post({ type: 'deduction', amount: 50, for_month: 3, for_year: 2027 });
  assert.deepEqual([named.body.for_month, named.body.for_year], [3, 2027], 'a month given is kept');
  assert.equal((await post({ amount: 10, for_month: 3 })).statusCode, 400, 'a month without its year');
  assert.equal((await post({ amount: 10, for_year: 2027 })).statusCode, 400, 'a year without its month');
});
