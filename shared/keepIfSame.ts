/**
 * For a screen that polls: keeps the value it already shows when the server answered the same thing again, so React keeps the same
 * object and nothing below it renders again (26 Nov 2026, «الحركة تقيلة جدا داخل صندوق المراسلة»: the inbox and «واتسابي» polled every
 * 4–10 seconds and replaced every chat and every message each time, redrawing hundreds of rows while nothing had changed).
 *
 * Use as `setRows(current => keepIfSame(current, fresh))`.
 */
export function keepIfSame<T>(current: T, fresh: T): T {
  if (current === fresh) return current;
  try { return JSON.stringify(current) === JSON.stringify(fresh) ? current : fresh; } catch { return fresh; }
}
