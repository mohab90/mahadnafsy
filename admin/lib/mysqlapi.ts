// ══════════════════════════════════════════════════════════════
// lib/mysqlapi.ts — MySQL REST API client (complete)
// ══════════════════════════════════════════════════════════════

import { AuthUser } from '../types';
import { A, apiFetch } from './api/transport';
import { API_BASE } from './api/base';
import type { AR } from './apiTypes';
export * from './apiTypes';
import { adminHttpApi } from './api/adminHttpApi';
import { certificatesApi } from './api/certificatesApi';
import { recruitmentApi } from './api/recruitmentApi';
import { staffApi } from './api/staffApi';
import { daqqiApi } from './api/daqqiApi';
import { messagingApi } from './api/messagingApi';
import { paymentsApi } from './api/paymentsApi';
import { financeApi } from './api/financeApi';
import { accountsApi } from './api/accountsApi';
import { overviewApi } from './api/overviewApi';
import { clientsApi } from './api/clientsApi';
import { leadsApi } from './api/leadsApi';
import { siteApi } from './api/siteApi';
import { catalogApi } from './api/catalogApi';

// ── Public catalog ────────────────────────────────────────────────────────────
export const mysqlCatalog = {
  listCourses: (limit = 500, offset = 0) => apiFetch<AR[]>(`/courses?limit=${limit}&offset=${offset}`),
  // The branches table is what the server validates a branch against. The admin
  // app had no way to read it and fell back to content strings and hardcoded
  // enums, which is how the same dropdown ended up different on every screen.
  listBranches: () => apiFetch<AR[]>('/branches'),
  listBundles: (limit = 200) => apiFetch<AR[]>(`/bundles?limit=${limit}`),
  listLectures: (limit = 5000, offset = 0) => apiFetch<AR[]>(`/lectures?limit=${limit}&offset=${offset}`),
  listChapters: (limit = 1000) => apiFetch<AR[]>(`/chapters?limit=${limit}`),
  listTherapists: (limit = 100) => apiFetch<AR[]>(`/therapists?limit=${limit}`),
  listTestimonials: () => apiFetch<AR[]>('/testimonials'),
  // Authenticated admin endpoint (not the public /quizzes listing) — the public
  // one strips correctIndex (LMS-05), which the editor needs to display/edit.
  listQuizzes: (limit = 200) => apiFetch<AR[]>(`/admin/quizzes?limit=${limit}`, {}, true),
  listLiveStreams: (limit = 200) => apiFetch<AR[]>(`/admin/live-streams?limit=${limit}`),
  // Admin loads ALL posts (incl. pending/rejected) from the moderation endpoint so they can be reviewed.
  listCommunityPosts: () => apiFetch<AR[]>('/admin/community/posts', {}, true),
  listCommunityLibrary: () => apiFetch<AR[]>('/community/library'),
  listCommunityVideos: () => apiFetch<AR[]>('/community/videos'),
  listCommunityEvents: () => apiFetch<AR[]>('/community/events'),
};

// ── Non-admin (client) ────────────────────────────────────────────────────────
export const mysqlClient = {
  heartbeat: (name?: string) => apiFetch<{ ok: boolean }>('/me/heartbeat', { method: 'POST', body: JSON.stringify({ name: name || '' }) }, true),
  getMySubscriber: () => apiFetch<AR | null>('/me/subscriber', {}, true),
  getMyConsultations: () => apiFetch<AR[]>('/me/consultations', {}, true),
  checkIsStaff: () => apiFetch<{ isStaff: boolean; isAdmin: boolean; role?: string; staffId?: string }>('/me/is-staff', {}, true),
  getStaffSelf: () => apiFetch<AR>('/staff/me', {}, true),
  getTherapistPortal: () => apiFetch<{ therapist: AR; consultations: AR[] }>('/staff/therapist-portal', {}, true),
  updateTherapistConsultation: (id: string, patch: { status?: string; notes?: string }) =>
    apiFetch<{ ok: boolean }>(`/staff/therapist-portal/consultations/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) }, true),
};

// ── Admin ─────────────────────────────────────────────────────────────────────

// ── Admin: one module per domain (lib/api/), spread into the one object the screens call ──
export const mysqlAdmin = {
  ...adminHttpApi,
  ...certificatesApi,
  ...recruitmentApi,
  ...staffApi,
  ...daqqiApi,
  ...messagingApi,
  ...paymentsApi,
  ...financeApi,
  ...accountsApi,
  ...overviewApi,
  ...clientsApi,
  ...leadsApi,
  ...siteApi,
  ...catalogApi,
};

// ── Public forms ──────────────────────────────────────────────────────────────
export const mysqlForms = {
  submitJoinUs: (data: AR) => apiFetch<{ ok: boolean; id: string }>('/join-us', { method: 'POST', body: JSON.stringify(data) }),
  submitRegistration: (data: AR) => apiFetch<{ ok: boolean; id: string; clientCode: string }>('/registrations', { method: 'POST', body: JSON.stringify(data) }),
};

// ── Paymob payment helpers ────────────────────────────────────────────────────
export const mysqlPaymob = {
};

// ── Custom Auth ───────────────────────────────────────────────────────────────
export interface ActiveSession {
  id: string;
  current: boolean;
  createdAt: string;
  lastSeenAt: string;
  ipHint: string | null;
  device: string | null;
}

export const mysqlAuth = {
  login: (email: string, password: string) =>
    apiFetch<{
      ok: boolean;
      user?: AuthUser;
      emailCodeRequired?: boolean;
      pendingToken?: string;
      emailHint?: string;
      resendAfterSeconds?: number;
    }>('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }),
  register: (data: { email: string; password: string; name?: string; phone?: string; country?: string; interest?: string }) =>
    apiFetch<{ ok: boolean; user: AuthUser }>('/user/signup', { method: 'POST', body: JSON.stringify(data) }, true),
  me: () => apiFetch<AuthUser>('/auth/me', {}, true),
  updatePassword: (currentPassword: string, newPassword: string) =>
    apiFetch<{ ok: boolean }>('/auth/update-password', { method: 'PUT', body: JSON.stringify({ currentPassword, newPassword }) }, true),
  resetPassword: (resetToken: string, newPassword: string) =>
    apiFetch<{ ok: boolean }>('/auth/reset-password', { method: 'POST', body: JSON.stringify({ resetToken, newPassword }) }),
  forceResetPassword: (email: string) =>
    apiFetch<{ ok: boolean; temporaryPassword: string }>('/admin/force-reset-password', { method: 'POST', body: JSON.stringify({ email }) }, true),
  updateSubscriberCredentials: (subscriberId: string, currentEmail: string, opts: { newEmail?: string; newPassword?: string }) =>
    apiFetch<{ ok: boolean }>(`/admin/subscribers/${subscriberId}/credentials`, { method: 'PUT', body: JSON.stringify({ currentEmail, ...opts }) }, true),
  forgotPassword: (email: string) =>
    apiFetch<{ ok: boolean }>('/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email }) }),
  verifyOtp: (email: string, code: string) =>
    apiFetch<{ ok: boolean; resetToken: string }>('/auth/verify-otp', { method: 'POST', body: JSON.stringify({ email, code }) }),
  // The second step of an important account's sign-in: the code sent to its email (api/lib/loginEmailCode.js). The session is the httpOnly
  // cookie the API sets; the body carries no token.
  verifyLoginEmailCode: (pendingToken: string, code: string) =>
    apiFetch<{ ok: boolean }>('/auth/login/email-code/verify', { method: 'POST', body: JSON.stringify({ pendingToken, code }) }),
  resendLoginEmailCode: (pendingToken: string) =>
    apiFetch<{ ok: boolean; resendAfterSeconds?: number }>('/auth/login/email-code/resend', { method: 'POST', body: JSON.stringify({ pendingToken }) }),
  // Where this account is signed in, and signing the other devices out.
  listSessions: () =>
    apiFetch<{ sessions: ActiveSession[] }>('/auth/sessions'),
  logoutOtherSessions: () =>
    apiFetch<{ ok: boolean; signedOut: number }>('/auth/sessions/logout-others', { method: 'POST', body: JSON.stringify({}) }),
  logout: () => { localStorage.removeItem('mahad-token'); apiFetch<{ ok: boolean }>('/auth/logout', { method: 'POST' }).catch(() => {}); },
};

export async function checkApiHealth(): Promise<boolean> {
  try { return (await fetch(`${API_BASE}/health`)).ok; }
  catch { return false; }
}
