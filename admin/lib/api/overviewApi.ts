// The overview board and management figures. Spread into mysqlAdmin (lib/mysqlapi.ts); the names of the calls are unchanged.
import { apiFetch, A } from './transport';
import type { AR } from '../apiTypes';

export const overviewApi = {
  // Server-side pipeline/KPI aggregates — the whole leads table summarised in one
  // query, so the CRM shows correct counts without loading every row.
  // Revenue from the books (payments.amount_egp, refunds netted) — the overview
  // used to add up the 500 newest orders in the browser.
  getOverviewRevenue:      (): Promise<{ totalEgp: number; monthEgp: number; todayEgp: number; payments: number; asOf: string }> =>
    apiFetch(`/admin/overview/revenue`, {}, A),
  // «نظرة عامة»'s top board: today against yesterday and last week, the alerts, who is in now (api/lib/overviewBoard.js).
  getOverviewBoard:        () => apiFetch<import('../../pages/dashboard/tabs/overview/boardFigures').OverviewBoardData>(`/admin/overview/board`, {}, A),
  // ── Content analytics ──
  getLessonAnalytics: (courseId: string) => apiFetch<AR[]>(`/admin/lesson-analytics/${encodeURIComponent(courseId)}`, {}, A),
};
