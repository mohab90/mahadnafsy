// Join-us applications and the interviews pipeline. Spread into mysqlAdmin (lib/mysqlapi.ts); the names of the calls are unchanged.
import { apiFetch, A, post, patch, del, put, queryOf, allPages } from './transport';
import type { AR } from '../apiTypes';

export const recruitmentApi = {
  /**
   * Every application, page by page. The list used to stop at the newest 500, so a tab of 1,285
   * applications showed 427 staff ones among them; the screens count what they are given.
   */
  listAllJoinUs:           () => allPages('/admin/join-us', 1000),
  joinUsFingerprint:       () => apiFetch<{ fingerprint: string }>('/admin/join-us/fingerprint', {}, A),
  /**
   * The page HR works the applications from: one list (form), the filters run in the database, and the
   * answer is the rows asked for with the total they are part of. `inbox` leaves out the applications
   * already moved to the interviews.
   */
  listJoinUsInbox:         (query: Record<string, string | number>) =>
    apiFetch<{ rows: AR[]; total: number }>(`/admin/join-us?${queryOf({ paged: '1', inbox: '1', ...query })}`, {}, A),
  /** The status tallies of one list, over the same scope as listJoinUsInbox. */
  joinUsInboxCounts:       (form: 'staff' | 'teaching') =>
    apiFetch<{ total: number; byForm: { staff: number; teaching: number }; byStatus: Record<string, number>; byFormStatus: Record<'staff' | 'teaching', Record<string, number>> }>(`/admin/join-us/counts?inbox=1&form=${form}`, {}, A),
  /** The postings, branches and programmes that exist in one list, with their tallies. */
  joinUsInboxFacets:       (form: 'staff' | 'teaching') =>
    apiFetch<{ jobs: Array<{ id: string; title: string | null; count: number }>; branches: Array<{ key: string; count: number }>; programs: Array<{ title: string; count: number }> }>(`/admin/join-us/facets?inbox=1&form=${form}`, {}, A),
  // ── التوظيف / الانترفيوهات (job_applicants pipeline) ──
  /** One page of the candidates at interview or offer, for the tab (upcoming/past) and filters given. */
  listHrInterviews: (query: Record<string, string | number>) =>
    apiFetch<{ rows: AR[]; total: number }>(`/admin/hr/interviews?${queryOf(query)}`, {}, A),
  /** The tallies and pickers around that list — read once, not with every page. */
  hrInterviewsSummary: (tab: 'upcoming' | 'past' | 'no_show', form: '' | 'staff' | 'teaching' = '') =>
    apiFetch<{ tabs: { upcoming: number; past: number; no_show: number }; rejected: number; stages: { interview: number; offer: number }; jobs: Array<{ id: string; title: string | null; count: number }>; branches: Array<{ key: string; count: number }>; grades: Record<string, number> }>(`/admin/hr/interviews/summary?${queryOf({ tab, form })}`, {}, A),
  updateHrApplicant: (id: string, o: AR) => put(`/admin/hr/applicants/${encodeURIComponent(id)}`, o),
  hireHrApplicant:  (id: string, o: AR = {}) => post(`/admin/hr/applicants/${encodeURIComponent(id)}/hire`, o),
  deleteHrApplicant: (id: string) => del(`/admin/hr/applicants/${encodeURIComponent(id)}`),
  /** «لسه متقدّم — من غير طلب»: candidates still at «applied» whose website application was deleted (api/lib/recruitmentLink.js). */
  listUnheldApplicants: () =>
    apiFetch<Array<{ id: string; job_id: string | null; job_title: string | null; name: string; phone: string | null; email: string | null; specialty: string | null; applicant_type: string | null; branch: string | null; source: string | null; created_at: string }>>('/admin/hr/applicants/unheld', {}, A),
  moveJoinUsToInterview: (id: string, interviewAt?: string) =>
    post(`/admin/hr/join-us/${encodeURIComponent(id)}/to-interview`, interviewAt ? { interviewAt } : {}),
  // Recruitment workflow: the call, the decision it leads to, and the grades.
  // apiFetch directly rather than the `post` helper — these return more than
  // { ok }, and the helper's fixed return type would erase it.
  contactJoinUs: (id: string, body?: string) =>
    apiFetch<{ ok: boolean; contactedBy: string }>(
      `/admin/join-us/${encodeURIComponent(id)}/contact`,
      { method: 'POST', body: JSON.stringify({ body }) }, A),
  evaluateJoinUs: (id: string, o: { decision: 'ACCEPTED' | 'REJECTED'; interviewAt?: string; body?: string }) =>
    apiFetch<{ ok: boolean; status: string; interviewAt: string | null }>(
      `/admin/join-us/${encodeURIComponent(id)}/evaluate`,
      { method: 'POST', body: JSON.stringify(o) }, A),
  // «تقييم أول مكالمة» — 1–5, quick tags and notes (12 Oct 2026).
  firstCallJoinUs: (id: string, o: { rating: number; tags: string[]; notes?: string }) =>
    apiFetch<{ ok: boolean; rating: number; tags: string[]; by: string }>(
      `/admin/join-us/${encodeURIComponent(id)}/first-call`,
      { method: 'POST', body: JSON.stringify(o) }, A),
  // A call from the interviews screen: the result, stamped by the server, with a note.
  contactHrApplicant: (id: string, o: { result: 'no_answer' | 'passed' | 'failed'; body?: string }) =>
    apiFetch<{ ok: boolean; result: string; by: string }>(
      `/admin/hr/applicants/${encodeURIComponent(id)}/contact`,
      { method: 'POST', body: JSON.stringify(o) }, A),
  gradeApplicant: (id: string, o: { grade: string; round?: 1 | 2; body?: string }) =>
    apiFetch<{ ok: boolean; grade: string; round: number; by: string }>(
      `/admin/hr/applicants/${encodeURIComponent(id)}/grade`,
      { method: 'POST', body: JSON.stringify(o) }, A),
  listRecruitmentNotes: (refType: 'join_us' | 'applicant', refId: string) =>
    apiFetch<Array<{ id: string; kind: string; body: string; author_name: string | null; created_at: string }>>(
      `/admin/hr/notes/${refType}/${encodeURIComponent(refId)}`, {}, A),
  listHrJobs:       ()             => apiFetch<AR[]>('/admin/hr/jobs', {}, A),
  createHrApplicant: (jobId: string, o: AR) => post(`/admin/hr/jobs/${encodeURIComponent(jobId)}/applicants`, o),
  // ── Join-Us applications ──
  updateJoinUs: (id: string, status: string, notes?: string) => patch(`/admin/join-us/${id}`, { status, notes }),
  deleteJoinUs: (id: string) => del(`/admin/join-us/${id}`),
};
