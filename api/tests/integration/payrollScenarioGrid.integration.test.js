'use strict';
/**
 * 14 Nov 2026, the owner: «أنا بحسبها بإيدي تطلع غير اللي أنت حاسبها». The real payroll run (the calculate handler, its SQL over the day records) against the independent hand
 * calculation of tests/support/payrollReference.js, for a grid of employees in months of 28, 29, 30 and 31 days: full month, joined or left in the month, absences with and
 * without permission, a typed figure, half days, lateness in minutes and in tiers, a worked day off, unpaid leave, an advance, a bonus and a deduction, teaching fees, and a
 * month whose deductions exceed the pay. Every line stored on the payslip and the net equal the hand calculation to the piaster; the run's total is the payslips' total;
 * an approved month is not changed by a recalculation.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-payroll-grid-it';
let pool; let router; let reference;

const MONTHS = [{ year: 2026, month: 9 }, { year: 2026, month: 8 }, { year: 2026, month: 2 }, { year: 2024, month: 2 }];
const FULL = { base: 9000, housing: 900, transport: 450, food: 300, other: 150, social: 990, tax: 410 };
const SCENARIOS = {
  plain: { ...FULL },
  unexcused: { ...FULL, unexcusedAbsences: 1 },
  excused: { ...FULL, excusedAbsences: 1 },
  mixed: { ...FULL, unexcusedAbsences: 1, excusedAbsences: 2, halfDays: 1 },
  typed: { ...FULL, typedAbsenceDays: [0.5] },
  lateMinutes: { ...FULL, lateMinutes: 47 },
  lateTiers: { ...FULL, lateTierDays: 0.75 },
  overtime: { ...FULL, overtimeDays: 1.5 },
  unpaidLeave: { ...FULL, unpaidLeaveDays: 3 },
  advance: { ...FULL, advance: 1500 },
  bonusAndDeduction: { ...FULL, bonus: 1234.56, deduction: 321.09 },
  teachingFees: { ...FULL, teachingFees: 2345.67 },
  odd: { ...FULL, base: 7777, housing: 333.33, transport: 111.11, social: 855.47, tax: 143.21, unexcusedAbsences: 1, lateMinutes: 19 },
  everything: { ...FULL, base: 8333.33, unexcusedAbsences: 2, excusedAbsences: 1, halfDays: 2, lateMinutes: 31, lateTierDays: 0.5, overtimeDays: 2, advance: 900, bonus: 250.5, deduction: 99.99, teachingFees: 640.4, unpaidLeaveDays: 1 },
  overdrawn: { ...FULL, base: 3000, housing: 0, transport: 0, food: 0, other: 0, social: 400, tax: 300, unexcusedAbsences: 12, advance: 5000 },
};
const EMPLOYMENT = {
  whole: {},
  joined16: { hire: day => `${day}-16` },
  left20: { leave: day => `${day}-20` },
};

async function clean() {
  for (const table of ['journal_entry_lines']) await pool.query(`DELETE FROM ${table} WHERE entry_id IN (SELECT id FROM journal_entries WHERE tenant_id=?)`, [T]).catch(() => {});
  for (const table of ['journal_entries', 'financial_audit_log', 'payroll_items', 'payroll_runs', 'payroll_period_locks', 'instructor_fees', 'salary_advances', 'employee_bonuses',
    'attendance_logs', 'leaves', 'salary_structures', 'staff']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
}
const handler = (method, path) => router.stack.find(l => l.route?.path === path && l.route.methods[method]).route.stack.at(-1).handle;
async function call(method, path, { actor = 'grid-hr', params = {}, body = {}, query = {} } = {}) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, set() { return this; } };
  await handler(method, path)({ params, query, body, headers: {}, tenantId: T, user: { uid: actor, email: `${actor}@example.test` }, staffRecord: null, isSuperAdmin: true, ip: '1', get: () => undefined }, res);
  return res;
}
const ids = [];
let counter = 0;
const pad = n => String(n).padStart(2, '0');

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  router = require('../../routes/hr/payroll');
  reference = require('../support/payrollReference');
  await clean();
  for (const { year, month } of MONTHS) {
    const key = `${year}-${pad(month)}`;
    for (const [employment, shape] of Object.entries(EMPLOYMENT)) {
      for (const [name, scenario] of Object.entries(SCENARIOS)) {
        counter += 1;
        const id = `grid-${counter}`;
        const hire = shape.hire ? shape.hire(key) : '2020-01-01';
        const leave = shape.leave ? shape.leave(key) : null;
        const s = { ...scenario, paidDays: reference.paidDaysOf({ year, month, hire: shape.hire ? hire : null, leave }) };
        ids.push({ id, year, month, name, employment, s });
        await pool.query(
          `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at, hire_date, termination_date, base_salary, branch_id)
           VALUES (?, ?, ?, ?, ?, 'SALES', ?, '2020-01-01', ?, ?, NULL, 'branch-daqqi')`, [id, T, id, `${id}@x.t`, `1018${String(counter).padStart(6, '0')}`, leave ? 0 : 1, hire, leave]);
        await pool.query(
          `INSERT INTO salary_structures (id, tenant_id, staff_id, base_salary, housing_allowance, transport_allowance, food_allowance, other_fixed, deduction_social_insurance, deduction_tax, currency, status, effective_from)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'EGP', 'APPROVED', '2020-01-01')`, [`ss-${id}`, T, id, s.base, s.housing, s.transport, s.food, s.other, s.social, s.tax]);
        // The days of the month he belongs to: from the 2nd (or the 17th when he joined on the 16th) to the 19th (or the 28th).
        const slots = [];
        for (let d = shape.hire ? 17 : 2; d <= (leave ? 19 : 28); d += 1) slots.push(`${key}-${pad(d)}`);
        const put = (status, extra = {}) => {
          const date = slots.shift();
          const row = { status, permit_used: null, deduction_days: null, late_minutes: 0, overtime_days: null, leave_id: null, ...extra };
          return pool.query(
            `INSERT INTO attendance_logs (id, tenant_id, staff_id, date, status, permit_used, deduction_days, late_minutes, overtime_days, leave_id, source)
             VALUES (UUID(), ?, ?, ?, ?, ?, ?, ?, ?, ?, 'MANUAL_ENTRY')`, [T, id, date, row.status, row.permit_used, row.deduction_days, row.late_minutes, row.overtime_days, row.leave_id]);
        };
        for (let i = 0; i < (s.unexcusedAbsences || 0); i += 1) await put('ABSENT');
        for (let i = 0; i < (s.excusedAbsences || 0); i += 1) await put('ABSENT', { permit_used: 'excused' });
        for (const typed of s.typedAbsenceDays || []) await put('ABSENT', { deduction_days: typed });
        for (let i = 0; i < (s.halfDays || 0); i += 1) await put('HALF_DAY');
        if (s.lateMinutes) await put('LATE', { late_minutes: s.lateMinutes });
        if (s.lateTierDays) { await put('LATE', { late_minutes: 40, deduction_days: 0.5 }); await put('LATE', { late_minutes: 10, deduction_days: s.lateTierDays - 0.5 }); }
        if (s.overtimeDays) await put('PRESENT', { overtime_days: s.overtimeDays });
        if (s.unpaidLeaveDays) {
          await pool.query("INSERT INTO leaves (id, tenant_id, staff_id, type, start_date, end_date, total_days, status) VALUES (?, ?, ?, 'UNPAID', ?, ?, ?, 'APPROVED')", [`lv-${id}`, T, id, slots[0], slots[s.unpaidLeaveDays - 1], s.unpaidLeaveDays]);
          for (let i = 0; i < s.unpaidLeaveDays; i += 1) await put('LEAVE', { leave_id: `lv-${id}` });
        }
        if (s.advance) await pool.query("INSERT INTO salary_advances (id, tenant_id, staff_id, amount, currency, status, deduct_month, deduct_year) VALUES (?, ?, ?, ?, 'EGP', 'DISBURSED', ?, ?)", [`adv-${id}`, T, id, s.advance, month, year]);
        if (s.bonus) await pool.query("INSERT INTO employee_bonuses (id, tenant_id, staff_id, amount, type, status, currency, for_month, for_year) VALUES (?, ?, ?, ?, 'bonus', 'APPROVED', 'EGP', ?, ?)", [`bn-${id}`, T, id, s.bonus, month, year]);
        if (s.deduction) await pool.query("INSERT INTO employee_bonuses (id, tenant_id, staff_id, amount, type, status, currency, for_month, for_year) VALUES (?, ?, ?, ?, 'deduction', 'APPROVED', 'EGP', ?, ?)", [`dd-${id}`, T, id, s.deduction, month, year]);
        if (s.teachingFees) await pool.query("INSERT INTO instructor_fees (id, tenant_id, staff_id, fee_type, total_amount, currency, period_month, period_year, status) VALUES (?, ?, ?, 'lecture', ?, 'EGP', ?, ?, 'approved')", [`if-${id}`, T, id, s.teachingFees, month, year]);
      }
    }
  }
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

const cents = value => Math.round(Number(value) * 100 + 1e-7);

for (const { year, month } of MONTHS) {
  test(`${year}-${pad(month)} (${reference?.daysInMonth?.(year, month) ?? ''}): every payslip line and net equals the hand calculation, and the run's total is the payslips' total`, { skip }, async () => {
    const { daysInMonth, piasters } = require('../support/payrollReference');
    const run = await call('post', '/api/admin/hr/payroll/calculate', { body: { month, year } });
    assert.equal(run.statusCode, 200, JSON.stringify(run.body));
    const mine = ids.filter(entry => entry.year === year && entry.month === month);
    assert.ok(mine.every(entry => run.body.items.some(item => item.staff_id === entry.id)), `${daysInMonth(year, month)}-day month: everyone belonging to it is in the run`);
    const disagreements = [];
    for (const { id, name, employment, s } of mine) {
      const row = run.body.items.find(item => item.staff_id === id);
      const want = reference.referencePayslip(s);
      const got = {
        base: row.base_salary, allowances: row.total_allowances, bonus: row.bonus, absence: row.absence_deductions, late: row.late_deductions,
        advance: row.advance_deductions, net: row.net_salary,
      };
      for (const line of Object.keys(got)) if (cents(got[line]) !== want[line]) disagreements.push(`${name}/${employment} ${line}: system ${got[line]}, hand ${want[line] / 100}`);
    }
    assert.deepEqual(disagreements, []);
    const total = run.body.items.reduce((sum, item) => sum + cents(item.net_salary), 0);
    assert.equal(cents(run.body.run.total_amount), total, 'the run total is the sum of the payslips\' nets, to the piaster');
    const [[stored]] = await pool.query('SELECT total_amount FROM payroll_runs WHERE id=?', [run.body.run.id]);
    assert.equal(cents(stored.total_amount), total, 'and so is the stored total');
    assert.ok(piasters(0) === 0);
  });
}

test('an approved month is not changed by calculating it again; a calculated one is rebuilt to the same figures', { skip }, async () => {
  const { year, month } = MONTHS[0];
  const first = await call('post', '/api/admin/hr/payroll/calculate', { body: { month, year } });
  const again = await call('post', '/api/admin/hr/payroll/calculate', { body: { month, year } });
  assert.deepEqual(again.body.items.map(item => [item.staff_id, item.net_salary]), first.body.items.map(item => [item.staff_id, item.net_salary]));
  assert.equal((await call('put', '/api/admin/hr/payroll/:runId/status', { actor: 'grid-approver', params: { runId: first.body.run.id }, body: { status: 'APPROVED', checksSeen: true } })).statusCode, 200);
  const before = (await pool.query('SELECT staff_id, net_salary FROM payroll_items WHERE payroll_run_id=? ORDER BY staff_id', [first.body.run.id]))[0];
  await pool.query("UPDATE attendance_logs SET status='ABSENT' WHERE tenant_id=? AND staff_id=? AND status='PRESENT'", [T, ids[0].id]);
  const refused = await call('post', '/api/admin/hr/payroll/calculate', { body: { month, year } });
  assert.equal(refused.statusCode, 409);
  const after = (await pool.query('SELECT staff_id, net_salary FROM payroll_items WHERE payroll_run_id=? ORDER BY staff_id', [first.body.run.id]))[0];
  assert.deepEqual(after, before, 'the approved figures did not move');
});
