'use strict';
/**
 * The owner, 14 Dec 2026: «اي أجازه معتمده بتتخصم من رصيد الاجازات ال٢١ يوم اعملي مكان أدخلك فيه كل واحد من الموظفين خد كام يوم اجازه طول السنه عشان في يناير اللي به
 * رصيد إجازات بياخذه مكافاه». HR enters, per employee and year, the leave days taken that the system has no record of; they spend the 21 days like an approved leave,
 * the year's list shows them beside what the system counted, and what is left is paid in January. Real MariaDB and the real handlers.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-leave-entered-it';
let pool; let encashment; let leaveBalanceOf;

const HR = { id: 'st-le-hr', name: 'الموارد', role: 'hr', permissions_json: '["manage_hr","view_hr"]' };

async function call(method, path, { body = {}, query = {}, staff = HR } = {}) {
  const layer = encashment.stack.find(item => item.route?.path === path && item.route.methods[method]);
  assert.ok(layer, `${method} ${path}`);
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; }, set() { return this; } };
  const req = { params: {}, body, query, headers: {}, tenantId: T, user: { uid: 'u-hr', email: 'hr-le@example.test', tenant_id: T }, staffRecord: staff, isSuperAdmin: true, ip: '1', get: () => undefined };
  for (const handle of layer.route.stack.map(entry => entry.handle).filter(fn => !['requireAuth', 'requireAdminOrStaff'].includes(fn.name))) {
    let advanced = false;
    await handle(req, res, () => { advanced = true; });
    if (!advanced) break;
  }
  return res;
}
const enter = (body, options) => call('put', '/api/admin/hr/leave-days-entered', { body, ...options });
const list = year => call('get', '/api/admin/hr/leave-encashment', { query: { year: String(year) } });

async function clean() {
  for (const table of ['staff_leave_days_entered', 'employee_bonuses', 'leaves', 'attendance_logs', 'audit_logs', 'audit_chain_heads', 'staff']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  encashment = require('../../routes/hr/leave-encashment');
  ({ leaveBalanceOf } = require('../../lib/leaveBalance'));
  await clean();
  await pool.query(
    `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at, base_salary) VALUES
       (?, ?, 'الموارد', 'hr-le@example.test', '1012341951', 'HR', 1, '2024-01-01', 9000),
       ('st-le-a', ?, 'أ', 'a-le@example.test', '1012341952', 'SALES', 1, '2024-01-01', 3000)`, [HR.id, T, T]);
  await pool.query("INSERT INTO leaves (id, tenant_id, staff_id, type, start_date, end_date, total_days, status) VALUES ('lv-le-a', ?, 'st-le-a', 'ANNUAL', '2027-03-01', '2027-03-03', 3, 'APPROVED')", [T]);
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('days entered by hand spend the 21 days next to the approved leaves, and the list shows both', { skip }, async () => {
  const saved = await enter({ staffId: 'st-le-a', year: 2027, days: 5, note: 'إجازات قبل السيستم' });
  assert.equal(saved.statusCode, 200, JSON.stringify(saved.body));
  const balance = await leaveBalanceOf(pool, { tenantId: T, staffId: 'st-le-a', year: 2027, entitlement: 21 });
  assert.deepEqual([balance.annualLeaveDays, balance.enteredDays, balance.used, balance.remaining], [3, 5, 8, 13]);
  const year = await list(2027);
  const row = year.body.rows.find(r => r.staffId === 'st-le-a');
  assert.deepEqual([row.systemDays, row.enteredDays, row.used, row.remaining, row.amount], [3, 5, 8, 13, 1300]);
  assert.equal(row.enteredNote, 'إجازات قبل السيستم');
});

test('entering again replaces the figure; zero clears it; it is audited', { skip }, async () => {
  assert.equal((await enter({ staffId: 'st-le-a', year: 2027, days: 2 })).statusCode, 200);
  assert.equal((await leaveBalanceOf(pool, { tenantId: T, staffId: 'st-le-a', year: 2027, entitlement: 21 })).used, 5);
  const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM staff_leave_days_entered WHERE tenant_id=?', [T]);
  assert.equal(Number(n), 1, 'one figure per employee and year');
  assert.equal((await enter({ staffId: 'st-le-a', year: 2027, days: 0 })).statusCode, 200);
  assert.equal((await leaveBalanceOf(pool, { tenantId: T, staffId: 'st-le-a', year: 2027, entitlement: 21 })).used, 3);
  const [[audit]] = await pool.query("SELECT COUNT(*) AS n FROM audit_logs WHERE tenant_id=? AND action='hr.leave_days_entered.saved'", [T]);
  assert.equal(Number(audit.n), 3);
  assert.equal((await leaveBalanceOf(pool, { tenantId: T, staffId: 'st-le-a', year: 2028, entitlement: 21 })).used, 0, 'another year is untouched');
});

test('a figure that is no number of days, an unknown employee, or one\'s own record is refused', { skip }, async () => {
  assert.equal((await enter({ staffId: 'st-le-a', year: 2027, days: -1 })).statusCode, 400);
  assert.equal((await enter({ staffId: 'st-le-a', year: 2027, days: 400 })).statusCode, 400);
  assert.equal((await enter({ staffId: 'st-le-a', year: 2027, days: 'x' })).statusCode, 400);
  assert.equal((await enter({ staffId: 'st-le-a', year: 1999, days: 1 })).statusCode, 400);
  assert.equal((await enter({ staffId: 'st-nobody', year: 2027, days: 1 })).statusCode, 404);
  assert.equal((await enter({ staffId: HR.id, year: 2027, days: 1 })).statusCode, 409, 'HR does not enter his own days');
});
