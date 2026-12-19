import type { InstallmentEntry } from '../types';

// What a plan has had paid on it and what it still asks for — the one reading every screen that shows a plan uses (18 Dec 2026 live test: a 100 EGP «قسط»
// was written on the plan as a part of its first instalment (api/lib/planFollowsMoney.js), but the client's side card counted only instalments marked paid
// and read «0/4 قسط · قادم … 1,000», and the plans panel read «0 من 3,700», while the certificate screen said 200 of 3,800 for the same course).
//
// An instalment paid in part keeps its paid date empty and carries the part in paidAmount; a paid one carries its paid date (and paidAmount when it differs).
// Amounts are added in piastres.

const cents = (value: number | undefined | null) => Math.round((Number(value) || 0) * 100);

/** An instalment as either reader hands it over: the client page's mapper (installmentPlanMapper.ts) puts a part in paidAmount, the API's own
 *  shape (api/lib/installmentMath.js planEntries, the online clients table) puts it in partialPaid. Both are read. */
type EntryLike = Pick<InstallmentEntry, 'amount' | 'paidAt' | 'paidAmount'> & { partialPaid?: number | null };

const partOf = (entry: EntryLike) => Math.max(0, Number(entry.paidAmount ?? entry.partialPaid) || 0);

/** What came in on one instalment: all of it once paid, else the part paid so far. */
export function entryPaid(entry: EntryLike): number {
  if (entry.paidAt) return entry.paidAmount != null ? Number(entry.paidAmount) || 0 : Number(entry.amount) || 0;
  return partOf(entry);
}

/** What one instalment still asks for (nothing once it is paid). */
export function entryOutstanding(entry: EntryLike): number {
  if (entry.paidAt) return 0;
  return Math.max(0, cents(entry.amount) - cents(partOf(entry))) / 100;
}

export interface PlanProgress {
  /** What the plan was made for (what was left on the item when it was set — the booking is outside it). */
  total: number;
  /** Paid on the plan, parts of instalments included. */
  paid: number;
  remaining: number;
  paidCount: number;
  count: number;
  /** The earliest instalment still open: its day, what it still asks for and the part already paid on it. */
  next: { dueDate: string; outstanding: number; partial: number } | null;
}

export function planProgress(plan: { totalAmount: number; entries: (EntryLike & { dueDate: string })[] }): PlanProgress {
  const entries = plan.entries || [];
  const paid = entries.reduce((sum, entry) => sum + cents(entryPaid(entry)), 0);
  const asked = entries.reduce((sum, entry) => sum + cents(entry.amount), 0);
  const total = Math.max(cents(plan.totalAmount), asked);
  const open = entries.filter(entry => !entry.paidAt && entry.dueDate && entryOutstanding(entry) > 0)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const first = open[0];
  return {
    total: total / 100,
    paid: paid / 100,
    remaining: Math.max(0, total - paid) / 100,
    paidCount: entries.filter(entry => entry.paidAt).length,
    count: entries.length,
    next: first ? { dueDate: first.dueDate, outstanding: entryOutstanding(first), partial: entryPaid(first) } : null,
  };
}

/** What is overdue on the plans by `today` (YYYY-MM-DD): what the late instalments still ask for, parts already paid taken off. */
export function overdueOutstanding(plans: { entries: (EntryLike & { dueDate: string })[] }[], today: string): number {
  const total = plans.flatMap(plan => plan.entries || [])
    .filter(entry => !entry.paidAt && entry.dueDate && entry.dueDate < today)
    .reduce((sum, entry) => sum + cents(entryOutstanding(entry)), 0);
  return total / 100;
}
