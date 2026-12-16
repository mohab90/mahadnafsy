// How long a client keeps a course or a track after subscribing, in words (15 Dec 2026, the owner: «الوصول للكورس سنه لكل الكورسات»,
// «سنه ونص للمعالج النفسي المحترف وسنتين ل العلاج النفسي المتكامل»). The months come from the item itself (courses.access_months,
// bundles.access_months), the same number lib/entitlements.js stamps on the enrolment; none named means a year.
export const DEFAULT_ACCESS_MONTHS = 12;

export function accessPeriodWords(months: unknown): string {
  const n = Math.floor(Number(months));
  const m = Number.isFinite(n) && n > 0 ? n : DEFAULT_ACCESS_MONTHS;
  if (m === 12) return 'سنة';
  if (m === 18) return 'سنة ونص';
  if (m === 24) return 'سنتين';
  if (m % 12 === 0) { const years = m / 12; return years <= 10 ? `${years} سنين` : `${years} سنة`; }
  if (m === 1) return 'شهر';
  if (m === 2) return 'شهرين';
  return m <= 10 ? `${m} شهور` : `${m} شهر`;
}

export function accessPeriodLine(months: unknown): string {
  return `وصول للمحتوى لمدة ${accessPeriodWords(months)} من تاريخ الاشتراك`;
}
