'use strict';

// How a payroll run recovers salary advances (migration 385, 11 Nov 2026, the owner: «موافق لعمود السلف»).
//
// The run reads every DISBURSED advance whose deduction month is this month or earlier and takes what is still owed (amount - recovered_amount), oldest first, only as
// far as the salary carries it. CALCULATE writes nothing to an advance: the split is kept on the payslip (calculation_details.advances) and recovered_amount grows only
// when the run is PAID, from that same split — so a recalculation, or a run that is cancelled, leaves every advance as it was, and one advance cannot be taken twice.

const cents = value => Math.round((Number(value) || 0) * 100);
const fromCents = value => value / 100;

/** Every DISBURSED advance of these employees due in (year, month) or earlier, oldest first, each with what this month may take of it (due_now). */
async function dueAdvances(db, tenantId, staffIds, year, month) {
  if (!staffIds.length) return [];
  const [rows] = await db.query(
    `SELECT id, staff_id, amount, recovered_amount, installments, currency, deduct_month, deduct_year
       FROM salary_advances
      WHERE tenant_id=? AND staff_id IN (?) AND status='DISBURSED'
        AND deduct_year IS NOT NULL AND deduct_month IS NOT NULL
        AND deduct_year*12 + deduct_month <= ?
      ORDER BY deduct_year, deduct_month, disbursed_at, created_at, id`,
    [tenantId, staffIds, year * 12 + month]);
  return rows.map(row => ({ ...row, due_now: dueBy(row, year, month) }));
}

/** What is still owed on an advance, in its own currency (never below zero). */
const owedOf = advance => Math.max(0, fromCents(cents(advance.amount) - cents(advance.recovered_amount)));

/** One month's instalment of an advance split over `installments` months (owner, 8 Dec 2026). */
const installmentOf = advance => fromCents(Math.round(cents(advance.amount) / Math.max(1, Number(advance.installments) || 1)));

/**
 * What a run for (year, month) may take of an advance: every instalment due by that month (the deduction month is the first; the last takes the cents the split
 * leaves), less what is already recovered — so an instalment the salary could not carry is taken up the month after. One instalment = the whole advance, as before.
 */
function dueBy(advance, year, month) {
  const count = Math.max(1, Number(advance.installments) || 1);
  const months = year * 12 + month - (Number(advance.deduct_year) * 12 + Number(advance.deduct_month)) + 1;
  if (months <= 0) return 0;
  const dueCents = months >= count ? cents(advance.amount) : Math.round(cents(advance.amount) / count) * months;
  return Math.max(0, fromCents(dueCents - cents(advance.recovered_amount)));
}

/** What this month takes of an advance: its due_now when dueAdvances set it, else all that is owed. */
const takeOf = advance => (advance.due_now == null ? owedOf(advance) : Math.min(owedOf(advance), Math.max(0, Number(advance.due_now) || 0)));

/** What this month takes, in EGP, over the advances dueAdvances returned for him: the instalments due, not the whole advance (8 Dec 2026). */
function owedEgp(advances, fx = {}) {
  return advances.reduce((sum, advance) => sum + takeOf(advance) * Number(fx[String(advance.currency || 'EGP').toUpperCase()] || 1), 0);
}

/**
 * Spread what the salary could absorb (applied, in EGP) over one employee's advances, oldest first.
 * @returns {{ lines: object[], owedBefore: number, owedAfter: number }} lines are in EGP and in the advance's own currency; owed* in EGP
 */
function allocateAdvances(advances, appliedEgp, fx = {}) {
  let left = cents(appliedEgp);
  const lines = [];
  let owedBefore = 0;
  let owedAfter = 0;
  for (const advance of advances) {
    const currency = String(advance.currency || 'EGP').toUpperCase();
    const rate = Number(fx[currency] || 1);
    const owed = owedOf(advance);
    const owedInEgp = cents(owed * rate);
    // Only this month's instalments are taken; what is owed after them stays for the months to come.
    const due = takeOf(advance);
    const dueInEgp = Math.min(owedInEgp, cents(due * rate));
    const takenEgp = Math.min(left, dueInEgp);
    left -= takenEgp;
    // The whole of what was due is recorded as exactly that, so a rate that does not divide evenly leaves no cent behind on a settled advance.
    const taken = takenEgp >= dueInEgp ? due : Math.round(fromCents(takenEgp) / rate * 100) / 100;
    owedBefore += owedInEgp;
    owedAfter += owedInEgp - takenEgp;
    lines.push({
      id: advance.id, currency, amount: Number(advance.amount), recoveredBefore: Number(advance.recovered_amount) || 0,
      dueMonth: advance.deduct_month, dueYear: advance.deduct_year, installments: Math.max(1, Number(advance.installments) || 1), installment: installmentOf(advance), dueNow: due,
      owedBefore: owed, applied: taken, appliedEgp: fromCents(takenEgp), owedAfter: Math.max(0, Math.round((owed - taken) * 100) / 100),
    });
  }
  return { lines, owedBefore: fromCents(owedBefore), owedAfter: fromCents(owedAfter) };
}

class AdvancesChangedError extends Error {
  constructor(advanceId) {
    super('A salary advance in this run was recovered by another run since it was calculated');
    this.code = 'PAYROLL_ADVANCES_CHANGED';
    this.advanceId = advanceId;
  }
}

/**
 * The run is being PAID: add each payslip's recorded split to the advances. Inside the run's transaction. An advance that no longer has what the payslip took from
 * it (another run was paid first) refuses the payment — the payslip would otherwise have taken from the employee what he no longer owes; cancel the run and
 * calculate it again.
 * @returns {Promise<{ recovered: number, settled: number }>} advances touched, and advances now fully recovered
 */
async function recoverAdvancesOfPaidRun(db, tenantId, runId) {
  const [items] = await db.query(
    `SELECT calculation_details FROM payroll_items WHERE tenant_id=? AND payroll_run_id=?`, [tenantId, runId]);
  let recovered = 0;
  let settled = 0;
  for (const item of items) {
    let details = item.calculation_details;
    try { details = typeof details === 'string' ? JSON.parse(details) : (details || {}); } catch { details = {}; }
    for (const line of Array.isArray(details.advances) ? details.advances : []) {
      if (!(cents(line.applied) > 0)) continue;
      const [[advance]] = await db.query(
        `SELECT id, amount, recovered_amount, status FROM salary_advances WHERE id=? AND tenant_id=? FOR UPDATE`, [line.id, tenantId]);
      if (!advance || advance.status !== 'DISBURSED' || cents(line.applied) > cents(advance.amount) - cents(advance.recovered_amount)) throw new AdvancesChangedError(line.id);
      const nowRecovered = cents(advance.recovered_amount) + cents(line.applied);
      const done = nowRecovered >= cents(advance.amount);
      await db.query(
        `UPDATE salary_advances SET recovered_amount=?, status=IF(?, 'DEDUCTED', status), deducted_payroll_run_id=IF(?, ?, deducted_payroll_run_id)
          WHERE id=? AND tenant_id=?`,
        [fromCents(Math.min(nowRecovered, cents(advance.amount))), done ? 1 : 0, done ? 1 : 0, runId, line.id, tenantId]);
      recovered += 1;
      if (done) settled += 1;
    }
  }
  return { recovered, settled };
}

const money = value => Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 });
const namesAnAdvance = text => /سلف/.test(String(text || ''));

/**
 * Payroll takes a disbursed advance by itself, so the same advance typed as a deduction is taken twice. A deduction whose reason names an advance is refused while
 * one is still owed; one of exactly the instalment's (or the debt's) amount asks first (confirmed = the person said it is something else).
 * @returns {Promise<null | { error: string, code: string }>}
 */
async function advanceClash(db, { tenantId, staffId, month, year, amount, reason, confirmed = false }) {
  const [rows] = await db.query(
    `SELECT amount, recovered_amount, installments, currency, deduct_month, deduct_year FROM salary_advances
      WHERE tenant_id=? AND staff_id=? AND status='DISBURSED' AND deduct_month IS NOT NULL AND deduct_year IS NOT NULL`, [tenantId, staffId]);
  const owed = rows.filter(row => owedOf(row) > 0);
  if (!owed.length) return null;
  if (namesAnAdvance(reason)) {
    const first = owed[0];
    return {
      error: `الموظف ده عليه سلفة باقي منها ${money(owedOf(first))} والمسير بيخصمها لوحده من أول ${first.deduct_month}/${first.deduct_year} — لو اتسجلت خصم كمان هتتخصم مرتين.`,
      code: 'ADVANCE_DEDUCTED_BY_PAYROLL',
    };
  }
  if (confirmed) return null;
  const same = owed.find(row => [dueBy(row, Number(year), Number(month)), owedOf(row)].some(value => value > 0 && Math.abs(value - Number(amount)) < 0.01));
  return same ? {
    error: `المبلغ ده (${money(amount)}) هو نفس اللي المسير هيخصمه لوحده من سلفة الموظف. لو ده خصم السلفة متسجلوش، ولو خصم تاني أكّد.`,
    code: 'ADVANCE_SAME_AMOUNT',
  } : null;
}

module.exports = { namesAnAdvance, advanceClash, dueAdvances, owedOf, dueBy, installmentOf, owedEgp, allocateAdvances, recoverAdvancesOfPaidRun, AdvancesChangedError };
