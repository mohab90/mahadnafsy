'use strict';
/**
 * Pure logic for confirming one installment-plan entry as paid — no DB
 * calls, so it's trivially unit-testable. Used by routes/installments.js.
 */
function tryJsonArr(value) {
  if (Array.isArray(value)) return value;
  if (value == null) return [];
  try { const v = JSON.parse(value); return Array.isArray(v) ? v : []; } catch { return []; }
}

// installment_plans stores one plan as parallel JSON arrays. Everything that
// reads a plan has to walk them in step; this is that walk, in the shape both
// dashboards declare. Kept here so the customer's view of a plan and the
// admin's are computed from one place.
function planEntries(plan) {
  const amounts = tryJsonArr(plan.installment_amounts);
  const dueDates = tryJsonArr(plan.due_dates);
  const paidDates = tryJsonArr(plan.paid_dates);
  const paidAmounts = tryJsonArr(plan.paid_amounts);
  const count = Number(plan.installments_count) || dueDates.length;
  const fallback = count > 0 ? (Number(plan.total_amount) || 0) / count : 0;
  const entries = [];
  for (let i = 0; i < count; i++) {
    if (!dueDates[i]) continue;
    entries.push({
      id: `${plan.id}-${i + 1}`,
      // The entry's place in the plan's own arrays: an entry with no date is skipped above, so the place in this list is not it (QA 31).
      index: i,
      amount: Number(amounts[i] ?? fallback) || 0,
      currency: plan.currency || 'EGP',
      dueDate: String(dueDates[i]).slice(0, 10),
      paidAt: paidDates[i] ? String(paidDates[i]).slice(0, 10) : undefined,
      paidAmount: paidDates[i] && paidAmounts[i] != null ? Number(paidAmounts[i]) : undefined,
      // Paid in part: what came in so far against an entry still due.
      partialPaid: !paidDates[i] && Number(paidAmounts[i]) > 0 ? Number(paidAmounts[i]) : undefined,
    });
  }
  return entries;
}

function mapInstallmentPlan(plan) {
  return {
    id: plan.id,
    courseId: plan.course_id || undefined,
    courseTitle: plan.course_title || plan.title || undefined,
    totalAmount: Number(plan.total_amount) || 0,
    currency: plan.currency || 'EGP',
    entries: planEntries(plan),
    notes: plan.notes || undefined,
    createdAt: plan.created_at,
  };
}

// Throws a { statusCode } error for invalid input, otherwise returns the new
// column values to persist plus a summary of what happened.
function applyInstallmentPayment(plan, { index, paidAmount, paidDate, paymentId }) {
  if (!Number.isInteger(index) || index < 0) {
    const e = new Error('Invalid entry index'); e.statusCode = 400; throw e;
  }
  if (!Number.isFinite(paidAmount) || paidAmount <= 0) {
    const e = new Error('amount must be positive'); e.statusCode = 400; throw e;
  }

  const amounts = tryJsonArr(plan.installment_amounts);
  const dueDates = tryJsonArr(plan.due_dates);
  const paidDates = tryJsonArr(plan.paid_dates);
  const paymentIds = tryJsonArr(plan.payment_ids);
  const paidAmounts = tryJsonArr(plan.paid_amounts);

  if (index >= amounts.length) {
    const e = new Error('Entry index out of range'); e.statusCode = 400; throw e;
  }
  if (paidDates[index]) {
    const e = new Error('This installment is already paid'); e.statusCode = 409; throw e;
  }

  // Less than the instalment is a part of it, not the instalment. Any amount
  // used to mark the entry paid, so 500 against 3,000 closed it: the plan read
  // fully paid and nobody chased the 2,500. The parts add up on paid_amounts,
  // and the entry is paid — its date and payment set — once they cover it.
  // Until then the readers that list what is due (finance-documents.js) see the rest.
  const scheduled = Number(amounts[index]) || 0;
  const total = Math.round(((Number(paidAmounts[index]) || 0) + Number(paidAmount)) * 100) / 100;
  paidAmounts[index] = total;
  const settled = total + 0.005 >= scheduled;
  if (settled) {
    paidDates[index] = paidDate;
    paymentIds[index] = paymentId;
  }
  const paidCount = paidDates.filter(Boolean).length;
  const status = paidCount >= amounts.length ? 'completed' : 'active';

  return {
    installmentAmounts: amounts, dueDates, paidDates, paymentIds, paidAmounts,
    paidCount, status, scheduledAmount: amounts[index],
    partial: !settled, remaining: settled ? 0 : Math.round((scheduled - total) * 100) / 100,
  };
}

// Removes one not-yet-paid scheduled entry (e.g. the admin over-scheduled).
// Refuses to touch an entry that's already been paid — that would silently
// detach a real payments row from its plan's schedule.
// `force` (the owner's powers, 10 Dec 2026: «مينفعش يكون في حاجه علي السيستم مقدرش اعدلها او امسحها») removes a paid entry too: the payment itself stays.
function removeInstallmentEntry(plan, { index, force = false }) {
  if (!Number.isInteger(index) || index < 0) {
    const e = new Error('Invalid entry index'); e.statusCode = 400; throw e;
  }
  const amounts = tryJsonArr(plan.installment_amounts);
  const dueDates = tryJsonArr(plan.due_dates);
  const paidDates = tryJsonArr(plan.paid_dates);
  const paymentIds = tryJsonArr(plan.payment_ids);
  const paidAmounts = tryJsonArr(plan.paid_amounts);

  if (index >= amounts.length) {
    const e = new Error('Entry index out of range'); e.statusCode = 400; throw e;
  }
  if (!force && (paidDates[index] || Number(paidAmounts[index]) > 0)) {
    const e = new Error('القسط ده اتدفع — مسحه للأدمن بس'); e.statusCode = 409; throw e;
  }

  amounts.splice(index, 1);
  dueDates.splice(index, 1);
  paidDates.splice(index, 1);
  paymentIds.splice(index, 1);
  paidAmounts.splice(index, 1);
  const totalAmount = amounts.reduce((sum, a) => sum + (Number(a) || 0), 0);

  return {
    installmentAmounts: amounts, dueDates, paidDates, paymentIds, paidAmounts,
    installmentsCount: amounts.length, totalAmount,
  };
}

// One entry's amount or due date changed. A paid entry is changed with `force` only (the owner's powers); the plan's total follows its entries.
function editInstallmentEntry(plan, { index, amount, dueDate, force = false }) {
  const amounts = tryJsonArr(plan.installment_amounts);
  const dueDates = tryJsonArr(plan.due_dates);
  const paidDates = tryJsonArr(plan.paid_dates);
  const paidAmounts = tryJsonArr(plan.paid_amounts);
  if (!Number.isInteger(index) || index < 0 || index >= amounts.length) { const e = new Error('Entry index out of range'); e.statusCode = 400; throw e; }
  if (!force && (paidDates[index] || Number(paidAmounts[index]) > 0)) { const e = new Error('القسط ده اتدفع — تعديله للأدمن بس'); e.statusCode = 409; throw e; }
  if (amount != null) {
    const value = Math.round(Number(amount) * 100) / 100;
    if (!Number.isFinite(value) || !(value > 0)) { const e = new Error('المبلغ لازم يكون أكبر من صفر'); e.statusCode = 400; throw e; }
    amounts[index] = value;
  }
  if (dueDate != null) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dueDate))) { const e = new Error('تاريخ القسط غلط'); e.statusCode = 400; throw e; }
    dueDates[index] = String(dueDate);
  }
  const totalAmount = Math.round(amounts.reduce((sum, a) => sum + (Number(a) || 0), 0) * 100) / 100;
  return { installmentAmounts: amounts, dueDates, totalAmount };
}

// A payment taken back (its transfer untied): the entries it closed are open again and what it brought off them.
function reopenEntriesOfPayment(plan, { paymentId, amount }) {
  const amounts = tryJsonArr(plan.installment_amounts);
  const paidDates = tryJsonArr(plan.paid_dates);
  const paymentIds = tryJsonArr(plan.payment_ids);
  const paidAmounts = tryJsonArr(plan.paid_amounts);
  let left = Number(amount) || 0; let changed = false;
  paymentIds.forEach((id, i) => {
    if (id !== paymentId) return;
    const back = Math.min(left, Number(paidAmounts[i]) || 0);
    paidAmounts[i] = Math.round(((Number(paidAmounts[i]) || 0) - back) * 100) / 100;
    left -= back; paidDates[i] = null; paymentIds[i] = null; changed = true;
  });
  const paidCount = paidDates.filter(Boolean).length;
  return { changed, paidDates, paymentIds, paidAmounts, paidCount, status: paidCount >= amounts.length ? 'completed' : 'active' };
}

/**
 * What an unpaid instalment still asks for: its amount less the part already paid on it (the plan's paid_amounts at its place). installment_entries keeps the
 * whole amount, so a list read from it shows 1,000 late on an instalment that has 100 in (18 Dec 2026 live test). `seq` is the entry's place in the plan (0-based).
 */
function entryOutstandingOf(amount, seq, paidAmountsJson) {
  const part = Number(tryJsonArr(paidAmountsJson)[Number(seq)]) || 0;
  return Math.max(0, Math.round(((Number(amount) || 0) - part) * 100)) / 100;
}

module.exports = { entryOutstandingOf, editInstallmentEntry, reopenEntriesOfPayment, applyInstallmentPayment, removeInstallmentEntry, tryJsonArr, planEntries, mapInstallmentPlan };
