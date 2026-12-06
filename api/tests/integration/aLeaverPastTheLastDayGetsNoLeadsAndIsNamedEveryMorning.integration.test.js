'use strict';
// 6 Dec 2026, R3: a resignation with 30/11 as the last working day, the offboarding not done, the account active with 251 open leads — and still handed new ones.
// Until HR completes the offboarding (which closes the account and hands the work back), a member of staff whose last working day has passed is not in the
// distribution, and the assistant's daily report names them with the work still on them. Runs only with DB_* (or TEST_DB_*).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';

const T = 'tenant-leaver-it';
let pool;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await require('./support/http').ensureTenant(pool, T);
  for (const [id, name] of [['st-lv-gone', 'منة'], ['st-lv-soon', 'سارة'], ['st-lv-stay', 'رنا']]) {
    await pool.query("INSERT INTO staff (id, tenant_id, name, email, phone, role, joined_at, is_active) VALUES (?, ?, ?, ?, '', 'SALES', CURDATE(), 1)", [id, T, name, `${id}@example.test`]);
  }
  await pool.query(`INSERT INTO staff_offboarding (id, tenant_id, staff_id, staff_name, reason, last_working_day, status) VALUES
    ('ob-gone', ?, 'st-lv-gone', 'منة', 'resignation', DATE_SUB(CURDATE(), INTERVAL 6 DAY), 'in_progress'),
    ('ob-soon', ?, 'st-lv-soon', 'سارة', 'resignation', DATE_ADD(CURDATE(), INTERVAL 5 DAY), 'in_progress')`, [T, T]);
  await pool.query(`INSERT INTO leads (id, tenant_id, name, email, phone, source, status, branch, assigned_sales_id, hidden, created_at) VALUES
    ('ld-lv-1', ?, 'ليد', '', '1022000881', 'MANUAL', 'new', 'ONLINE_EGYPT', 'st-lv-gone', 0, NOW()),
    ('ld-lv-2', ?, 'ليد', '', '1022000882', 'MANUAL', 'contacted', 'ONLINE_EGYPT', 'st-lv-gone', 0, NOW()),
    ('ld-lv-3', ?, 'ليد', '', '1022000883', 'MANUAL', 'converted', 'ONLINE_EGYPT', 'st-lv-gone', 0, NOW())`, [T, T, T]);
});

after(async () => { if (ENABLED) await pool.end().catch(() => {}); });

test('a member of staff whose last working day has passed gets no new leads; one still working out their notice does', { skip }, async () => {
  const { listDistributableReps } = require('../../lib/leadAssignment');
  const reps = await listDistributableReps(T, pool, { loadsTtlMs: 0 });
  const ids = (Array.isArray(reps) ? reps : reps.reps || reps.members || []).map(rep => rep.id);
  assert.ok(ids.includes('st-lv-stay') && ids.includes('st-lv-soon'), JSON.stringify(ids));
  assert.ok(!ids.includes('st-lv-gone'), 'the leaver is out of the distribution');
});

test('the daily report names the leaver still signed in, with the open leads on her', { skip }, async () => {
  const { leaversStillOn, composeLeavers } = require('../../lib/staffLeavers');
  const rows = await leaversStillOn(pool, { tenantId: T });
  assert.deepEqual(rows.map(row => [row.id, row.leads, row.clients]), [['st-lv-gone', 2, 0]], 'the converted lead is not counted; the one still in notice is not listed');
  const text = require('../../lib/dailyChecks').composeDailyChecks({ to: '2026-12-06', problems: [], overdue: { online: { count: 0, egp: 0, top: [] }, dokki: { count: 0, egp: 0, top: [] } }, leavers: rows });
  assert.match(text, /منة: آخر يوم \d{4}-\d{2}-\d{2} — عليه 2 ليد مفتوح/);
  assert.deepEqual(composeLeavers([]), [], 'nobody left, no section');

  await pool.query("UPDATE staff SET is_active=0 WHERE id='st-lv-gone'");
  assert.deepEqual(await leaversStillOn(pool, { tenantId: T }), [], 'once the account is closed she is off the report');
});
