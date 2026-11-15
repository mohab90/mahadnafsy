'use strict';
/** Review of 15 Nov 2026, finding 9: /api/staff/me/hr still returned the month's commission total for staff on a bonus scheme (their pay is the bonus plan). It is null for them. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-me-hr-it';
let pool; let router;
async function me(email) {
  const layer = router.stack.find(item => item.route?.path === '/api/staff/me/hr' && item.route.methods.get);
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await layer.route.stack.at(-1).handle({ params: {}, query: {}, body: {}, headers: {}, tenantId: T, user: { uid: 'u', email, tenant_id: T }, ip: '1', get: () => undefined }, res);
  return res;
}
before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  router = require('../../routes/hr/reports');
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query(
    `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at, bonus_scheme) VALUES
       ('mh-scheme', ?, 'أ', 'mh1@x.t', '1019500001', 'SALES', 1, '2025-01-01', 'SALES_BOOKINGS'),
       ('mh-plain', ?, 'ب', 'mh2@x.t', '1019500002', 'SALES', 1, '2025-01-01', 'NONE')`, [T, T]);
  const now = new Date();
  for (const id of ['mh-scheme', 'mh-plain']) {
    await pool.query(
      "INSERT INTO crm_commissions (id, tenant_id, staff_id, payment_id, payment_amount, commission_amount, month, year, status) VALUES (UUID(), ?, ?, ?, 1200, 120, ?, ?, 'PENDING')",
      [T, id, `p-${id}`, now.getMonth() + 1, now.getFullYear()]).catch(() => {});
  }
});
after(async () => {
  if (!ENABLED) return;
  for (const table of ['crm_commissions', 'staff']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  await pool.end();
});
test('a bonus-scheme employee is given no commission total; the others still are', { skip }, async () => {
  const scheme = await me('mh1@x.t');
  assert.equal(scheme.statusCode, 200, JSON.stringify(scheme.body));
  assert.equal(scheme.body.commission.thisMonth, null);
  const plain = await me('mh2@x.t');
  assert.equal(plain.body.commission.thisMonth && Number(plain.body.commission.thisMonth.total), 120);
});
