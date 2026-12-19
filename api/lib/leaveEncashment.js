'use strict';

// «بدل رصيد الإجازات» (11 Nov 2026, the owner: the leave balance does not carry over — at the end of the year the days each employee has left are turned into money at his
// salary). For a year: every active employee with his entitlement, what he used, what is left, the day's pay and the amount (remaining days x a thirtieth of the monthly
// salary). On confirmation it writes ONE employee_bonuses row per employee (type bonus, source LEAVE_ENCASHMENT, PENDING so a second person approves it like every bonus),
// for the month HR chooses. Running it again for the same year updates the rows still pending and never touches an approved or rejected one. The new year's balance is
// the full entitlement whatever was paid: nothing here carries a day over (lib/leaveBalance.js counts a calendar year only).

const { addAdjustment, removePendingAdjustment, updatePendingAdjustment } = require('./salaryAdjustments');
const { getEffectiveHrPolicy } = require('./hrPolicy');
const { leaveBalances } = require('./leaveBalance');
const { dayPayEgp } = require('./payrollSalary');
const { monthsEmployedInYear } = require('./payrollProration');
const { getFxToEgp } = require('./finance');

const SOURCE = 'LEAVE_ENCASHMENT';
const round2 = value => Math.round((Number(value) || 0) * 100) / 100;

/** @returns {{ year: number, month: number, payYear: number }} or throws a 400 */
function periodOf({ year, month, payYear }) {
  const y = Number(year);
  // 14 Dec 2026, the owner: «في يناير اللي به رصيد إجازات بياخذه مكافاه» — paid in January of the next year unless HR picks another month.
  const unset = value => value === undefined || value === null || value === '';
  const m = unset(month) ? 1 : Number(month);
  const py = unset(payYear) ? (unset(month) ? y + 1 : y) : Number(payYear);
  if (!(Number.isInteger(y) && y >= 2020 && y <= 2100)) throw Object.assign(new Error('اختار السنة'), { statusCode: 400 });
  if (!(Number.isInteger(m) && m >= 1 && m <= 12)) throw Object.assign(new Error('اختار شهر الصرف'), { statusCode: 400 });
  if (!(Number.isInteger(py) && py >= y && py <= y + 1)) throw Object.assign(new Error('سنة الصرف لازم تكون نفس السنة أو اللي بعدها'), { statusCode: 400 });
  return { year: y, month: m, payYear: py };
}

/**
 * Every active employee (or the one named, leaving on `lastDay`: the share earned up to it) with the year's balance and what it is worth. An employee with no basic salary is listed with no day rate and no amount.
 * @returns {Promise<{ year, month, payYear, entitlement: number, rows: object[], total: number }>}
 */
async function encashmentList(db, { tenantId, year, month, payYear, staffId = null, lastDay = null }) {
  const entitlement = Number((await getEffectiveHrPolicy(db, tenantId, `${year}-12-31`)).annual_leave_days) || 21;
  const [staff] = await db.query(
    `SELECT id, name, role, hire_date, termination_date, is_active FROM staff WHERE tenant_id=? AND ${staffId ? 'id=?' : 'is_active=1'} AND deleted_at IS NULL ORDER BY name`, staffId ? [tenantId, staffId] : [tenantId]);
  const balances = await leaveBalances(db, { tenantId, year, entitlement });
  const fx = await getFxToEgp(tenantId);
  const [existing] = await db.query(
    `SELECT staff_id, status, amount FROM employee_bonuses WHERE tenant_id=? AND source=? AND JSON_UNQUOTE(JSON_EXTRACT(calc_json, '$.year'))=?`,
    [tenantId, SOURCE, String(year)]);
  const saved = new Map(existing.map(row => [row.staff_id, row]));
  const rows = [];
  for (const person of staff) {
    const balance = balances.get(person.id) || { used: 0 };
    // Someone who joined during the year earned the share of the entitlement for the months he belonged to, counted as payroll counts them.
    const earned = round2(entitlement * monthsEmployedInYear({ hireDate: person.hire_date, terminationDate: lastDay || person.termination_date, isActive: lastDay ? 0 : person.is_active, year }) / 12);
    const dayRate = await dayPayEgp(db, tenantId, person.id, payYear, month, fx);
    const remaining = Math.max(0, round2(earned - (Number(balance.used) || 0)));
    const amount = dayRate > 0 ? round2(remaining * dayRate) : 0;
    const row = saved.get(person.id);
    rows.push({
      staffId: person.id, name: person.name, role: person.role,
      entitlement: earned, used: Number(balance.used) || 0, remaining,
      // What the system counted (approved leaves, free days, absences «من الرصيد») and what HR entered by hand for the year.
      systemDays: round2((Number(balance.used) || 0) - (Number(balance.enteredDays) || 0)), enteredDays: Number(balance.enteredDays) || 0, enteredNote: balance.enteredNote || null,
      dayRate: dayRate > 0 ? round2(dayRate) : null, amount,
      noSalary: !(dayRate > 0),
      saved: row ? { status: row.status, amount: Number(row.amount) } : null,
    });
  }
  return { year, month, payYear, entitlement, rows, total: round2(rows.reduce((sum, row) => sum + row.amount, 0)) };
}

/**
 * Writes the year's encashment as one PENDING bonus per employee, inside the caller's transaction. A row already APPROVED (or REJECTED) is kept and reported; a pending one is
 * updated (its amount, its month); an employee whose amount is now nothing has his pending row removed. `skipStaffIds`: people the caller may not write for (his own).
 */
async function saveEncashment(db, { tenantId, year, month, payYear, actorId = null, skipStaffIds = [], staffId = null, lastDay = null }) {
  const list = await encashmentList(db, { tenantId, year, month, payYear, staffId, lastDay });
  const skip = new Set(skipStaffIds.map(String));
  const written = []; const updated = []; const kept = []; const cleared = []; const skipped = []; const noSalary = [];
  for (const row of list.rows) {
    if (skip.has(String(row.staffId))) { skipped.push({ staffId: row.staffId, name: row.name }); continue; }
    if (row.noSalary && row.remaining > 0) noSalary.push({ staffId: row.staffId, name: row.name });
    const [[current]] = await db.query(
      `SELECT id, status, amount FROM employee_bonuses
        WHERE tenant_id=? AND staff_id=? AND source=? AND JSON_UNQUOTE(JSON_EXTRACT(calc_json, '$.year'))=?
        ORDER BY created_at DESC LIMIT 1 FOR UPDATE`, [tenantId, row.staffId, SOURCE, String(year)]);
    if (current && current.status !== 'PENDING') { kept.push({ staffId: row.staffId, name: row.name, status: current.status, amount: Number(current.amount), now: row.amount }); continue; }
    if (!(row.amount > 0)) {
      if (current) { await removePendingAdjustment(db, { tenantId, id: current.id }); cleared.push(row.staffId); }
      continue;
    }
    const reason = `بدل رصيد الإجازات سنة ${year}: باقي ${row.remaining} يوم × ${row.dayRate} ج.م (يوم المرتب)`;
    const calc = { year, entitlement: row.entitlement, used: row.used, remaining: row.remaining, dayRate: row.dayRate };
    if (current) {
      await updatePendingAdjustment(db, { tenantId, id: current.id, amount: row.amount, reason, calc, month, year: payYear });
      updated.push({ staffId: row.staffId, name: row.name, amount: row.amount });
    } else {
      await addAdjustment(db, { tenantId, staffId: row.staffId, type: 'bonus', amount: row.amount, reason, month, year: payYear, createdBy: actorId, source: SOURCE, calc });
      written.push({ staffId: row.staffId, name: row.name, amount: row.amount });
    }
  }
  return { ...list, written, updated, kept, cleared, skipped, noSalary };
}

module.exports = { SOURCE, periodOf, encashmentList, saveEncashment };
