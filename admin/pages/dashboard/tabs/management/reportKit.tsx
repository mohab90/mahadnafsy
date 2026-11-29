import { useCallback, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { cairoDay } from '../../../../../shared/cairoDate';
import { rangeDates, type ReportRange } from './rangeDates';
import { RANGES, type RangeKey } from '../ManagementHubTab';

/**
 * One kit for every department's evaluation / report page, so «لوحة الإدارة» and the pages it links to are one system (17 Nov 2026):
 * the same period buttons (النهارده · امبارح · الأسبوع · 15 يوم · الشهر · فترة معينة), kept in view while scrolling, the same days behind each
 * button as the management page, and the same choice remembered between them — pick «الشهر» on one and the next opens on «الشهر».
 */
const STORAGE = 'mgmt-hub-filters';
export { rangeDates, type ReportRange };

function stored(): ReportRange {
  const today = cairoDay(new Date());
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE) || '{}');
    return { range: RANGES.some(([key]) => key === saved.range) ? saved.range : 'month', from: saved.from || today, to: saved.to || today };
  } catch { return { range: 'month', from: today, to: today }; }
}

/** The period of a report page, shared with the management page through the same saved choice. */
export function useReportRange() {
  const [state, setState] = useState<ReportRange>(stored);
  const set = useCallback((patch: Partial<ReportRange>) => setState(current => {
    const next = { ...current, ...patch };
    try {
      let saved: Record<string, unknown> = {};
      try { saved = JSON.parse(localStorage.getItem(STORAGE) || '{}'); } catch { /* start again */ }
      localStorage.setItem(STORAGE, JSON.stringify({ ...saved, range: next.range, from: next.from, to: next.to }));
    } catch { /* the choice just does not stay */ }
    return next;
  }), []);
  const [refresh, setRefresh] = useState(0);
  const dates = rangeDates(state);
  return { ...state, set, dates, refresh, reload: () => setRefresh(value => value + 1) };
}

/**
 * The period buttons of every report page and of the management page: one bar, sticky directly under the pinned top bar (its height is published by useStickyBarOffset,
 * so there is no gap whatever the top bar's height is) and one row on a phone — it scrolls sideways instead of wrapping into several rows.
 */
export function ReportFilterBar({ range, from, to, set, reload, loading = false, children }: {
  range: RangeKey; from: string; to: string; set: (patch: Partial<ReportRange>) => void; reload: () => void; loading?: boolean; children?: React.ReactNode;
}) {
  const field = 'rounded-xl border border-gray-200 bg-white px-3 py-1.5 text-xs font-bold text-gray-700 outline-none focus:border-indigo-400';
  return (
    <div className="sticky top-[var(--dash-nav-bottom,68px)] z-30 flex flex-nowrap items-center gap-2 overflow-x-auto rounded-2xl border border-gray-200 bg-white/95 p-2 shadow-md backdrop-blur [&>*]:shrink-0 [scrollbar-width:none] sm:p-2.5" data-testid="report-filters">
      <div className="flex gap-1">
        {RANGES.map(([key, label]) => (
          <button key={key} type="button" onClick={() => set({ range: key })}
            className={`whitespace-nowrap rounded-xl px-3 py-1.5 text-xs font-bold transition ${range === key ? 'bg-indigo-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>{label}</button>
        ))}
      </div>
      {range === 'custom' && (
        <div className="flex items-center gap-1 text-xs text-gray-500">
          من <input type="date" value={from} max={to} onChange={event => set({ from: event.target.value })} className={field} />
          إلى <input type="date" value={to} min={from} onChange={event => set({ to: event.target.value })} className={field} />
        </div>
      )}
      {children}
      <button type="button" onClick={reload} className="mr-auto flex items-center gap-1 whitespace-nowrap rounded-xl border border-gray-200 bg-white px-3 py-1.5 text-xs font-bold text-gray-600 hover:bg-gray-50" aria-label="تحديث">
        <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> تحديث
      </button>
    </div>
  );
}
