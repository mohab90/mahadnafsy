// Clients (subscribers), registrations, consultations, loyalty. Spread into mysqlAdmin (lib/mysqlapi.ts); the names of the calls are unchanged.
import { apiFetch, A, post, patch, del, fetchAllPages } from './transport';
import type { SubscriberStats } from '../../types';
import type { RegistrationItem, AR } from '../apiTypes';

export const clientsApi = {
  // ── Users management ──
  // These replaced a listAllUsers/deactivateUser pair pointed at /admin/users,
  // a path no route has ever served — so every "تعطيل الحساب" click 404'd. The
  // security-accounts listing already exact-matches a complete email against an
  // index, which is also why this no longer pulls every user into the browser
  // just to find one by address.
  findAccountByEmail: (email: string) =>
    apiFetch<{ rows: Array<{ id: string; email: string; name: string; is_active: number }> }>(
      `/admin/security/accounts?q=${encodeURIComponent(email)}&limit=1`, {}, A),
  setAccountActive: (id: string, active: boolean) =>
    apiFetch<{ ok: boolean; is_active: boolean; message: string }>(
      `/admin/security/accounts/${encodeURIComponent(id)}/toggle-active`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ active }) }, A),
  checkAccount: (email: string) => apiFetch<AR>(`/admin/check-account?email=${encodeURIComponent(email)}`, {}, A),
  createAccount: (params: { email: string; name?: string; password?: string; phone?: string; courses?: {courseId:string;accessType:string;videoCount?:string}[]; referredBy?: string; firstPayment?: { amount: number; currency: string; paymentMethod?: string; date?: string; transactionId?: string; note?: string; courseId?: string; courseExpected?: number } }) => apiFetch<AR>('/admin/create-account', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params) }, A),
  getOnlineUsers:          ()             => apiFetch<AR[]>('/admin/online-users', {}, A),
  listSubscribersPage:     (limit = 500, offset = 0, opts?: { q?: string; status?: string; branch?: string }) =>
    apiFetch<AR[]>(`/admin/subscribers?limit=${limit}&offset=${offset}${opts?.q ? `&q=${encodeURIComponent(opts.q)}` : ''}${opts?.status ? `&status=${encodeURIComponent(opts.status)}` : ''}${opts?.branch ? `&branch=${encodeURIComponent(opts.branch)}` : ''}`, {}, A),
  /** «عملائي» a page at a time, filtered and counted by the server (api/lib/staffClientsView.js). */
  staffClientsPage:        (query: string): Promise<{
    rows: AR[]; total: number; tabCounts: Record<string, number>;
    followCounts: { overdue: number; today: number; tomorrow: number };
    figures: { total: number; local: number; saudi: number; intl: number; today: number; week: number; month: number; remaining: number; unassigned: number };
  }> => apiFetch(`/staff/subscribers?paged=1&${query}`, {}, A),
  // pageSize=5000 matches the server's parseLimit(...,500,5000) hard cap on both
  // endpoints — the largest page the server will ever actually return.
  // The pages are fetched with overlap rather than one at a time; see
  // fetchAllPages for why, and for the concurrency choice.
  // maxRows caps how much the browser will hold. The default (50k) is far above
  // real prod scale today, so every caller loads everything exactly as before;
  // it only engages at 100k+ to stop the client from trying to buffer the whole
  // table into memory and freezing — past the cap the list/search run
  // server-side and top-line counts come from the /stats aggregate endpoint.
  listAllSubscribers:      (pageSize = 5000, maxRows = 50000): Promise<AR[]> =>
    fetchAllPages(offset => `/admin/subscribers?limit=${pageSize}&offset=${offset}`, pageSize, maxRows),
  // The subscriber count, so an audience picker does not have to hold the table.
  // overview: also today's new clients and each course's clients, for الرئيسية.
  // «اسأل الذكاء»: the clients by branch with each branch's joiners, payments and EGP today, this month and all time, and how many clients are in each status.
  getSubscriberFigures:    async (): Promise<{ stats: SubscriberStats; byStatus: Record<string, number> }> => {
    const [stats, count] = await Promise.all([
      apiFetch<SubscriberStats>('/admin/subscribers/stats?overview=1&branchFigures=1', {}, A),
      apiFetch<{ byStatus?: Record<string, number> }>('/admin/subscribers/count', {}, A).catch(() => ({ byStatus: {} })),
    ]);
    return { stats, byStatus: count.byStatus || {} };
  },
  getSubscriberStats:      (overview = false): Promise<SubscriberStats> =>
    apiFetch(`/admin/subscribers/stats${overview ? '?overview=1' : ''}`, {}, A),
  assignSubscriberCollection: (subId: string, collectionId: string | null, collectionName: string | null) =>
    apiFetch<AR>(`/admin/subscribers/${subId}/assign-collection`, { method: 'PUT', body: JSON.stringify({ collectionId, collectionName }) }, A),
  bulkAssignCollection: () =>
    apiFetch<{ ok: boolean; assigned: number; staffCount: number; staff: string[] }>('/admin/bulk-assign-collection', { method: 'POST', body: '{}' }, A),
  getClientByCode:         (code: string) => apiFetch<{ type: 'subscriber' | 'lead'; data: AR }>(`/staff/client/${encodeURIComponent(code)}`, {}, A),
  getCustomerTimeline:     (subscriberId: string) => apiFetch<AR[]>(`/staff/subscribers/${encodeURIComponent(subscriberId)}/timeline`, {}, A),
  enrollmentWelcome:       (payload: { email: string; name: string; courseTitle: string; branch: string; courseIds: string[]; phone?: string }) =>
    apiFetch<{ ok: boolean; newAccount: boolean }>('/staff/enrollment-welcome', { method: 'POST', body: JSON.stringify(payload) }, A),
  // ── التسجيلات (self-registered, not yet a lead or an online client) ──────
  listRegistrations:       ()             => apiFetch<RegistrationItem[]>('/admin/registrations', {}, A),
  convertRegistrationToOnline: (userId: string, branch?: string) =>
    apiFetch<{ ok: boolean; subscriberId: string }>(`/admin/registrations/${encodeURIComponent(userId)}/convert-online`, { method: 'POST', body: JSON.stringify({ branch }) }, A),
  convertRegistrationToLead: (userId: string, branch?: string) =>
    apiFetch<{ ok: boolean; leadId: string }>(`/admin/registrations/${encodeURIComponent(userId)}/convert-lead`, { method: 'POST', body: JSON.stringify({ branch }) }, A),
  deleteRegistration: (userId: string) =>
    apiFetch<AR>(`/admin/registrations/${encodeURIComponent(userId)}`, { method: 'DELETE' }, A),
  listAllConsultations:    (limit = 500)  => apiFetch<AR[]>(`/admin/consultations?limit=${limit}`, {}, A),
  getSubscriberLoyalty:    (id: string)     => apiFetch<AR>(`/admin/subscribers/${encodeURIComponent(id)}/loyalty`, {}, A),
  awardSubscriberLoyalty:  (id: string, points: number, reason: string) => apiFetch<{ ok: boolean; balance: number }>(`/admin/subscribers/${encodeURIComponent(id)}/loyalty/award`, { method: 'POST', body: JSON.stringify({ points, reason }) }, A),
  redeemSubscriberLoyalty: (id: string, points: number, reason: string) => apiFetch<{ ok: boolean; balance: number }>(`/admin/subscribers/${encodeURIComponent(id)}/loyalty/redeem`, { method: 'POST', body: JSON.stringify({ points, reason }) }, A),
  // ── Subscribers ──
  saveSubscriber:   (o: AR) => post('/admin/subscribers', o),
  deleteSubscriber: (id: string) => del(`/admin/subscribers/${id}`),
  convertSubscriberToLead: (id: string) =>
    apiFetch<{ ok: boolean; leadId: string; subscriberId: string }>(
      `/admin/subscribers/${encodeURIComponent(id)}/convert-to-lead`,
      { method: 'POST', body: '{}' },
      A
    ),
  updateConsultationStatus:  (id: string, status: string, notes?: string, link?: string) =>
    patch(`/admin/consultations/${id}`, { status, notes, meeting_link: link }),
  // Any of the three, alone: the desk changes a booking's status, its notes or its session link independently.
  updateConsultation: (id: string, fields: { status?: string; notes?: string; meeting_link?: string | null }) =>
    patch(`/admin/consultations/${id}`, fields),
  deleteConsultation: (id: string) => del(`/admin/consultations/${id}`),
  // ── Credentials (admin reset) ──
  updateSubscriberCredentials: (subscriberId: string, currentEmail: string, opts: { newEmail?: string; newPassword?: string }) =>
    apiFetch<{ ok: boolean }>(`/admin/subscribers/${subscriberId}/credentials`, { method: 'PUT', body: JSON.stringify({ currentEmail, ...opts }) }, A),
  // ── Atomic client-code counter ──
  issueClientCode: () => apiFetch<{ ok: boolean; code: string }>('/admin/client-code', { method: 'POST', body: '{}' }, A),
  /** Assign codes from the MySQL counter to ALL leads/subscribers that are missing a valid code.
   *  Server handles atomicity — never generates codes locally. */
  bulkAssignClientCodes: () =>
    apiFetch<{ ok: boolean; assigned: number; nextCounter?: number; message?: string }>(
      '/admin/bulk-assign-client-codes', { method: 'POST', body: '{}' }, A
    ),
  /** «ابعت رابط تفعيل تاني» (9 Dec 2026): renews the client's activation link and queues it on WhatsApp (api/lib/clientSiteAccount.js). */
  resendActivationLink: (subscriberId: string) =>
    apiFetch<{ queued: boolean }>(`/staff/clients/${encodeURIComponent(subscriberId)}/activation-link`, { method: 'POST', body: '{}' }, A),
  /** «دمج» in «قاعدة العملاء» (10 Dec 2026): the two files side by side, the merge, and «تراجع» (api/routes/misc/clientMerge.js). */
  previewClientMerge: (keepId: string, mergeId: string) =>
    apiFetch<ClientMergePreview>(`/admin/clients/merge/preview?keepId=${encodeURIComponent(keepId)}&mergeId=${encodeURIComponent(mergeId)}`, {}, A),
  mergeClients: (body: { keepId: string; mergeId: string; reason?: string; confirmBranches?: boolean; keepLogin?: string }) =>
    apiFetch<{ ok: boolean; id: string; moved: number; keep: ClientMergeFile }>('/admin/clients/merge', { method: 'POST', body: JSON.stringify(body) }, A),
  undoClientMerge: (id: string) =>
    apiFetch<{ ok: boolean; keepId: string; mergedId: string }>(`/admin/clients/merge/${encodeURIComponent(id)}/undo`, { method: 'POST', body: '{}' }, A),
};

/** One file as the merge preview shows it. */
export interface ClientMergeFile {
  id: string; code: string | null; name: string; phones: string[]; email: string | null; branch: string | null; branchName: string;
  seller: string | null; paid: number; payments: number; courses: string[]; login: ClientMergeLogin | null; archived: boolean;
}
/** A file's site login: its sign-ins (login_history + user_sessions) and the last one. */
export interface ClientMergeLogin { id: string; email: string | null; phone: string | null; signIns: number; lastSignIn: string | null }
export interface ClientMergePreview {
  keep: ClientMergeFile; merge: ClientMergeFile;
  refusals: Array<{ code: string; message: string; confirmable?: boolean }>;
  canMerge: boolean; needsConfirm: boolean;
  /** Both files have a site login: one stays (the one used more is suggested), the other is closed. */
  logins: { options: Array<ClientMergeLogin & { fileId: string }>; suggested: string } | null;
  /** Old money on one course in both files: the kept file keeps the larger figure (the owner, 10 Dec 2026: «المبلغ الأكبر»). */
  priorShared: Array<{ item: string; title: string; keep: number; merge: number; kept: number }>;
  after: { paid: number; payments: number; courses: string[] };
}
