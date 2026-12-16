'use strict';
/**
 * The owner, 14 Dec 2026: deductions larger than the salary carry the rest to the next month. A run that cannot cover them writes the rest as an approved deduction of
 * the next month (source PAYROLL_CARRY), which that month's run takes; recalculating or cancelling the run takes its carry back, and a payslip edited by hand carries
 * what its new figures leave. Real MariaDB and the real payroll handlers.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-deduction-carry-it';
let pool; let router; let payslipBreakdown;

async function clean() {
  await pool.query('DELETE FROM payroll_items WHERE tenant_id=?', [T]).catch(() => {});
  for (const table of ['payroll_runs', 'payroll_period_locks', 'employee_bonuses', 'attendance_logs', 'salary_structures', 'staff']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
}
const handler = (method, path) => router.stack.find(l => l.route?.path === path && l.route.methods[method]).route.stack.at(-1).handle;
async function call(method, path, { params = {}, body = {} } = {}) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, set() { return this; } };
  await handler(method, path)({ params, query: {}, body, headers: {}, tenantId: T, user: { uid: 'hr-carry', email: 'hr-carry@example.test' }, staffRecord: null, isSuperAdmin: true, ip: '1', get: () => undefined }, res);
  return res;
}
const calculate = (month, year) => call('post', '/api/admin/hr/payroll/calculate', { body: { month, year, skip_missing_salary: true } });
const item = (res, id) => res.body.items.find(i => i.staff_id === id);
const details = row => (typeof row.calculation_details === 'string' ? JSON.parse(row.calculation_details) : row.calculation_details);
const carried = async () => {
  const [rows] = await pool.query("SELECT staff_id, amount, for_month, for_year, status FROM employee_bonuses WHERE tenant_id=? AND source='PAYROLL_CARRY' ORDER BY for_year, for_month", [T]);
  return rows.map(row => ({ ...row, amount: Number(row.amount) }));
};

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  router = require('../../routes/hr/payroll');
  ({ payslipBreakdown } = require('../../lib/payslipBreakdown'));
  await clean();
  for (const id of ['dc-over', 'dc-fine']) {
    await pool.query(
      `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at, hire_date, base_salary, branch_id)
       VALUES (?, ?, ?, ?, ?, 'SALES', 1, '2024-01-01', '2024-01-01', 3000, 'branch-daqqi')`, [id, T, id, `${id}@x.t`, `1017${Math.floor(Math.random() * 1e7)}`]);
    await pool.query(
      `INSERT INTO salary_structures (id, tenant_id, staff_id, base_salary, deduction_social_insurance, deduction_tax, currency, status, effective_from)
       VALUES (?, ?, ?, 3000, 400, 300, 'EGP', 'APPROVED', '2024-01-01')`, [`ss-${id}`, T, id]);
  }
  // Twelve unexcused absences in June 2027 (24 days, 2,400) and 700 insurance and tax: 3,100 against 3,000.
  for (let day = 1; day <= 14; day += 1) {
    if (day === 4 || day === 11) continue; // Fridays: the weekly day off is never an absence
    await pool.query("INSERT INTO attendance_logs (id, tenant_id, staff_id, date, status, source) VALUES (UUID(), ?, 'dc-over', ?, 'ABSENT', 'MANUAL_ENTRY')", [T, `2027-06-${String(day).padStart(2, '0')}`]);
  }
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('the month that cannot cover its deductions carries the rest to the next month, which takes it', { skip }, async () => {
  const june = await calculate(6, 2027);
  assert.equal(june.statusCode, 200, JSON.stringify(june.body));
  const over = item(june, 'dc-over');
  assert.equal(Number(over.net_salary), 0);
  assert.equal(Number(details(over).deductionCarried), 100);
  assert.deepEqual(await carried(), [{ staff_id: 'dc-over', amount: 100, for_month: 7, for_year: 2027, status: 'APPROVED' }]);
  assert.equal(Number(details(item(june, 'dc-fine')).deductionCarried || 0), 0);
  const slip = payslipBreakdown(over, [], 'APPROVED');
  assert.equal(slip.deductionCarried, 100, 'the payslip says what is left for next month');

  const july = await calculate(7, 2027);
  const next = item(july, 'dc-over');
  assert.equal(Number(next.net_salary), 3000 - 700 - 100, 'July takes the 100 June could not');
  const [julyRows] = await pool.query("SELECT id, staff_id, type, amount, currency, reason, source, calc_json FROM employee_bonuses WHERE tenant_id=? AND for_month=7 AND for_year=2027 AND status='APPROVED'", [T]);
  const julySlip = payslipBreakdown(next, julyRows, 'APPROVED');
  assert.equal(julySlip.deductionLines.length, 1);
  assert.match(julySlip.deductionLines[0].label, /مترحّل/);
});

test('recalculating the month writes its carry once; cancelling it takes the carry back', { skip }, async () => {
  await calculate(6, 2027);
  await calculate(6, 2027);
  assert.equal((await carried()).length, 1, 'one carry, not one per calculation');
  const [[run]] = await pool.query('SELECT id FROM payroll_runs WHERE tenant_id=? AND month=6 AND year=2027', [T]);
  const cancelled = await call('put', '/api/admin/hr/payroll/:runId/status', { params: { runId: run.id }, body: { status: 'CANCELLED' } });
  assert.equal(cancelled.statusCode, 200, JSON.stringify(cancelled.body));
  assert.deepEqual(await carried(), [], 'a cancelled run carries nothing');
  await calculate(6, 2027);
  assert.equal((await carried()).length, 1);
});

test('a carry the next month already approved cannot be taken back by recalculating', { skip }, async () => {
  await calculate(6, 2027);
  await calculate(7, 2027);
  await pool.query("UPDATE payroll_runs SET status='APPROVED' WHERE tenant_id=? AND month=7 AND year=2027", [T]);
  const again = await calculate(6, 2027);
  assert.equal(again.statusCode, 409, JSON.stringify(again.body));
  assert.equal(again.body.code, 'PAYROLL_CARRY_USED');
  assert.equal((await carried()).length, 1);
  await pool.query("UPDATE payroll_runs SET status='CALCULATED' WHERE tenant_id=? AND month=7 AND year=2027", [T]);
});

test('a payslip edited by hand carries what its new figures leave', { skip }, async () => {
  const june = await calculate(6, 2027);
  const over = item(june, 'dc-over');
  const edited = await call('put', '/api/admin/hr/payroll/items/:itemId', { params: { itemId: over.id }, body: { other_deductions: 1000, deductions_note: 'خصم إضافي' } });
  assert.equal(edited.statusCode, 200, JSON.stringify(edited.body));
  assert.equal(Number(edited.body.net_salary), 0);
  assert.deepEqual((await carried()).map(row => row.amount), [400], '2,400 absence + 1,000 against 3,000');
  const fine = item(june, 'dc-fine');
  const lowered = await call('put', '/api/admin/hr/payroll/items/:itemId', { params: { itemId: fine.id }, body: { other_deductions: 0, deductions_note: 'إلغاء' } });
  assert.equal(lowered.statusCode, 200);
  assert.deepEqual((await carried()).map(row => row.staff_id), ['dc-over'], 'an edit that leaves nothing over carries nothing');
});
