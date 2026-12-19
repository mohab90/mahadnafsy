// The Dokki rounds, classrooms and inventory. Spread into mysqlAdmin (lib/mysqlapi.ts); the names of the calls are unchanged.
import { apiFetch, A, post, del } from './transport';
import type { AR, SalesScheduleRound } from '../apiTypes';

export const daqqiApi = {
  /** «عملاء الدقي» a page at a time, filtered and counted by the server (api/routes/admin/dokkiclients.js). */
  dokkiClientsPage:        (query: string): Promise<{
    rows: AR[]; total: number; tabCounts: Record<string, number>;
    followCounts: { overdue: number; today: number; tomorrow: number };
    figures: { total: number; local: number; saudi: number; intl: number; today: number; week: number; month: number; remaining: number; unassigned: number; active?: number; finished?: number; paused?: number };
    /** How many of the matching clients nobody holds, and how many each person holds (the old-data distribution panel). */
    unassignedMatching?: number; assignedCounts?: Record<string, number>;
  }> => apiFetch(`/admin/dokki/clients?${query}`, {}, A),
  saveDokkiClassroom:      (body: AR)       => post('/admin/dokki/classrooms', body),
  bookDokkiClassroom:      (body: AR)       => post('/admin/dokki/classrooms/book', body),
  checkinDokkiStudent:     (code: string)   => post('/admin/dokki/checkins', { code }),
  saveDokkiInventoryItem:  (body: AR)       => post('/admin/dokki/inventory/items', body),
  postDokkiInventoryTransaction: (body: AR) => post('/admin/dokki/inventory/transactions', body),
  listAllDaqqiRounds:      (finished?: number) => apiFetch<AR[]>(finished === undefined ? '/admin/daqqi-rounds' : `/admin/daqqi-rounds?finished=${finished}`, {}, A),
  // The open rounds a booking can seat a client in, for whoever records the booking.
  listDaqqiRoundsForBooking: (branch: string) => apiFetch<AR[]>(`/admin/daqqi-rounds/for-booking?branch=${encodeURIComponent(branch)}`, {}, A),
  // «جدول الدقي» for the sales team: rounds not started or on lecture 1–2, no attendees.
  listDaqqiSalesSchedule: () => apiFetch<SalesScheduleRound[]>('/admin/daqqi-rounds/sales-schedule', {}, A),
  // ── Daqqi Rounds ──
  saveDaqqiRound:   (o: AR) => post('/admin/daqqi-rounds', o),
  deleteDaqqiRound: (id: string) => del(`/admin/daqqi-rounds/${id}`),
  /** «تسكين»: seats one client in a round — one row, not the whole round posted back. */
  addDaqqiAttendee: (roundId: string, subscriberId: string) =>
    post(`/admin/daqqi-rounds/${encodeURIComponent(roundId)}/attendees`, { subscriberId }),
  /** A client who sat lectures leaves with a reason; their seat is kept on record and their attendance stays on the round (18 Dec 2026). */
  removeDaqqiAttendee: (roundId: string, subscriberId: string, reason = '') =>
    del(`/admin/daqqi-rounds/${encodeURIComponent(roundId)}/attendees/${encodeURIComponent(subscriberId)}${reason ? `?reason=${encodeURIComponent(reason)}` : ''}`),
  /** «تكملة»: for each client of the round, whether they hold the next course (paid, waiting for review, before the system, or open), and why not. */
  daqqiContinueCheck: (roundId: string, courseId: string) =>
    apiFetch<{ courseId: string; clients: Record<string, { holds: boolean; why: string | null }> }>(`/admin/daqqi-rounds/${encodeURIComponent(roundId)}/continue-check?courseId=${encodeURIComponent(courseId)}`, {}, A),
  transferDaqqiAttendee: (data: { subscriberId: string; fromRoundId: string; toRoundId: string }) =>
    post('/admin/daqqi-rounds/transfer-attendee', data),
};
