'use strict';
/**
 * Live test, 7 Dec 2026: «أهداف السيلز موجودة ومش موجودة في نفس الوقت». «الأهداف» in the sales hub read only the month's rows (sales_targets) and said «لا هدف»,
 * while the team board read the employee's own target (staff.monthly_target) and said «4 سيلز متأخرين عن تارجت». One target per person and month now:
 * the month's row when there is one, else the employee's own; both screens answer the same. Real MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-one-target-it';
const MONTH = '2026-12';
let pool; let app; let manager;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  manager = await signInStaff(pool, app, { tenantId: T, id: 'st-ot-manager', role: 'MANAGER', name: 'المدير' });
  for (const [id, target] of [['st-ot-a', 100000], ['st-ot-b', 130000]]) {
    await signInStaff(pool, app, { tenantId: T, id, role: 'SALES', name: `سيلز ${id}` });
    await pool.query("UPDATE staff SET monthly_target=?, monthly_target_type='egp' WHERE id=? AND tenant_id=?", [target, id, T]);
  }
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('the targets tab shows the employee\'s own target when the month has none, and the board follows the month\'s when it has one', { skip }, async () => {
  const listed = await app.call('GET', `/api/admin/sales-targets?period=${MONTH}`, { session: manager });
  assert.equal(listed.status, 200, listed.text);
  const targetOf = id => Number(listed.body.find(row => row.staffId === id)?.revenueTarget || 0);
  assert.deepEqual([targetOf('st-ot-a'), targetOf('st-ot-b')], [100000, 130000], 'the HR target stands for the month');

  await pool.query("INSERT INTO sales_targets (tenant_id, staff_id, period, revenue_target, leads_target) VALUES (?, 'st-ot-a', ?, 60000, 0)", [T, MONTH]);
  const again = await app.call('GET', `/api/admin/sales-targets?period=${MONTH}`, { session: manager });
  assert.deepEqual(again.body.filter(row => row.staffId === 'st-ot-a').map(row => Number(row.revenueTarget)), [60000], 'one line per person: the month\'s row wins');

  const { buildStaffTargetBoard } = require('../../lib/staffTargetBoard');
  const board = await buildStaffTargetBoard(T, { month: MONTH });
  const rows = [...(board.rows || []), ...(board.employees || []), ...(board.withTarget || []), ...(board.noTarget || [])];
  const boardTarget = id => Number(rows.find(row => row.id === id)?.measure?.target ?? rows.find(row => row.id === id)?.target ?? 0);
  assert.deepEqual([boardTarget('st-ot-a'), boardTarget('st-ot-b')], [60000, 130000], 'the board reads the same target');
});
