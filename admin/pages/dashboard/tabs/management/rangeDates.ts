import { cairoDay, cairoDaysAgo } from '../../../../../shared/cairoDate';
import type { RangeKey } from '../ManagementHubTab';

export type ReportRange = { range: RangeKey; from: string; to: string };

/** The Cairo days behind a period button — the same as api/lib/managementHub.js resolveRange, so a department's page and the management page read one period. */
export function rangeDates({ range, from, to }: ReportRange, today = cairoDay(new Date())): { from: string; to: string } {
  if (range === 'yesterday') { const day = cairoDaysAgo(1, today); return { from: day, to: day }; }
  if (range === 'week') return { from: cairoDaysAgo(6, today), to: today };
  if (range === '15') return { from: cairoDaysAgo(14, today), to: today };
  if (range === 'month') return { from: `${today.slice(0, 7)}-01`, to: today };
  if (range === 'custom') return { from: from || today, to: to || today };
  return { from: today, to: today };
}
