// ══════════════════════════════════════════════════════════════
// lib/mysqlapi.ts — MySQL REST API client (complete)
// ══════════════════════════════════════════════════════════════

import type { StudentExtras } from './studentExtras';
import { AuthUser, type CommunityEventItem } from '../types';
import { visitAttribution } from './attribution';
import { leadHeaders } from './tracking';

// Relative by default — always targets whatever origin actually served the page
// (Nginx-proxied in every real deploy). A hardcoded absolute production URL here
// would silently point a misconfigured dev/staging build at real prod data.
const API_BASE = import.meta.env.VITE_API_URL || '/api';

function getToken(): string | null {
  return localStorage.getItem('mahad-token');
}

// Was 30s with up to 2 retries (3 total attempts) and 3-5s backoff between each —
// worst case ~98s of pure waiting on a single failed endpoint, and since the home
// page fires ~12 of these in parallel, any transient hiccup turned into a 3x
// request-storm exactly when the server was already struggling. A real deploy
// restart recovers in ~1s (measured), so this window only needs to be short.
const REQUEST_TIMEOUT_MS = 8_000;
const MAX_RETRIES = 1;
const RETRY_BACKOFF_MS = 1_000;
class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code = '') { super(message); }
}

/**
 * Fired when the server stops honouring this browser's session.
 *
 * A customer account holds one session at a time, so signing in on a second
 * phone or browser — or inside WhatsApp's own browser — ends the first. The page
 * left behind never found out: it kept the course on screen, the free first
 * lecture played because it needs no session, and every other lecture answered
 * «تعذر التحقق من صلاحية المحاضرة؛ حاول مرة أخرى», which no retry could fix.
 * Production's log showed 85 of 105 viewers in two days hitting it.
 *
 * Only the answers requireAuth gives about the session itself count. A 401
 * about the request — «Current password incorrect» — is not a signed-out user.
 */
export const SESSION_ENDED_EVENT = 'mahad:session-ended';
const DEAD_SESSION_CODES = new Set(['SESSION_REVOKED', 'ACCOUNT_UNAVAILABLE']);
const DEAD_SESSION_ERRORS = new Set(['Unauthorized', 'Invalid token', 'Token revoked']);

// Identical GETs that are in flight at the same moment share one request. Same
// reasoning as admin/lib/mysqlapi.ts: independent components asking for the same
// data on the same screen turn into real duplicate queries against the database.
// Only in-flight requests are shared — the entry is dropped the moment the
// promise settles, so this is a pile-up fix and not a cache. GET only.
const inFlightGets = new Map<string, Promise<unknown>>();

// Only a read is repeated automatically. A write that timed out or lost its
// answer may well have been carried out — the response is what was lost — and
// sending it again records the payment, the note, the expense or the delete a
// second time. The person is told it failed and decides; nothing here guesses.
const canRetry = (options: RequestInit): boolean => {
  const method = String(options?.method || 'GET').toUpperCase();
  return method === 'GET' || method === 'HEAD';
};

async function apiFetch<T>(path: string, options: RequestInit = {}, auth = false, _retry = 0): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  if (method === 'GET' && _retry === 0) {
    const key = `${auth ? 'a' : 'p'}:${path}`;
    const existing = inFlightGets.get(key);
    if (existing) return existing as Promise<T>;
    const request = apiFetchInner<T>(path, options, auth, _retry)
      .finally(() => { inFlightGets.delete(key); });
    inFlightGets.set(key, request);
    return request;
  }
  return apiFetchInner<T>(path, options, auth, _retry);
}

async function apiFetchInner<T>(path: string, options: RequestInit = {}, auth = false, _retry = 0): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> || {}),
  };
  if (auth) { const t = getToken(); if (t) headers['Authorization'] = `Bearer ${t}`; }
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(`${API_BASE}${path}`, { ...options, headers, credentials: 'include', signal: controller.signal });
    clearTimeout(timeoutId);
    // Auto-retry on 502/503/504 (server restarting) — 1 extra attempt only.
    if ((res.status === 502 || res.status === 503 || res.status === 504) && _retry < MAX_RETRIES && canRetry(options)) {
      await new Promise(r => setTimeout(r, RETRY_BACKOFF_MS));
      return apiFetch<T>(path, options, auth, _retry + 1);
    }
    if (!res.ok) {
      const b = await res.json().catch(() => ({}));
      if (auth && res.status === 401 && (DEAD_SESSION_CODES.has(b.code) || DEAD_SESSION_ERRORS.has(b.error))) {
        window.dispatchEvent(new CustomEvent(SESSION_ENDED_EVENT, { detail: { code: b.code || '' } }));
      }
      throw new ApiError(b.error || `HTTP ${res.status}`, res.status, b.code || '');
    }
    return res.json() as Promise<T>;
  } catch (err: unknown) {
    clearTimeout(timeoutId);
    // fetch reports an unreachable host as TypeError and a request past the
    // timeout as AbortError. Retrying only TypeError meant the client retried
    // "nothing is listening" and gave up on "the server was just slow" — the
    // one of the two that usually succeeds on a second attempt.
    //
    // A user-cancelled request would also land here, but nothing in this client
    // passes its own signal — every abort comes from the timeout above.
    const isRetryableNetworkError = err instanceof TypeError
      || (err instanceof DOMException && err.name === 'AbortError');
    if (isRetryableNetworkError && _retry < MAX_RETRIES && canRetry(options)) {
      await new Promise(r => setTimeout(r, RETRY_BACKOFF_MS));
      return apiFetch<T>(path, options, auth, _retry + 1);
    }
    throw err;
  }
}

type QueuedProgress = { lectureId: string; pct: number; watchSeconds?: number; durationSeconds?: number };
const isRetryableProgressError = (error: unknown) =>
  error instanceof TypeError ||
  (error instanceof DOMException && error.name === 'AbortError') ||
  (error instanceof ApiError && (error.status === 408 || error.status === 429 || error.status >= 500));
const progressQueueKey = () => {
  const token = getToken() || '';
  let identity = token || 'anonymous';
  try {
    const encoded = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(atob(encoded.padEnd(Math.ceil(encoded.length / 4) * 4, '=')));
    const subject = payload.uid || payload.email;
    if (subject) identity = `${payload.tenant_id || payload.tenantId || ''}:${subject}`;
  } catch { /* malformed/legacy token: hash the token itself */ }
  let hash = 2166136261;
  for (let index = 0; index < identity.length; index++) hash = Math.imul(hash ^ identity.charCodeAt(index), 16777619);
  return `mahad-progress-queue:${(hash >>> 0).toString(36)}`;
};
const readProgressQueue = (): QueuedProgress[] => {
  try { return JSON.parse(localStorage.getItem(progressQueueKey()) || '[]') as QueuedProgress[]; } catch { return []; }
};
const writeProgressQueue = (items: QueuedProgress[]) => {
  try { localStorage.setItem(progressQueueKey(), JSON.stringify(items.slice(-200))); } catch { /* storage unavailable */ }
};
const queueProgress = (lectureId: string, pct: number, watchSeconds = 0, durationSeconds = 0) => {
  const queued = readProgressQueue();
  const current = queued.find(item => item.lectureId === lectureId);
  if (current) {
    current.pct = Math.max(current.pct, pct);
    current.watchSeconds = Math.max(current.watchSeconds || 0, watchSeconds);
    current.durationSeconds = Math.max(current.durationSeconds || 0, durationSeconds);
  } else queued.push({ lectureId, pct, watchSeconds, durationSeconds });
  writeProgressQueue(queued);
};
async function flushLectureProgressQueue() {
  const queued = readProgressQueue();
  if (!queued.length || !getToken()) return 0;
  const remaining: QueuedProgress[] = [];
  let synced = 0;
  for (const item of queued) {
    try {
      await apiFetch('/me/progress', { method: 'PATCH', body: JSON.stringify(item) }, true);
      synced++;
    } catch (error) {
      if (isRetryableProgressError(error)) remaining.push(item);
    }
  }
  writeProgressQueue(remaining);
  if (synced && typeof window !== 'undefined') window.dispatchEvent(new Event('mahad-progress-synced'));
  return synced;
}
// The video's length travels with the time: the server checks «watched to the end» against it (7 Dec 2026 review, B8).
async function saveLectureProgress(lectureId: string, pct: number, watchSeconds = 0, durationSeconds = 0) {
  const length = Number.isFinite(durationSeconds) && durationSeconds > 0 ? Math.round(durationSeconds) : 0;
  try {
    const result = await apiFetch<{ ok: boolean }>('/me/progress', {
      method: 'PATCH', body: JSON.stringify({ lectureId, pct, watchSeconds, durationSeconds: length }),
    }, true);
    void flushLectureProgressQueue();
    return { ...result, queued: false };
  } catch (error) {
    if (isRetryableProgressError(error)) {
      queueProgress(lectureId, pct, watchSeconds, length);
      return { ok: false, queued: true };
    }
    throw error;
  }
}
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => { void flushLectureProgressQueue(); });
  setTimeout(() => { void flushLectureProgressQueue(); }, 0);
}

type AR = Record<string, unknown>;

export interface CourseDocumentView { tier: 'FREE' | 'FIRST_PAYMENT' | 'EIGHTY_PERCENT'; title: string; fileName: string; size: number; updatedAt: string; open: boolean; requirement: string }

// ── Public catalog ────────────────────────────────────────────────────────────
export const mysqlCatalog = {
  getClientContext: () => apiFetch<{
    countryCode: string;
    currency: 'EGP' | 'SAR' | 'USD';
    branch: 'ONLINE_EGYPT' | 'ONLINE_SAUDI' | 'ONLINE_ABROAD';
    source: string;
    locationResolved: true;
  }>('/public/client-context'),
  listCourses: (limit = 500, offset = 0) => apiFetch<AR[]>(`/courses?limit=${limit}&offset=${offset}`),
  /** The course's PDFs with whether each is open for the person looking — never where the file is (api/routes/course-documents.js). */
  getCourseDocuments: (idOrSlug: string) => apiFetch<{ documents: CourseDocumentView[] }>(`/courses/${encodeURIComponent(idOrSlug)}/documents`, {}, true),
  getCourse: (idOrSlug: string) => apiFetch<AR & { lectures?: AR[]; chapters?: AR[] }>(`/courses/${encodeURIComponent(idOrSlug)}`),
  listBundles: (limit = 200) => apiFetch<AR[]>(`/bundles?limit=${limit}`),
  listLectures: (limit = 5000, offset = 0) => apiFetch<AR[]>(`/lectures?limit=${limit}&offset=${offset}`),
  listChapters: (limit = 1000) => apiFetch<AR[]>(`/chapters?limit=${limit}`),
  listTherapists: (limit = 100) => apiFetch<AR[]>(`/therapists?limit=${limit}`),
  listTestimonials: () => apiFetch<AR[]>('/testimonials'),
  listQuizzes: (limit = 200) => apiFetch<AR[]>(`/quizzes?limit=${limit}`, {}, true),
  listLiveStreams: (limit = 200) => apiFetch<AR[]>(`/live-streams?limit=${limit}`),
  listCommunityPosts: () => apiFetch<AR[]>('/community/posts'),
  listCommunityLibrary: () => apiFetch<AR[]>('/community/library'),
  listCommunityVideos: () => apiFetch<AR[]>('/community/videos'),
  listCommunityEvents: () => apiFetch<AR[]>('/community/events'),
  getSiteContent: () => apiFetch<Record<string, string>>('/content'),
};

export interface MyNextStep {
  session: {
    roundId: string; code: string; branch: string; branchLabel: string; courseId: string; courseTitle: string;
    lecture: number; date: string; dayOfWeek: string; timeSlot: string; room: string; instructorName: string;
  } | null;
  rounds: { roundId: string; courseId: string; item: string; title: string; remaining: number; currency: string }[];
  certificates: { courseId: string; courseTitle: string; code: string; completedAt: string }[];
}

// ── Non-admin (client) ────────────────────────────────────────────────────────
export const mysqlClient = {
  // `page` is the tab of the account page on screen and `courseId` the course in the player, so the staff's «مين فاتح السيستم دلوقتي» can say where each client is.
  heartbeat: (name?: string, page?: string, courseId?: string | null) => apiFetch<{ ok: boolean }>('/me/heartbeat', { method: 'POST', body: JSON.stringify({ name: name || '', page: page || '', courseId: courseId || '' }) }, true),
  getMySubscriber: () => apiFetch<AR | null>('/me/subscriber', {}, true),
  getMyPrivacyRequests: () => apiFetch<Array<{
    id: string; request_type: 'erasure'; status: string; reason?: string | null;
    decision_note?: string | null; legal_hold_reason?: string | null;
    due_at: string; completed_at?: string | null; created_at: string;
  }>>('/me/privacy/requests', {}, true),
  requestPrivacyErasure: (reason: string) =>
    apiFetch<{ ok: boolean; id: string; status: string }>(
      '/me/privacy/requests',
      { method: 'POST', body: JSON.stringify({ request_type: 'erasure', reason }) },
      true,
    ),
  downloadMyPrivacyExport: async () => {
    const token = getToken();
    const response = await fetch(`${API_BASE}/me/privacy/export`, {
      credentials: 'include',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new ApiError(body.error || `HTTP ${response.status}`, response.status);
    }
    return response.blob();
  },
  getMyConsultations: () => apiFetch<AR[]>('/me/consultations', {}, true),
  getMyQuizAttempts: () => apiFetch<AR[]>('/me/quiz-attempts', {}, true),
  // Server grades against its own copy of correctIndex (never trusts a client score) — LMS-06.
  submitQuizAttempt: (quizId: string, answers: number[]) =>
    apiFetch<{ ok: boolean; id: string; score: number; passed: boolean; correctCount: number; total: number }>(
      '/me/quiz-attempts', { method: 'POST', body: JSON.stringify({ quizId, answers }) }, true
    ),
  checkIsStaff: () => apiFetch<{ isStaff: boolean; isAdmin: boolean; role?: string; staffId?: string }>('/me/is-staff', {}, true),
  saveLectureProgress,
  // Auth-gated: returns a short-lived media ticket only if enrollment policy allows access.
  getLectureAccess: (lectureId: string) =>
    apiFetch<{ accessible: boolean; video_url?: string; video_kind?: 'embed' | 'hls' | 'video'; expires_in?: number; reason?: string; unlocks_at?: string }>(`/me/lectures/${encodeURIComponent(lectureId)}/access`, {}, true),
  getLectureNote: (lectureId: string) =>
    apiFetch<{ note: string }>(`/me/lecture-notes/${encodeURIComponent(lectureId)}`, {}, true),
  saveLectureNote: (lectureId: string, note: string) =>
    apiFetch<{ ok: boolean }>(`/me/lecture-notes/${encodeURIComponent(lectureId)}`, {
      method: 'PUT', body: JSON.stringify({ note }),
    }, true),
  // Payment proofs
  createPaymentIntent: (data: { order_id: string; provider?: 'manual'; idempotency_key?: string }) =>
    apiFetch<{ ok: boolean; id: string; order_id: string; amount: number; currency: string; status: string }>(
      '/me/payment-intents', { method: 'POST', body: JSON.stringify(data) }, true
    ),
  submitPaymentProof: (data: { order_id: string; payment_intent_id?: string; payment_method: string; proof_image?: string | null; note?: string }) =>
    apiFetch<{ ok: boolean; id: string; payment_intent_id: string; payment_attempt_id: string }>(
      '/me/payment-proof', { method: 'POST', body: JSON.stringify(data) }, true
    ),
  getMyPaymentProofs: () => apiFetch<AR[]>('/me/payment-proofs', {}, true),
  getMyOrders: () => apiFetch<Array<{ id: string; item_id: string | null; item_title: string; type: string; status: string; amount: number; currency: string }>>('/me/orders', {}, true),
  // Course ratings
  getCourseRatings: (courseId: string) => apiFetch<{ avg: number; count: number; myRating: { rating: number; comment: string } | null }>(`/courses/${encodeURIComponent(courseId)}/ratings`, {}, true),
  rateCourse: (courseId: string, rating: number, comment?: string) =>
    apiFetch<{ ok: boolean; avg: number; count: number }>(`/courses/${encodeURIComponent(courseId)}/rate`, { method: 'POST', body: JSON.stringify({ rating, comment }) }, true),
  // Community — customer-created post (saved as pending for admin review)
  createCommunityPost: (o: AR) =>
    apiFetch<{ ok: boolean; id: string; status: string }>('/community/posts', { method: 'POST', body: JSON.stringify(o) }, true),
  // Community — customer edit/delete of THEIR OWN post (MKT-16)
  updateCommunityPost: (id: string, o: AR) =>
    apiFetch<{ ok: boolean; status?: string }>(`/community/posts/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(o) }, true),
  deleteCommunityPost: (id: string) =>
    apiFetch<{ ok: boolean }>(`/community/posts/${encodeURIComponent(id)}`, { method: 'DELETE' }, true),
  toggleCommunityPostLike: (id: string) =>
    apiFetch<{ ok: boolean; liked: boolean; likes: number }>(`/community/posts/${encodeURIComponent(id)}/like`, { method: 'POST' }, true),
  addCommunityPostComment: (id: string, body: string) =>
    apiFetch<{ ok: boolean; comment: { id: string; author: string; body: string; at: string } }>(
      `/community/posts/${encodeURIComponent(id)}/comments`,
      { method: 'POST', body: JSON.stringify({ body }) },
      true,
    ),
  // Community events — one event's page, and «أنا مهتم» (a name and a number, no account needed)
  getCommunityEvent: (slug: string) =>
    apiFetch<CommunityEventItem>(`/community/events/${encodeURIComponent(slug)}`),
  registerForCommunityEvent: (id: string, body: { name: string; phone: string; studiedBefore: boolean }) =>
    apiFetch<{ ok: boolean; alreadyRegistered: boolean }>(
      `/community/events/${encodeURIComponent(id)}/register`, { method: 'POST', body: JSON.stringify(body) }),
  /** Broadcasts, live streams, quizzes, attempts and consultations in one answer (lib/studentExtras.ts). */
  getStudentExtras: () => apiFetch<StudentExtras>('/me/student-extras', {}, true),
  getBroadcastNotifications: () =>
    apiFetch<{ notifications: AR[]; readIds: string[] }>('/notifications/broadcasts', {}, true),
  markBroadcastNotificationRead: (id: string) =>
    apiFetch<{ ok: boolean }>(`/notifications/broadcasts/${encodeURIComponent(id)}/read`, { method: 'PATCH', body: '{}' }, true),
  markAllBroadcastNotificationsRead: () =>
    apiFetch<{ ok: boolean }>('/notifications/broadcasts/read-all', { method: 'PATCH', body: '{}' }, true),
  // Certificate request — writes to the certificate_requests table (single source of truth)
  createCertificateRequest: (o: AR) =>
    apiFetch<{ ok: boolean; id: string; status: string; price: number | null; currency: 'EGP' | 'SAR' | 'USD' | null }>('/me/certificate-request', { method: 'POST', body: JSON.stringify(o) }, true),
  // The client's own photo and identity card → the institute's Google Drive; the file keeps the link only.
  getMyPhotos: () => apiFetch<{ driveOn: boolean; personal: boolean; id: boolean; qualification?: boolean }>('/me/photos', {}, true),
  uploadMyPhoto: (kind: 'personal' | 'id' | 'qualification', dataUrl: string) =>
    apiFetch<{ ok: boolean }>('/me/photos', { method: 'POST', body: JSON.stringify({ kind, dataUrl }) }, true),
  // Lecture view tracking
  trackLectureView: (lectureId: string) =>
    apiFetch<{ ok: boolean }>(`/lectures/${encodeURIComponent(lectureId)}/view`, { method: 'POST' }, true),
  // Course completions / digital certificates
  getMyCompletions: () => apiFetch<AR[]>('/me/completions', {}, true),
  // «خطوتك الجاية»: the round's next session, what is owed for it, the certificates earned.
  getMyNextStep: () => apiFetch<MyNextStep>('/me/next-step', {}, true),
  // «أكّد رقمك»: the number ties the account to an old client's record only once a WhatsApp code proves it (api/lib/phoneVerification.js).
  getMyPhone: () => apiFetch<{ phone: string | null; verified: boolean; hasClientRecord: boolean }>('/me/phone', {}, true),
  requestPhoneCode: () => apiFetch<{ ok: boolean; verified?: boolean; sent?: boolean }>('/me/phone/request-code', { method: 'POST', body: '{}' }, true),
  verifyPhoneCode: (code: string) => apiFetch<{ ok: boolean; verified: boolean; linked: boolean }>('/me/phone/verify', { method: 'POST', body: JSON.stringify({ code }) }, true),
  getMyTimeline: () => apiFetch<AR[]>('/me/timeline', {}, true),
  // «يظهر انه العميل عملها تحميل»: the desk's «شهادات المعهد» sees it.
  // Joining from the site counts as attending («محضروش اللايف قبل كدا»).
  // The client's own rating link (api/lib/selfRating.js) — no account needed.
  getSelfRating: (roundId: string, s: string, t: string) =>
    apiFetch<AR>(`/public/rate/${encodeURIComponent(roundId)}?s=${encodeURIComponent(s)}&t=${encodeURIComponent(t)}`),
  sendSelfRating: (roundId: string, body: AR) =>
    apiFetch<AR>(`/public/rate/${encodeURIComponent(roundId)}`, { method: 'POST', body: JSON.stringify(body) }),
  joinLiveStream: (id: string) => apiFetch<AR>(`/me/live-streams/${encodeURIComponent(id)}/join`, { method: 'POST' }, true),
  // Referral
  getMyReferralCode: () => apiFetch<{ code: string; uses: number; earnings: number }>('/referral/my-code', {}, true),
  getMyLoyalty: () => apiFetch<{ ok: boolean; balance: number; ledger: AR[] }>('/me/loyalty', {}, true),
  getPushPublicKey: () => apiFetch<{ ok: boolean; enabled: boolean; publicKey: string | null }>('/push/vapid-public-key'),
  subscribePush: (subscription: PushSubscriptionJSON) =>
    apiFetch<{ ok: boolean }>('/push/subscribe', { method: 'POST', body: JSON.stringify({ subscription }) }, true),
  sendTestPush: () => apiFetch<{ ok: boolean; sent: number }>('/push/test-send', { method: 'POST', body: JSON.stringify({}) }, true),
};

// The admin API client the site used to carry (mysqlAdmin) was removed on
// 8 Oct 2026 (LOW-22 of the 7 Oct audit): nothing here imported it — the
// admin has its own in admin/lib/mysqlapi.ts.

// ── Public forms ──────────────────────────────────────────────────────────────
// The lead forms carry the id the page's Lead will fire with, so the server's
// copy of it is counted once (lib/tracking.ts, api/lib/metaCapi.js).
export const mysqlForms = {
  submitContact: (data: AR) => apiFetch<{ ok: boolean; id: string }>('/contact', { method: 'POST', body: JSON.stringify(data), headers: leadHeaders() }),
  submitJoinUs: (data: AR) => apiFetch<{ ok: boolean; id: string }>('/join-us', { method: 'POST', body: JSON.stringify(data) }),
  // Each carries the visit's ad parameters (lib/attribution.ts), kept on the lead.
  submitRegistration: (data: AR) => apiFetch<{ ok: boolean; id: string; clientCode: string }>('/registrations', { method: 'POST', body: JSON.stringify({ ...data, attribution: visitAttribution() }), headers: leadHeaders() }),
};

// ── Paymob payment helpers (gateway suspended — manual payment flow) ─────────
export const mysqlPaymob = {
};

// ── Custom Auth ───────────────────────────────────────────────────────────────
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
  register: (data: { email: string; password: string; name?: string; phone?: string; country?: string; interest?: string; ref?: string }) =>
    apiFetch<{ ok: boolean; user: AuthUser; emailVerificationPending?: boolean; notice?: string }>('/user/signup', { method: 'POST', body: JSON.stringify({ ...data, attribution: visitAttribution() }) }, true),
  me: () => apiFetch<AuthUser>('/auth/me?include=isStaff', {}, true),
  // The email given at sign-up is proven by the link or the six-digit code in
  // the email sent then (api/lib/emailVerification.js).
  verifyEmailCode: (code: string) =>
    apiFetch<{ ok: boolean }>('/auth/email/verify', { method: 'POST', body: JSON.stringify({ code }) }, true),
  resendEmailVerification: () =>
    apiFetch<{ ok: boolean; sent?: boolean; alreadyVerified?: boolean }>('/auth/email/resend', { method: 'POST', body: JSON.stringify({}) }, true),
  updateProfile: (name?: string, nameEn?: string) =>
    apiFetch<{ ok: boolean }>('/auth/update-profile', { method: 'PUT', body: JSON.stringify({ name, nameEn }) }, true),
  updatePassword: (currentPassword: string, newPassword: string) =>
    apiFetch<{ ok: boolean }>('/auth/update-password', { method: 'PUT', body: JSON.stringify({ currentPassword, newPassword }) }, true),
  resetPassword: (resetToken: string, newPassword: string) =>
    apiFetch<{ ok: boolean }>('/auth/reset-password', { method: 'POST', body: JSON.stringify({ resetToken, newPassword }) }),
  forgotPassword: (email: string) =>
    apiFetch<{ ok: boolean }>('/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email }) }),
  verifyOtp: (email: string, code: string) =>
    apiFetch<{ ok: boolean; resetToken: string }>('/auth/verify-otp', { method: 'POST', body: JSON.stringify({ email, code }) }),
  // Signing in by a WhatsApp code was switched off on 2 Nov 2026 (routes/auth/whatsappLogin.js answers 410): the way in is an email or a number
  // with the password, and a forgotten password is reset with a code sent on the channel the person typed.
  // The second step of an important account's sign-in: the code sent to its email (api/lib/loginEmailCode.js). The session is the httpOnly
  // cookie the API sets; the body carries no token.
  verifyLoginEmailCode: (pendingToken: string, code: string) =>
    apiFetch<{ ok: boolean }>('/auth/login/email-code/verify', { method: 'POST', body: JSON.stringify({ pendingToken, code }) }),
  resendLoginEmailCode: (pendingToken: string) =>
    apiFetch<{ ok: boolean; resendAfterSeconds?: number }>('/auth/login/email-code/resend', { method: 'POST', body: JSON.stringify({ pendingToken }) }),
  logout: () => { localStorage.removeItem('mahad-token'); apiFetch<{ ok: boolean }>('/auth/logout', { method: 'POST' }).catch(() => {}); },
  refreshToken: () => apiFetch<{ ok: boolean }>('/auth/refresh', { method: 'POST', body: '{}' }, true),
};

export async function checkApiHealth(): Promise<boolean> {
  try { return (await fetch(`${API_BASE}/health`)).ok; }
  catch { return false; }
}
