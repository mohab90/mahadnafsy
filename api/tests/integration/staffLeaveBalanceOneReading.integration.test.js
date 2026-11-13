'use strict';
/**
 * The employee's leave balance is one number: the profile card (GET /api/staff/me/hr) and the month detail (GET /api/staff/me/month-detail) both read
 * lib/leaveBalance.js, which takes the annual leaves, the free days and the absences HR marked «من رصيد الإجازات» off the 21 days. The card used to subtract
 * annual leaves alone and showed 21 where the month detail showed 19. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-leave-one-reading-it';
let pool; let reports; let compensation;

async function clean() {
  for (const table of ['attendance_logs', 'leaves', 'hr_policies', 'staff']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
}
async function get(router, path, query) {
  const layer = router.stack.find(item => item.route?.path === path && item.route.methods.get);
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; }, set() { return this; } };
  await layer.route.stack.at(-1).handle({ params: {}, query, body: {}, headers: {}, tenantId: T, user: { uid: 'u-lb', email: 'lb@x.t' }, ip: '1', get: () => undefined }, res);
  return res;
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  reports = require('../../routes/hr/reports');
  compensation = require('../../routes/hr/compensation');
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query("INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at) VALUES ('lb-a', ?, 'أ', 'lb@x.t', '1020000001', 'SALES', 1, '2025-01-01')", [T]);
  await pool.query(
    `INSERT INTO attendance_logs (id, tenant_id, staff_id, date, status, permit_used, source) VALUES
       ('al-lb-1', ?, 'lb-a', '2026-10-06', 'HOLIDAY', 'free_day', 'MANUAL_ENTRY'), ('al-lb-2', ?, 'lb-a', '2026-10-07', 'ABSENT', 'leave_balance', 'MANUAL_ENTRY')`, [T, T]);
});

after(async () => {
  if (!ENABLED) return;
  await clean();
  await pool.end();
});

test('one free day and one absence marked from the balance leave 19 days on both screens', { skip }, async () => {
  const query = { month: '10', year: '2026' };
  const card = await get(reports, '/api/staff/me/hr', query);
  const month = await get(compensation, '/api/staff/me/month-detail', query);
  assert.equal(card.statusCode, 200, JSON.stringify(card.body));
  assert.equal(month.statusCode, 200, JSON.stringify(month.body));
  assert.equal(month.body.leaveBalance.remaining, 19);
  assert.deepEqual(
    [card.body.leaveBalance.annualEntitlement, card.body.leaveBalance.usedDays, card.body.leaveBalance.remaining],
    [21, 2, 19], 'the card reads the same balance');
});
