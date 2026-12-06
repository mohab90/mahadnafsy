'use strict';
/**
 * 6 Dec 2026 review (L23): «لوحة الأمان» read «0 تسجيل دخول — 0 محاولات فاشلة» on a day with a sign-in and a failed code. Its tiles counted the activity log loaded in
 * the browser; today's figures are now the sign-in log's (login_history), by the Cairo day, from /api/admin/security/stats. Real MariaDB; runs only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-security-today-it';
let pool;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await pool.query('DELETE FROM login_history WHERE tenant_id=?', [T]);
  const row = (status, at) => [T, 'a@x.test', '1.1.1.1', status, at];
  await pool.query('INSERT INTO login_history (tenant_id, email, ip, status, created_at) VALUES ?', [[
    row('success', new Date()), row('2fa_success', new Date()), row('failed', new Date()),
    row('failed', new Date(Date.now() - 3 * 86400000)), // three days ago: not today
  ]]);
});
after(async () => { if (ENABLED) { await pool.query('DELETE FROM login_history WHERE tenant_id=?', [T]); await pool.end(); } });

test('today\'s sign-ins and failed attempts are the sign-in log\'s, and the panel is read with view_security', { skip }, async () => {
  const router = require('../../routes/misc/analytics');
  const route = router.stack.find(l => l.route?.path === '/api/admin/security/stats' && l.route.methods.get).route;
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await route.stack.at(-1).handle({ tenantId: T, query: {} }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.today, { logins: 2, failed: 1 });
  assert.ok(route.stack.length >= 4, 'gated by a permission, not by being the admin');
});
