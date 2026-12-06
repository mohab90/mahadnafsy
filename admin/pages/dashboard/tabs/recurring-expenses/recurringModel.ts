// «المصروفات المتكررة»: the words, what a month of them costs (a weekly one is 52 a year, not 4), which are due in the next seven days, the filter, the split by
// category and what the add sends. Pure, so each is tested (api/tests/recurringExpensesModelPinned.test.js).
export type Frequency = 'monthly' | 'quarterly' | 'yearly' | 'weekly';

export interface RecurringItem {
  id: string; title: string; amount_egp: number; category: string; notes: string | null; frequency: Frequency;
  day_of_month: number; is_active: boolean | number; last_run: string | null; created_at: string; box_method?: string | null;
}

export const FREQ_LABELS: Record<Frequency, string> = { weekly: 'أسبوعي', monthly: 'شهري', quarterly: 'ربع سنوي', yearly: 'سنوي' };
/** The cadences a new or edited one may take: the server runs these (api/lib/recurringExpenseRun.js); a weekly one is only read, from before 7 Dec 2026. */
export const OFFERED_FREQUENCIES: Frequency[] = ['monthly', 'quarterly', 'yearly'];
/** How many times a year each frequency charges. */
export const FREQ_MULTIPLIER: Record<Frequency, number> = { weekly: 52, monthly: 12, quarterly: 4, yearly: 1 };
export const CATEGORY_LABELS: Record<string, string> = {
  SALARIES: 'رواتب', MARKETING: 'تسويق', RENT: 'إيجار', SOFTWARE: 'برمجيات', EQUIPMENT: 'معدات', UTILITIES: 'مرافق', MAINTENANCE: 'صيانة', TRAVEL: 'سفر', OTHER: 'أخرى',
};
export const CATEGORIES = Object.keys(CATEGORY_LABELS);
export const CAT_COLORS: Record<string, string> = {
  SALARIES: 'bg-blue-100 text-blue-700', MARKETING: 'bg-purple-100 text-purple-700',
  RENT: 'bg-amber-100 text-amber-700', SOFTWARE: 'bg-teal-100 text-teal-700',
  EQUIPMENT: 'bg-gray-100 text-gray-700', OTHER: 'bg-pink-100 text-pink-700',
};

export type Draft = { title?: string; amount_egp?: number; category?: string; frequency?: Frequency; day_of_month?: number; notes?: string; box_method?: string };

const perMonth = (item: Pick<RecurringItem, 'amount_egp' | 'frequency'>): number => item.amount_egp * ((FREQ_MULTIPLIER[item.frequency] ?? 0) / 12);

/** A monthly item is due soon when its day falls in the next seven days — counting past the end of the month into the start of the next one. */
export function isDueSoon(item: Pick<RecurringItem, 'frequency' | 'day_of_month'>, today: number, daysInMonth: number): boolean {
  if (item.frequency !== 'monthly') return false;
  const ahead = (((item.day_of_month - today) % daysInMonth) + daysInMonth) % daysInMonth;
  return ahead <= 7;
}

/** The cards: what the active ones cost a month and a year, how many are active, and how many monthly ones fall in the next seven days. Inactive ones count for nothing. */
export function recurringStats(items: RecurringItem[], today: number, daysInMonth: number) {
  const active = items.filter(i => i.is_active);
  const monthlyTotal = active.reduce((s, i) => s + perMonth(i), 0);
  return { monthlyTotal, yearlyTotal: monthlyTotal * 12, dueSoon: active.filter(i => isDueSoon(i, today, daysInMonth)).length, activeCount: active.length };
}

/** The monthly cost of each category of the active ones, the biggest first. */
export function byCategory(items: RecurringItem[]): [string, number][] {
  const cats: Record<string, number> = {};
  items.filter(i => i.is_active).forEach(i => { cats[i.category] = (cats[i.category] || 0) + perMonth(i); });
  return Object.entries(cats).sort((a, b) => b[1] - a[1]);
}

/** «all», «active», «inactive», or a category key. */
export const filterItems = (items: RecurringItem[], filter: string): RecurringItem[] =>
  items.filter(i => (filter === 'all' ? true : filter === 'active' ? !!i.is_active : filter === 'inactive' ? !i.is_active : i.category === filter));

/** A new item needs a name and an amount; the rest has defaults (other, monthly, the 1st). */
export function addRequest(draft: Draft): { error: string } | { payload: Record<string, unknown> } {
  if (!draft.title?.trim() || !draft.amount_egp) return { error: 'أدخل الاسم والمبلغ' };
  return { payload: { title: draft.title.trim(), amount_egp: draft.amount_egp, category: draft.category || 'OTHER', frequency: draft.frequency || 'monthly', day_of_month: draft.day_of_month || 1, notes: draft.notes || null, box_method: draft.box_method || null } };
}

export const money = (n: number): string => n.toLocaleString('ar-EG-u-nu-latn', { maximumFractionDigits: 0 });
