// Staff, their file, pay, bonuses, targets and performance. Spread into mysqlAdmin (lib/mysqlapi.ts); the names of the calls are unchanged.
import { apiFetch, A, post, del, put } from './transport';
export type UnpaidClient = { id: string; name: string; code: string | null; phone: string | null; branch: string; officerId: string | null; officerName: string | null; salesName: string | null; outstanding: number; unconverted?: Record<string, number>; lastPaid: string | null; sinceDays: number | null };
import type { CxPerformance, DaqqiPerformance, OnlinePerformance, SalesTeamPerformance } from '../../types';
import type { BonusPlan, BonusLevel, BonusAdjustmentKind, MonthlyBonuses, LateBooking, RoundProgress, CollectionSheetReport, SalesSheetReport, AR, SalesPulse, MyTarget } from '../apiTypes';

export const staffApi = {
  // Each rep's clients' collected payments in a month, in EGP — what «أداء المبيعات» used to sum out of the clients
  // it had loaded with their payments.
  getRepRevenue:           (month: string): Promise<{ month: string; byStaff: Record<string, number> }> =>
    apiFetch(`/admin/leads/rep-revenue?month=${encodeURIComponent(month)}`, {}, A),
  // The CRM workspace panels — reminders, weekly scorecard, redistribution
  // suggestions — in one request. Each of them used to filter the full leads
  // array in the browser, which is what forced all 26k rows down the wire.
  // Per-rep lead counts for a date range, so the staff scoreboard does not need
  // the table to count rows per person.
  // «إحصائياتي» for the signed-in rep (api/lib/salesPulse.js).
  getMyPulse: () => apiFetch<SalesPulse>('/admin/crm/my-pulse', {}, A),
  /** The signed-in employee's own target (api/lib/myTarget.js) — «إحصائياتي» and «أدائي» read the same. */
  getMyTarget: () => apiFetch<MyTarget>('/staff/my-target', {}, A),
  // The Dokki team's figures, computed on the server. «فريق دقي» used to derive
  // every number in the browser from the whole rounds array, so showing
  // somebody the team's performance meant handing them every attendee's name
  // and payment. This returns the figures and keeps the rows.
  getDaqqiPerformance: (branch?: string): Promise<DaqqiPerformance> =>
    apiFetch(`/admin/daqqi-performance${branch ? `?branch=${encodeURIComponent(branch)}` : ''}`, {}, A),
  // The service team's figures, and the online team's — same reason as Dokki:
  // the screens counted their own numbers out of arrays a performance-only
  // viewer is refused, so they read zeros.
  getCxPerformance: (): Promise<CxPerformance> => apiFetch('/admin/cx-performance', {}, A),
  getOnlinePerformance: (): Promise<OnlinePerformance> => apiFetch('/admin/online-performance', {}, A),
  /** The online clients who owe and paid nothing for `days` days (api/lib/unpaidClients.js), for the collection manager to hand on. */
  getUnpaidOnlineClients: (days = 40, scope: 'all' | 'online' | 'daqqi' = 'all'): Promise<{ days: number; rows: UnpaidClient[] }> => apiFetch(`/admin/collection/unpaid-clients?days=${days}&scope=${scope}`, {}, A),
  getSalesTeamPerformance: (): Promise<SalesTeamPerformance> => apiFetch('/admin/reports/sales-performance', {}, A),
  listAllStaff:            ()             => apiFetch<AR[]>('/admin/staff', {}, A),
  listActivityLogs:        (limit = 200)  => apiFetch<AR[]>(`/admin/activity-logs?limit=${limit}`, {}, A),
  // ── Staff ──
  saveStaff:        (o: AR) => post('/admin/staff', o),
  updateHrEmployee: (id: string, o: AR) => put(`/admin/hr/employees/${encodeURIComponent(id)}`, o),
  deleteStaff:      (id: string) => del(`/admin/staff/${id}`),
  createStaffAccount: (o: AR) => post('/admin/staff-account', o),
  // Server-computed staff profile: whole-employment monthly series, today's
  // counters, leaderboard rank, lifetime records, task rollup — one call.
  getStaffProfile:  (id: string) => apiFetch<AR>(`/admin/hr/staff/${encodeURIComponent(id)}/profile`, {}, A),
  listStaffMessages: (id: string) => apiFetch<AR[]>(`/admin/hr/staff/${encodeURIComponent(id)}/messages`, {}, A),
  sendStaffMessage: (id: string, body: string) => post(`/admin/hr/staff/${encodeURIComponent(id)}/messages`, { body }),
  // Period-scoped scorecard (today/yesterday/week/days15/month/months3).
  getStaffReport: (id: string, period: string) =>
    apiFetch<AR>(`/admin/hr/staff/${encodeURIComponent(id)}/report?period=${encodeURIComponent(period)}`, {}, A),
  // Group messaging: all staff / a role / a branch / specific people.
  getBroadcastAudiences: () => apiFetch<AR>('/admin/hr/staff/broadcast-audiences', {}, A),
  sendStaffBroadcast: (payload: AR) => post('/admin/hr/staff/broadcast', payload),
  // Employee file — what HR holds, and what the person is paid.
  listStaffDocuments: (staffId: string) =>
    apiFetch<Array<{ docType: string; label: string; received: boolean; note: string | null;
      updatedAt: string | null; updatedByName: string | null; recorded: boolean }>>(
      `/admin/hr/staff/${encodeURIComponent(staffId)}/documents`, {}, A),
  setStaffDocument: (staffId: string, docType: string, o: { received: boolean; note?: string }) =>
    apiFetch<{ ok: boolean }>(`/admin/hr/staff/${encodeURIComponent(staffId)}/documents/${docType}`,
      { method: 'PUT', body: JSON.stringify(o) }, A),
  getStaffPay: (staffId: string) =>
    apiFetch<{ baseSalary: number | null; commissionType: string; commissionRate: number | null; monthlyTarget: number | null;
      bonusScheme?: string; bookingFirstTarget?: number | null; collectionLevels?: BonusLevel[] }>(
      `/admin/hr/staff/${encodeURIComponent(staffId)}/pay`, {}, A),
  setStaffPay: (staffId: string, o: { baseSalary?: number | null; commissionType: string; commissionRate?: number | null; monthlyTarget?: number | null;
    bonusScheme?: string; bookingFirstTarget?: number | null; collectionLevels?: BonusLevel[] }) =>
    apiFetch<{ ok: boolean }>(`/admin/hr/staff/${encodeURIComponent(staffId)}/pay`,
      { method: 'PUT', body: JSON.stringify(o) }, A),
  // «نظام المكافآت» (api/routes/hr/bonuses.js): the plan, each course's booking weight, and a month's bonuses (worked out; saved as bonuses awaiting approval).
  getBonusPlan: () => apiFetch<{ plan: BonusPlan; items: { kind: 'course' | 'track'; id: string; title: string; priceEgp: number; weight: number }[] }>('/admin/hr/bonus-plan', {}, A),
  saveBonusPlan: (plan: BonusPlan) => apiFetch<{ ok: boolean; plan: BonusPlan }>('/admin/hr/bonus-plan', { method: 'PUT', body: JSON.stringify({ plan }) }, A),
  getMonthlyBonuses: (month: string) => apiFetch<MonthlyBonuses>(`/admin/hr/monthly-bonuses?month=${encodeURIComponent(month)}`, {}, A),
  saveMonthlyBonuses: (month: string) => apiFetch<{ ok: boolean; written: { staffId: string; name: string; amount: number }[]; kept: { staffId: string; name: string; status: string; amount: number; now: number }[]; cleared: string[]; total: number }>(
    '/admin/hr/monthly-bonuses', { method: 'POST', body: JSON.stringify({ month }) }, A),
  // The owner's changes to a month (api/routes/hr/bonuses.js, the financial permission's) and the sales-sheet comparison.
  addBonusAdjustment: (body: { month: string; kind: BonusAdjustmentKind; reason: string; staffId?: string; paymentId?: string; toStaffId?: string; weight?: number; amount?: number; splitDay?: number; round?: number }) =>
    apiFetch<{ ok: boolean }>('/admin/hr/bonus-adjustments', { method: 'POST', body: JSON.stringify(body) }, A),
  /** The first payments of the month before and after (those that can be counted in this month instead), for «حجز اتأخر رفعه». */
  getLateBookings: (month: string) => apiFetch<{ bookings: LateBooking[]; reps: { id: string; name: string }[] }>(`/admin/hr/late-bookings?month=${encodeURIComponent(month)}`, {}, A),
  /** A rep's current round (api/lib/roundProgress.js): the employee reads their own, HR anyone's. */
  getRoundProgress: (staffId: string) => apiFetch<RoundProgress>(`/admin/hr/staff/${encodeURIComponent(staffId)}/round-progress`, {}, A),
  revokeBonusAdjustment: (id: string, reason?: string) => apiFetch<{ ok: boolean }>(`/admin/hr/bonus-adjustments/${encodeURIComponent(id)}/revoke`, { method: 'POST', body: JSON.stringify({ reason }) }, A),
  reconcileCollectionSheet: (body: { fileBase64: string; filename: string; month: string }) =>
    apiFetch<{ ok: boolean; report: CollectionSheetReport; markdown: string; csv: string }>('/admin/hr/collection-sheet-reconciliation', { method: 'POST', body: JSON.stringify(body) }, A),
  reconcileSalesSheet: (body: { fileBase64: string; filename: string; month: string }) =>
    apiFetch<{ ok: boolean; report: SalesSheetReport; markdown: string; csv: string }>('/admin/hr/sales-sheet-reconciliation', { method: 'POST', body: JSON.stringify(body) }, A),
  // ── Sales targets (per-staff, per-month — single source of truth) ──
  listSalesTargets: (period?: string) => apiFetch<AR[]>(`/admin/sales-targets${period ? `?period=${encodeURIComponent(period)}` : ''}`, {}, A),
  saveSalesTarget:  (o: AR) => post('/admin/sales-targets', o),
};
