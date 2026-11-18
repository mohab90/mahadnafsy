// Leads, the CRM pipeline and its settings. Spread into mysqlAdmin (lib/mysqlapi.ts); the names of the calls are unchanged.
import { apiFetch, A, post, del, fetchAllPages } from './transport';
import type { CrmInsights } from '../../types';
import type { LeadSegment, AR } from '../apiTypes';

export const leadsApi = {
  listLeadsPage:           (limit = 500, offset = 0, opts?: { q?: string; status?: string }) =>
    apiFetch<AR[]>(`/admin/leads?limit=${limit}&offset=${offset}${opts?.q ? `&q=${encodeURIComponent(opts.q)}` : ''}${opts?.status ? `&status=${encodeURIComponent(opts.status)}` : ''}`, {}, A),
  listAllLeads:            (pageSize = 5000, maxRows = 50000): Promise<AR[]> =>
    fetchAllPages(offset => `/admin/leads?limit=${pageSize}&offset=${offset}`, pageSize, maxRows),
  // A few leads by id, in the list's own shape — what a payment or a single
  // edit changed — instead of downloading the whole table again.
  listLeadsByIds:          (ids: string[]): Promise<AR[]> =>
    apiFetch(`/admin/leads?limit=100&ids=${ids.slice(0, 100).map(encodeURIComponent).join(',')}`, {}, A),
  getLeadSegment:          (filters: { status: string; source: string; minScore: number; daysNew: number; q: string; pageSize: number }): Promise<LeadSegment> =>
    apiFetch(`/admin/leads/segments?${new URLSearchParams({ status: filters.status, source: filters.source, minScore: String(filters.minScore), daysNew: String(filters.daysNew), q: filters.q, pageSize: String(filters.pageSize) })}`, {}, A),
  getLeadStats:            (): Promise<{ total: number; byStatus: Record<string, number>; assigned: number; unassigned: number; totalDealValue: number; byOwner: Record<string, { total: number; converted: number; avgScore: number; comms: Record<string, number> }>; bySource: Record<string, number>; byMonth: Record<string, { total: number; converted: number }>; avgScore: number; totalCommunications: number; createdToday: number; collectionHolders?: Array<{ id: string; name: string; count: number }>; scoreBands?: { high: number; mid: number; low: number } }> =>
    apiFetch(`/admin/leads/stats`, {}, A),
  // The header bell's count: open leads followed up today or overdue, in the
  // caller's own scope — instead of the 500 newest leads to count them from.
  getDueFollowups:         (): Promise<{ due: number; overdue: number; today: number }> =>
    apiFetch(`/admin/leads/followups-due`, {}, A),
  // parts: 'reminders' (the follow-ups, the two queues, the completion rate) or 'ops' (the weekly scorecard, the redistribution suggestions, the open load per rep); each screen asks for its own half.
  getCrmInsights:          (idleDays = 14, parts?: 'reminders' | 'ops'): Promise<CrmInsights> =>
    apiFetch(`/admin/leads/crm-insights?idleDays=${idleDays}${parts ? `&parts=${parts}` : ''}`, {}, A),
  smartRouteLeads:         (mode: 'all' | 'unassigned' = 'unassigned', limit = 100) => apiFetch<{ ok: boolean; assigned: number; reps: number }>('/admin/crm/leads/smart-route', { method: 'POST', body: JSON.stringify({ mode, limit }) }, A),
  // ── Leads ──
  saveLead:   (o: AR) => post('/admin/leads', o),
  convertLead: (id: string, body: { courseId?: string; accessMode?: 'preview' | 'full' | 'limited' }) =>
    apiFetch<{ ok: boolean; subscriber_id: string; client_code?: string; already_existed?: boolean }>(
      `/admin/leads/${encodeURIComponent(id)}/convert`,
      { method: 'POST', body: JSON.stringify(body) }, A
    ),
  deleteLead: (id: string) => del(`/admin/leads/${id}`),
  /** Hide a lead (it goes back to «محلي جديد» for the desk) or show it again. */
  setLeadHidden: (id: string, hidden: boolean) =>
    apiFetch<{ ok: boolean; id: string; hidden: boolean }>(
      `/admin/leads/${encodeURIComponent(id)}/visibility`, { method: 'POST', body: JSON.stringify({ hidden }) }, A),
  getLeadTimeline: (id: string) => apiFetch<AR[]>(`/admin/leads/${id}/timeline`, {}, A),
  listLeadDuplicates: () => apiFetch<{ groups: AR[]; count: number }>('/admin/leads/duplicates', {}, A),
  listLeadMergeHistory: (limit = 50) => apiFetch<AR[]>(`/admin/leads/merge-history?limit=${limit}`, {}, A),
  mergeLeads: (targetId: string, sourceIds: string[]) => post('/admin/leads/merge', { targetId, sourceIds }),
  unmergeLead: (sourceId: string) => post('/admin/leads/unmerge', { sourceId }),
  /** Move the unassigned live pool (optionally only leads created before a date) into "محلي قديم". */
  moveLeadsToArchive: (options: { createdBefore?: string; dryRun?: boolean } = {}) =>
    apiFetch<{ ok: boolean; matched?: number; moved?: number }>(
      '/admin/leads/move-to-archive', { method: 'POST', body: JSON.stringify(options) }, A
    ),
  // ── Leads: bulk CSV import ──
  importLeads: (leads: AR[]) =>
    apiFetch<{ ok: boolean; imported: number; skipped: number; flagged?: number; errors: string[] }>(
      '/admin/leads/import', { method: 'POST', body: JSON.stringify({ leads }) }, A
    ),
  // ── Leads: round-robin distribute to sales reps ──
  // dailyCap 0 (or omitted) means no ceiling, which is how this behaved before
  // the cap existed.
  // One request hands out a bounded part of the pool: `remaining` is how many are still waiting and `skip` goes back in the next call.
  distributeLeads: (mode: 'unassigned' | 'all' = 'unassigned', dailyCap = 0, skip = 0) =>
    apiFetch<{ ok: boolean; assigned: number; reps?: number; skippedAtCap?: number; dailyCap?: number; remaining?: number; skip?: number }>(
      '/admin/leads/distribute', { method: 'POST', body: JSON.stringify({ mode, dailyCap, skip }) }, A
    ),
  migrateLeadBranches: () =>
    apiFetch<{ ok: boolean; updated: number; unresolved: number; total: number }>(
      '/admin/leads/migrate-branches', { method: 'POST', body: '{}' }, A
    ),
  // ── CRM Settings (sources, auto-assign, google sheets) ──
  getCrmSettings: () => apiFetch<Record<string, unknown>>('/admin/crm-settings', {}, A),
  saveCrmSettings: (data: Record<string, unknown>) =>
    apiFetch<{ ok: boolean }>('/admin/crm-settings', { method: 'PUT', body: JSON.stringify(data) }, A),
  getCrmPipeline: () => apiFetch<{ stages: Array<{
    status: string; label: string; position: number; showInPipeline: boolean;
    isTerminal: boolean; allowedNext: string[];
  }> }>('/admin/crm/pipeline', {}, A),
  getCrmAssignmentMembers: () => apiFetch<{ members: Array<Record<string, unknown>> }>(
    '/admin/crm/assignment-members', {}, A
  ),
  saveCrmAssignmentMembers: (members: Array<Record<string, unknown>>) =>
    apiFetch<{ ok: boolean; members: Array<Record<string, unknown>> }>(
      '/admin/crm/assignment-members', { method: 'PUT', body: JSON.stringify({ members }) }, A
    ),
  deleteLeadInteraction: (leadId: string, interactionId: string) =>
    apiFetch<{ ok: boolean; id: string; deleted: boolean }>(
      `/admin/crm/leads/${encodeURIComponent(leadId)}/interactions/${encodeURIComponent(interactionId)}`,
      { method: 'DELETE' },
      A,
    ),
  addLeadInteraction: (leadId: string, interaction: {
    type: string;
    notes: string;
    outcome?: string;
    date?: string;
    nextFollowUp?: string;
    newStatus?: string;
    /** «تم»: the follow-up is done whatever its date. */
    closeFollowUp?: boolean;
  }) =>
    apiFetch<{ ok: boolean; id: string; leadId: string; status: string }>(
      `/admin/crm/leads/${encodeURIComponent(leadId)}/interactions`,
      { method: 'POST', body: JSON.stringify(interaction) },
      A,
    ),
  /** Move a lead's follow-up to a day, or clear it (null). */
  setLeadFollowUp: (leadId: string, date: string | null) =>
    apiFetch<{ ok: boolean; id: string; nextFollowUpDate: string | null }>(
      `/admin/crm/leads/${encodeURIComponent(leadId)}/follow-up`,
      { method: 'PUT', body: JSON.stringify({ date }) },
      A,
    ),
  getLeadInteractions: (leadId: string, limit = 300) =>
    apiFetch<{
      ok: boolean;
      communications: Array<{
        id: string;
        type: string;
        date: string;
        notes: string;
        outcome?: string;
        nextFollowUp?: string;
        staffId?: string;
      }>;
      timeline: Array<Record<string, unknown>>;
    }>(
      `/admin/crm/leads/${encodeURIComponent(leadId)}/interactions?limit=${Math.min(Math.max(limit, 1), 300)}`,
      {},
      A,
    ),
  testGoogleSheet: (sheetId: string, gid: string) =>
    apiFetch<{ ok: boolean; accessible: boolean; rows?: number; headers?: string[]; reason?: string; hint?: string }>(
      '/admin/leads/gsheet-test', { method: 'POST', body: JSON.stringify({ sheetId, gid }) }, A
    ),
  syncAllSheets: () =>
    apiFetch<{ ok: boolean; imported: number; skipped: number }>(
      '/admin/leads/gsheet-sync-all', { method: 'POST', body: '{}' }, A
    ),
};
