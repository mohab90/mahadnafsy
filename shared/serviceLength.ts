/**
 * How long someone has worked at the institute, in one wording on every screen (17 Dec 2026 live test): the same employee read «2 سنة و12 شهر»
 * on the HR card and «سنتين و11 شهور» on another page. Each page had its own copy: months were 30.4 days and rounded, so 2 years and 11.6
 * months became «2 سنة و12 شهر»; and the words did not follow Arabic counting.
 *
 * The span is counted on the calendar (Cairo dates): from the day they joined to today, whole months, then whole years.
 */
import { cairoDateOnly } from './cairoDate';

/** Whole years, months and (under a month) days from `joinedAt` to `now`, on Cairo's calendar; null for no date or one still to come. */
export function serviceSpan(joinedAt: string | null | undefined, now?: Date | string | number): { years: number; months: number; days: number } | null {
  if (!joinedAt) return null;
  const from = /^\d{4}-\d{2}-\d{2}$/.test(String(joinedAt)) ? String(joinedAt) : cairoDateOnly(joinedAt);
  const to = cairoDateOnly(now);
  if (!from || !to || from > to) return null;
  const [y1, m1, d1] = from.split('-').map(Number);
  const [y2, m2, d2] = to.split('-').map(Number);
  const totalMonths = (y2 - y1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0);
  const days = Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1 + totalMonths, d1)) / 86400000);
  return { years: Math.floor(totalMonths / 12), months: totalMonths % 12, days };
}

/** «سنة / سنتين / 3 سنين / 11 سنة», «شهر / شهرين / 3 شهور / 11 شهر», «يوم / يومين / 3 أيام / 11 يوم». */
function counted(n: number, one: string, two: string, few: string): string {
  if (n === 1) return one;
  if (n === 2) return two;
  return `${n} ${n >= 3 && n <= 10 ? few : one}`;
}
export const yearsCount = (n: number) => counted(n, 'سنة', 'سنتين', 'سنين');
export const monthsCount = (n: number) => counted(n, 'شهر', 'شهرين', 'شهور');
export const daysCount = (n: number) => counted(n, 'يوم', 'يومين', 'أيام');

/** «سنتين و11 شهر», «سنة», «4 شهور», «أقل من شهر» … or '' when there is no date. */
export function serviceLengthLabel(joinedAt: string | null | undefined, now?: Date | string | number): string {
  const span = serviceSpan(joinedAt, now);
  if (!span) return '';
  if (!span.years && !span.months) return span.days ? daysCount(span.days) : 'من النهارده';
  return [span.years ? yearsCount(span.years) : '', span.months ? monthsCount(span.months) : ''].filter(Boolean).join(' و');
}
