// A count on a screen's banner or chip while its figure is on the way: «…», pulsing, never «0». «قاعدة العملاء» showed its six counters as 0
// until the summary arrived, and «عملاء الدقي» the same (live test, 18 Dec 2026) — a 0 that reads as «nobody».
export const formatCount = (value: number) => value.toLocaleString('ar-EG-u-nu-latn');

/** The figure, or a pulsing «…» while `value` is null/undefined (or `loading`). */
export function CountFigure({ value, loading = false, format = formatCount }: { value: number | null | undefined; loading?: boolean; format?: (value: number) => string }) {
  if (loading || value === null || value === undefined || !Number.isFinite(value)) {
    return <span className="animate-pulse opacity-70" aria-label="جاري التحميل" aria-busy="true">…</span>;
  }
  return <>{format(value)}</>;
}
