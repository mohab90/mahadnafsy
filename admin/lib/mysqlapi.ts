// ══════════════════════════════════════════════════════════════
// lib/mysqlapi.ts — MySQL REST API client (complete)
// ══════════════════════════════════════════════════════════════

import { AuthUser, CrmInsights, CxPerformance, DaqqiPerformance, OnlinePerformance, SalesTeamPerformance, ScoredLeadsResult, StaffLeadPerformance, SubscriberStats } from '../types';
import { cairoMonthOnly } from '../../shared/cairoDate';
import { screenSetOf } from './bootstrapPaths';
import { takePaymentAttribution } from './paymentAttribution';
import { takePendingPhotos } from './paymentPhotos';
import { noteReceipt } from './lastReceipt';
import { PERMISSION_LABELS, type PermissionKey } from '../constants/permissions';

/** «Permission denied: manage_financial» is what the server says; the person reading it needs to know what it means and whom to ask. */
function arabicRefusal(message: unknown): string {
  const text = String(message || '');
  const match = /^Permission denied: ([a-z_]+)/i.exec(text);
  if (!match) return text || 'مفيش صلاحية للإجراء ده';
  const label = PERMISSION_LABELS[match[1] as PermissionKey];
  return `مفيش عندك صلاحية${label ? ` «${label}»` : ''} — كلّم الإدارة تفعّلها لحسابك`;
}

// Relative by default — always targets whatever origin actually served the page
// (Nginx-proxied in every real deploy). A hardcoded absolute production URL here
// would silently point a misconfigured dev/staging build at real prod data.
const API_BASE = import.meta.env.VITE_API_URL || '/api';

function getToken(): string | null {
  return localStorage.getItem('mahad-token');
}

// Was unbounded (no timeout at all — a stuck connection hung forever) with up to
// 2 retries and 3-5s backoff between each. Admin loads the heaviest pages (full
// leads/subscribers tables), so this compounded worst — added a bound + shortened
// the retry storm the same way as the client (see client/lib/mysqlapi.ts).
const REQUEST_TIMEOUT_MS = 15_000; // admin payloads are larger than client's, allow more
// A generation of lecture notes or a quiz is 20-40 s of the provider's own time (api/lib/adminAi.js waits 40 s): at 15 s the page gave up on a reply that was coming.
const timeoutFor = (path: string) => (path.startsWith('/admin/ai/') ? 70_000 : REQUEST_TIMEOUT_MS);
const MAX_RETRIES = 1;
const RETRY_BACKOFF_MS = 1_000;
const MAX_RATE_LIMIT_WAITS = 3;

// Identical GETs that are in flight at the same moment share one request.
//
// Measured on a dashboard load: 64 API calls across 37 distinct paths — 42% of
// them duplicates, with /admin/sales-targets fetched four times. That is not one
// component misbehaving; five independent call sites ask for it, two of them
// mount on the same screen, and React's development double-invoke doubles
// whatever they do. Against the database each duplicate is a real query, and that
// burst is what the 502s on dashboard load came out of.
//
// Only in-flight requests are shared, never completed ones: the entry is dropped
// the moment the promise settles, so this removes the pile-up without becoming a
// cache that could serve stale data.
//
// GET only. Two POSTs that look alike are two intended writes.
const inFlightGets = new Map<string, Promise<unknown>>();

// Only a read is repeated automatically. A write that timed out or lost its
// answer may well have been carried out — the response is what was lost — and
// sending it again records the payment, the note, the expense or the delete a
// second time. The person is told it failed and decides; nothing here guesses.
const canRetry = (options: RequestInit): boolean => {
  const method = String(options?.method || 'GET').toUpperCase();
  return method === 'GET' || method === 'HEAD';
};

// ── The panel's start-up, answered by two requests (5 Nov 2026) ──
//
// Opening the panel asked 26 routes, one by one. The first call below that names one of them makes ONE request to /admin/bootstrap, which runs those routes on the
// server with their own permission guards and returns their answers keyed by the path asked (api/routes/admin-bootstrap.js); the overview page's four figures are a
// second request of the same kind, made only when that page asks for them. A call that finds its path in the answer is served from it; a path that is absent or came
// back null (a permission the account lacks, a failure) is asked of the network as before, and so gets its own answer or its own refusal. It is for the start-up
// only: nothing is served after 10 seconds, and any write drops what is left, so no screen is shown what an earlier action has changed.
const BOOTSTRAP_CORE = [
  '/admin/staff', '/admin/content', '/admin/consultations?limit=500', '/admin/courses?limit=500', '/admin/bundles?limit=500', '/admin/therapists',
  '/admin/notification-settings', '/admin/community/posts', '/community/library', '/community/videos', '/community/events', '/branches',
  '/staff/announcements/pending', '/admin/hr/staff-messages/inbox', '/admin/notifications', '/admin/payment-proofs?countOnly=1', '/admin/online-users',
];
const BOOTSTRAP_OVERVIEW = ['/admin/leads/stats', '/admin/leads/followups-due', '/admin/subscribers/stats?overview=1', '/admin/overview/revenue', '/admin/overview/board'];
const BOOTSTRAP_MAX_AGE_MS = 10_000;
const BOOTSTRAP_RETRY_MS = 30_000;
// 'core' and 'overview' at the start; the accounts screens and «إحصائيات الدقي» have a set each when they are the screen on show (lib/bootstrapPaths.ts)
type BootstrapSet = string;
type BootstrapAnswer = { at: number; pieces: Record<string, unknown> };
type BootstrapState = { request: Promise<BootstrapAnswer | null> | null; answer: BootstrapAnswer | null; failedAt: number };
const bootstraps: Record<BootstrapSet, BootstrapState> = {
  core: { request: null, answer: null, failedAt: 0 },
  overview: { request: null, answer: null, failedAt: 0 },
};
const stateOf = (set: BootstrapSet): BootstrapState => (bootstraps[set] ||= { request: null, answer: null, failedAt: 0 });

/** الرئيسية, where the overview set is drawn. */
const onOverviewScreen = () => typeof location !== 'undefined' && /^\/dashboard(\/overview)?\/?$/.test(location.pathname);

function bootstrapSetOf(path: string): BootstrapSet | null {
  // The overview set (the board, the clients' figures — 1 to 3.5 s on the lab) only on الرئيسية: the menu bell and the revenue timer ask two of its
  // paths on every screen, and each screen paid for the whole set to answer them (18 Nov 2026). Elsewhere those two go to the network alone.
  if (BOOTSTRAP_OVERVIEW.includes(path)) return onOverviewScreen() ? 'overview' : null;
  if (BOOTSTRAP_CORE.includes(path) || path.startsWith('/admin/sales-targets?period=')) return 'core';
  return typeof location === 'undefined' ? null : screenSetOf(path, location.pathname);
}

async function loadBootstrap(set: BootstrapSet): Promise<BootstrapAnswer | null> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const headers: Record<string, string> = {};
    const token = getToken();
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const [name, branch] = set.split(':');
    const res = await fetch(`${API_BASE}/admin/bootstrap?set=${name}${branch ? `&branch=${branch}` : ''}&period=${encodeURIComponent(cairoMonthOnly())}`, { headers, credentials: 'include', cache: 'no-store', signal: controller.signal });
    if (!res.ok) return null; // the calls that follow go to the network and meet their own answer, a 401 included
    const body = await res.json() as { pieces?: Record<string, unknown> };
    stateOf(set).answer = body?.pieces && typeof body.pieces === 'object' ? { at: Date.now(), pieces: { ...body.pieces } } : null;
    return stateOf(set).answer;
  } catch { return null; } finally { clearTimeout(timeoutId); }
}

/** The start-up answer for `path`, or undefined when the network has to be asked. Each caller gets its own copy. */
async function takeBootstrapPiece(path: string): Promise<unknown> {
  const set = bootstrapSetOf(path);
  if (!set) return undefined;
  const state = stateOf(set);
  // asked once; asked again only if the attempt failed (signed out at the time, a server restart) and half a minute has passed
  if (!state.request || (state.failedAt && Date.now() - state.failedAt > BOOTSTRAP_RETRY_MS)) { state.failedAt = 0; state.request = loadBootstrap(set); }
  const answer = await state.request;
  if (!answer) { state.failedAt = state.failedAt || Date.now(); return undefined; }
  if (Date.now() - answer.at > BOOTSTRAP_MAX_AGE_MS) return undefined;
  const value = answer.pieces[path];
  return value === null || value === undefined ? undefined : structuredClone(value);
}

// The panel's presence beat is a write that changes no figure (the server keeps it out of the held figures too, lib/httpApp.js QUIET_WRITES): it must not empty the start-up
// answer the panel is about to read, which it did — fired on mount, it sent every piece of the start-up to the network (17 requests, budget 8).
const QUIET_WRITES = ['/staff/presence'];

async function apiFetch<T>(path: string, options: RequestInit = {}, auth = false, _retry = 0): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD' && !QUIET_WRITES.includes(path)) for (const state of Object.values(bootstraps)) if (state.answer) state.answer.pieces = {};
  if (method === 'GET' && _retry === 0) {
    const served = await takeBootstrapPiece(path);
    if (served !== undefined) return served as T;
  }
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

/**
 * The session is over: show the login screen, once.
 *
 * Measured on production, signed in as the HR manager: the session had expired,
 * /api/auth/me answered 401, and the panel went on drawing the dashboard.
 * Every screen asked for its data, every request came back 401 — 101 on one
 * page — and each failure surfaced as a toast about the thing that failed
 * rather than about the session («تعذر تحميل تفضيلات حساب الموظف»). Signing out
 * left the same dashboard on screen, because the logout button cleared the
 * cookie and nothing told the app.
 *
 * A 401 has exactly one meaning — there is no session — so it is answered here,
 * where every call passes, instead of by each caller. Guarded, because a page
 * fires a dozen requests at once and they all fail together.
 *
 * Two exceptions: signing in, where 401 means "wrong password" and the form
 * says so itself; and the login screen, which is already where this leads.
 */
let endingSession = false;
// Set when /admin/content has answered 403 for this signed-in account (see mysqlAdmin.getContent).
let adminContentRefused = false;
function sessionIsOver(path: string): void {
  if (endingSession) return;
  // A wrong current password is a 401 about the request, not a dead session.
  if (path.startsWith('/auth/login') || path.startsWith('/auth/logout') || path.startsWith('/auth/update-password')) return;
  if (typeof window === 'undefined') return;
  if (window.location.pathname.startsWith('/auth')) return;
  endingSession = true;
  try { localStorage.removeItem('mahad-token'); } catch { /* private mode */ }
  window.location.assign('/auth');
}

/**
 * A session an important account holds without having come through the emailed code (api/middleware/auth.js enforceMfa answers 403
 * MFA_REQUIRED): opened before the code existed, or by a door that skips it. The cookie is httpOnly, so it is ended by the API, and the
 * next sign-in sends the code.
 */
function codeSessionIsOver(): void {
  if (endingSession || typeof window === 'undefined') return;
  if (window.location.pathname.startsWith('/auth')) return;
  endingSession = true;
  try { localStorage.removeItem('mahad-token'); } catch { /* private mode */ }
  fetch(`${API_BASE}/auth/logout`, { method: 'POST', credentials: 'include' })
    .catch(() => undefined)
    .finally(() => window.location.assign('/auth'));
}

/**
 * Walk a paginated admin list endpoint to the end, overlapping the requests.
 *
 * These lists were fetched strictly one page at a time: each round trip had to
 * finish before the next was even issued. At production scale that is the single
 * slowest thing the dashboard does — 18,205 leads at the server's 5,000-row cap
 * is 4 pages, and each page measured 420–590 ms, so the caller sat through most
 * of two seconds of pure waterfall before it had the data.
 *
 * Total database work is unchanged: the same four queries run either way, and a
 * connection is held only for the duration of its own query, so this costs the
 * same connection-milliseconds — it just stops the client idling between them.
 *
 * Concurrency is 2, and that number is measured rather than assumed. Fetching the
 * four real lead pages against production, three interleaved runs each, median:
 *
 *   sequential    2993 ms
 *   parallel x2   1558 ms   <- best, 1.9x
 *   parallel x3   2119 ms
 *
 * Going wider is not better: at three in flight the queries contend on the server
 * and each one slows down enough to give most of the gain back. Two also halves
 * the pressure on the pool, which is 20 connections (dbPool.connectionLimit, from
 * /api/admin/server-status) shared by every signed-in admin — an unbounded fan-out
 * would let a handful of simultaneous page loads exhaust it, a far worse
 * regression than the slow load it replaced.
 *
 * Paging semantics are identical to the sequential loop: pages are appended in
 * order (Promise.all preserves it), and the walk stops at the first short page.
 * Verified against the live API on subscribers at pageSize 500/2000/100000 and on
 * leads at the real 5000 — the row ids came back in the same order every time,
 * including the maxRows-truncation and single-page cases.
 */
async function fetchAllPages(
  buildPath: (offset: number) => string,
  pageSize: number,
  maxRows: number,
  concurrency = 2,
): Promise<AR[]> {
  const all: AR[] = [];
  let offset = 0;
  let reachedEnd = false;
  while (!reachedEnd && all.length < maxRows) {
    const offsets: number[] = [];
    for (let i = 0; i < concurrency && offset + i * pageSize < maxRows; i++) {
      offsets.push(offset + i * pageSize);
    }
    if (!offsets.length) break;
    const pages = await Promise.all(offsets.map(o => apiFetch<AR[]>(buildPath(o), {}, true)));
    for (const page of pages) {
      all.push(...page);
      // A short page means the table ended here, so anything fetched past it in
      // this batch is beyond the end — stop exactly where the sequential loop did.
      if (page.length < pageSize) { reachedEnd = true; break; }
    }
    offset += offsets.length * pageSize;
  }
  return all.slice(0, maxRows);
}

async function apiFetchInner<T>(path: string, options: RequestInit = {}, auth = false, _retry = 0): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> || {}),
  };
  if (auth) { const t = getToken(); if (t) headers['Authorization'] = `Bearer ${t}`; }
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutFor(path));
  try {
    const res = await fetch(`${API_BASE}${path}`, { ...options, headers, credentials: 'include', cache: 'no-store', signal: controller.signal });
    clearTimeout(timeoutId);
    // Auto-retry on 502/503/504 (server restarting) — 1 extra attempt only.
    if ((res.status === 502 || res.status === 503 || res.status === 504) && _retry < MAX_RETRIES && canRetry(options)) {
      await new Promise(r => setTimeout(r, RETRY_BACKOFF_MS));
      return apiFetch<T>(path, options, auth, _retry + 1);
    }
    // The rate limiter turns a request away before any route runs, so sending
    // it again records nothing twice — safe for a POST, unlike the retries
    // above. Imports and «دمج الكل» send one row per request and pass the 400 a
    // minute: an import on 3 Oct lost 531 of its 1,731 rows to «طلبات كثيرة
    // جدًا», each counted as a failed row. A wait of up to a minute is waited
    // out; a longer one (the 15-minute login lock) is the person's to read.
    const retryAfter = res.status === 429 ? res.headers.get('Retry-After') : null;
    if (retryAfter !== null && Number(retryAfter) <= 60 && _retry < MAX_RATE_LIMIT_WAITS) {
      await new Promise(r => setTimeout(r, Math.max(1, Number(retryAfter)) * 1000));
      return apiFetch<T>(path, options, auth, _retry + 1);
    }
    if (res.status === 401) sessionIsOver(path);
    if (!res.ok) {
      const b = await res.json().catch(() => ({}));
      if (res.status === 403 && b.code === 'MFA_REQUIRED') codeSessionIsOver();
      throw new Error(res.status === 403 ? arabicRefusal(b.error) : (b.error || `HTTP ${res.status}`));
    }
    return res.json() as Promise<T>;
  } catch (err: unknown) {
    clearTimeout(timeoutId);
    // Retry on network failure — 1 extra attempt only.
    //
    // AbortError is included deliberately. `fetch` reports an unreachable host
    // as a TypeError but a request that ran past REQUEST_TIMEOUT_MS as an
    // AbortError from the controller above, so testing only for TypeError
    // retried the case that is least likely to succeed (nothing listening) and
    // gave up on the one most likely to (a server that was merely slow).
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

type AR = Record<string, unknown>;

/** «نظام المكافآت» (api/lib/bonusPlan.js): the institute's rules, kept as data. */
export interface BonusPlan {
  bookingWeights: { min: number; minIncluded: boolean; weight: number }[];
  bookingLadder: { bookings: number; amount: number }[];
  extraPerBooking: { from: number; to: number | null; amount: number }[];
  courseSalesBonusEnabled: boolean;
  /** The reps' ladder runs per month, or per half month (1–15 and 16 to the end), each half on the whole ladder. */
  salesPeriod?: 'MONTH' | 'HALF_MONTH';
}
/** A collector's level: from this much collected (EGP), a percentage of the month's whole or a fixed amount. */
export interface BonusLevel { from: number; kind: 'percent' | 'fixed'; value: number }
/** One of the owner's changes to a month's bonuses (api/lib/bonusAdjustments.js): who, when and why. */
export type BonusAdjustmentKind = 'EXCLUDE_BOOKING' | 'REASSIGN_BOOKING' | 'WEIGHT_BOOKING' | 'TOTAL_OVERRIDE' | 'ROUND_SPLIT' | 'ROUND_OVERRIDE' | 'COUNT_IN_MONTH';
export interface BonusAdjustment {
  id: string; year: number; month: number; kind: BonusAdjustmentKind; kindLabel: string; staffId: string | null; paymentId: string | null; toStaffId: string | null;
  weight: number | null; amount: number | null; splitDay: number | null; round?: number | null; reason: string; by: string | null; at: string; revokedAt?: string | null;
  client?: string | null; clientCode?: string | null; item?: string | null; staffName?: string | null; toStaffName?: string | null;
}
export type BonusBooking = {
  paymentId: string; client: string; clientCode: string; title: string; day: string; currency: string; price: number; priceEgp: number; weight?: number; computedWeight?: number; deskBonus?: number; round?: string | null;
  /** Paid in another month and counted in this one (COUNT_IN_MONTH): the day it was really paid. */
  movedIn?: { adjustmentId: string; staffId: string; paidDay: string };
  /** Paid in this month and counted in another (COUNT_IN_MONTH): the month ('YYYY-MM') it is counted in. */
  countedElsewhere?: { adjustmentId: string; staffId: string; month: string };
};
/** One round of a rep's month: its dates, the weighted bookings, the bonus (the owner's figure when set, the plan's beside it). */
export interface BonusRound {
  round: number; label: string; from: string | null; to: string | null; bookings: number; amount: number; computedAmount: number;
  override: { id: string; amount: number; reason: string; by: string | null } | null;
}
/** GET /admin/hr/monthly-bonuses — every employee on a scheme and how their month's bonus is made up (api/lib/monthlyBonuses.js). */
export interface MonthlyBonuses {
  year: number; month: number; from: string; to: string; total: number; computedTotal: number;
  /** The day the second round starts for every rep this month (the 16th unless the owner set another). */
  splitDay: number; plan: { salesPeriod?: 'MONTH' | 'HALF_MONTH' };
  adjustments: BonusAdjustment[];
  /** This month's own bookings the owner counted in another month (not in any rep's count here). */
  movedOut?: (BonusBooking & { staffName: string | null })[];
  employees: {
    staffId: string; name: string; role: string; scheme: string; schemeLabel: string; total: number; summary: string;
    computedTotal: number; override: { id: string; amount: number; reason: string; by: string | null; at: string } | null;
    excludedBookings: BonusBooking[]; adjustments: string[];
    /** The day this rep's second round starts (the 16th unless the owner set another); null when the plan is monthly or the employee is not a rep. */
    splitDay: number | null; splitSource: 'rep' | 'month' | 'default' | null;
    ladder: { bookings: number; amount: number; tier: { bookings: number; amount: number } | null; extraBookings: number; extraAmount: number; firstTarget: number | null;
      rounds?: BonusRound[] } | null;
    collection: { amount: number; collected: number; payments: number; level: BonusLevel | null } | null;
    deskBonus: number | null;
    bookings: BonusBooking[];
  }[];
}

/** A first payment of the month before or after, that can be counted in the month asked for. */
export interface LateBooking {
  paymentId: string; client: string; clientCode: string; title: string; day: string; month: string; priceEgp: number; weight: number;
  repId: string | null; repName: string | null; countedIn: string | null;
}
/** GET /admin/hr/staff/:id/round-progress — a rep's current round. */
export type RoundProgress = { onRounds: false; scheme: string } | {
  onRounds: true; scheme: string; month: string; today: string; halfMonths: boolean; firstTarget: number | null;
  current: BonusRound & { stepReached: { bookings: number; amount: number } | null; nextStep: { bookings: number; amount: number; remaining: number } | null; nextBookingWorth: number | null };
  previous: BonusRound[]; monthBookings: number; monthTotal: number;
};
/** The payroll month sheet's bonus figures of one employee (attendance summary → bonus_plan). */
export interface SheetBonusPlan {
  scheme: string; schemeLabel: string; halfMonths: boolean; splitDay: number | null; splitSource: 'rep' | 'month' | 'default' | null;
  rounds: BonusRound[] | null; collection: { collected: number; amount: number; from: number | null } | null; deskBonus: number | null;
  computedTotal: number; total: number; totalOverride: { id: string; amount: number; reason: string; by: string | null } | null;
}

/** POST /admin/hr/collection-sheet-reconciliation — the collection employees' sheet against the system's payments (api/lib/collectionSheetReconcile.js). */
export type CollectionCategory = 'FOUND_SAME' | 'OTHER_EMPLOYEE' | 'TYPE_MISMATCH' | 'DIFFERENT' | 'NOT_IN_SYSTEM' | 'UNPAID_IN_SYSTEM' | 'NOT_REGISTERED';
export interface CollectionSheetReport {
  month: string; from: string; to: string;
  totals: Record<CollectionCategory | 'rows' | 'TYPE_FLAGS' | 'outsideMonth' | 'missingFromSheet' | 'systemPayments' | 'sheetAmount' | 'systemAmount', number>;
  tabs: { tab: string; employee: { id: string; name: string } | null; ambiguous: string[] }[];
  rows: { tab: string; rowNumber: number; name: string; phones: string[]; senderPhones: string[]; text: string; kinds: string[]; amount: number; day: string | null; category: CollectionCategory;
    flags: string[]; notes: string[]; diffs?: { field: string; sheet: unknown; system: unknown; gap?: number | null }[];
    client: { code: string; name: string; by: string } | null; payments: { day: string; amountEgp: number; type: string; staff: { name: string } | null }[] }[];
  missingFromSheet: { employee: { name: string } | null; employeeHasTab: boolean; client: string; clientCode: string; day: string; amountEgp: number; type: string; title: string | null; claimedByTab: string | null }[];
  perCollector: { tab: string; employee: { id: string; name: string } | null; rows: number; counts: Record<CollectionCategory, number>; sheetTotal: number; sheetOutsideMonth: number;
    systemTotal: number; systemPayments: number; difference: number | null; missingFromTab: { count: number; amount: number }; reasons: { kind: string; label: string; rows: number; amount: number }[] }[];
  unreadable: { tab: string; rowNumber: number; reason: string }[];
}

/** POST /admin/hr/sales-sheet-reconciliation — the owner's sales sheet against the system (api/lib/salesSheetReconcile.js). */
export type SheetCategory = 'MATCHED' | 'DIFFERENT' | 'REFUNDED' | 'VOIDED' | 'NO_PAID_BOOKING' | 'NOT_REGISTERED' | 'OTHER_REP';
export interface SalesSheetReport {
  month: string; from: string; to: string;
  totals: Record<SheetCategory | 'rows' | 'missingFromSheet' | 'systemBookings', number>;
  tabs: { tab: string; staff: { id: string; name: string } | null; ambiguous: string[] }[];
  rows: { tab: string; rowNumber: number; name: string; phones: string[]; course: string; day: string | null; price: number; category: SheetCategory;
    client: { code: string; name: string; by: string } | null; diffs: { field: string; sheet: unknown; system: unknown; gap?: number; note?: string }[]; notes: string[];
    system: { title?: string; agreed?: number; rep?: { name: string } | null } | null }[];
  missingFromSheet: { owner: { name: string } | null; ownerHasTab: boolean; client: string; clientCode: string; item: string; day: string; priceEgp: number }[];
  perRep: { tab: string; sheetMarker: { day: number | null; overlap: number; note: string | null }; systemSplit: number;
    staff: { id: string; name: string; firstTarget: number | null; scheme: string } | null; rows: number; rowsByRound: Record<string, number>; counts: Record<SheetCategory, number>;
    sheet: { byMarker: { bookings: number; amount: number }; byDate: { amount: number }; byFirstTarget: Record<string, number> };
    system: { bookings: number; amount: number; total: number; onScheme: boolean; splitDay: number } | null; difference: number | null; reasons: { kind: string; label: string; rows: number; weight: number }[] }[];
  unreadable: { tab: string; rowNumber: number; reason: string }[];
}

/** GET /admin/finance/revenue-breakdown — the paid payments' own EGP by type, by course (top 30), by month (twelve) and, for the asked month, by box. */
export interface RevenueBreakdown {
  month: string;
  byType: Record<'course' | 'bundle' | 'consultation' | 'certificate' | 'book' | 'carneh' | 'other', number>;
  byCourse: Array<{ id: string; title: string; online: number; manual: number; total: number }>;
  monthly: Array<{ month: string; online: number; manual: number }>;
  online: number;
  channels: Record<string, number>;
}

/** GET /admin/orders/page — one page of «الطلبات والمدفوعات» (rows shaped like GET /admin/orders), what the tab and the filters count, and the whole book's head figures. */
export interface OrdersPage {
  tab: 'review' | 'accepted' | 'failed';
  page: number;
  pageSize: number;
  rows: AR[];
  total: number;
  /** Amounts of the tab's rows under the filters, per currency (the screen converts at its rates). */
  totals: Record<'EGP' | 'SAR' | 'USD', number>;
  counts: Record<'review' | 'accepted' | 'failed', number>;
  stats: {
    total: number; paid: number; pending: number; failed: number; refunded: number;
    revenue: Record<'EGP' | 'SAR' | 'USD', number>;
    daily: Array<{ day: string } & Record<'EGP' | 'SAR' | 'USD', number>>;
    today: { day: string } & Record<'EGP' | 'SAR' | 'USD', number>;
    month: Record<'EGP' | 'SAR' | 'USD', number>;
  };
  facets: { staff: string[]; methods: string[] };
}

/** GET /admin/leads/segments — the audience a set of filters picks out: its size, its first rows, the two drop-downs' lists, and the leads in scope. */
export interface LeadSegment {
  total: number;
  /** The count stopped at 10,000: the audience is at least that big. */
  capped?: boolean;
  base: number;
  rows: Array<{ id: string; name: string; phone: string; status: string; source: string; score: number; createdAt: string }>;
  facets: { statuses: Array<{ value: string; count: number }>; sources: Array<{ value: string; count: number }> };
}

/** One page of expenses and the figures over all of them: how many match, what they add up to per currency, and the whole scope's amounts by category label. */
export interface ExpensesPage {
  rows: AR[];
  total: number;
  filteredTotals: Array<{ currency: string; amount: number }>;
  byCategory: Array<{ category: string; currency: string; amount: number }>;
}

/**
 * Staff-built tabs, per section. Kept structural rather than importing the
 * page's type: lib/ is below pages/ and must not depend upwards on it. The
 * page normalises what comes back regardless, so the shape here only has to be
 * honest about the transport.
 */
type SectionTabsWire = Record<string, Array<{
  id: string;
  label: string;
  source: string | null;
  sections: Record<string, boolean>;
}>>;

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

// ── Messaging channels ────────────────────────────────────────────────────────
type MessagingChannelKind = 'whatsapp' | 'messenger';
type MessagingChannelStatus = 'pending' | 'connected' | 'disconnected' | 'error';

export interface RegistrationItem {
  id: string;
  email: string | null;
  phone: string | null;
  name: string | null;
  created_at: string;
  /** 'محلي' (Egyptian mobile) | 'دولي' (kept its own country code) | null (no usable phone) */
  origin: 'محلي' | 'دولي' | null;
}

export interface MessagingChannel {
  id: string;
  kind: MessagingChannelKind;
  provider: 'meta' | 'green-api' | 'wapilot' | 'messenger';
  /** null = the company's own channel; otherwise the employee who owns it */
  owner_staff_id: string | null;
  ownerName?: string | null;
  label: string;
  display_number: string | null;
  status: MessagingChannelStatus;
  last_verified_at: string | null;
  last_error: string | null;
  is_default: 0 | 1;
  is_active: 0 | 1;
  daily_send_limit: number;
  sent_today: number;
  sent_today_date: string | null;
  isConnected: boolean;
  /** Whether credentials are stored — never what they are. */
  hasCredentials: boolean;
  /** The identifiers saved with them (not secrets), and the last four characters of the token, so an edit form is not blank. */
  credentialHints?: { metaPhoneId?: string; metaWabaId?: string; pageId?: string; instanceId?: string; instance?: string; secretTail?: string } | null;
}

export interface WapilotInstance {
  uniqueName: string;
  name: string;
  status: string;
  number: string | null;
  displayName: string | null;
  subscriptionStatus: string | null;
  /** A lapsed subscription stops delivery while the session still reports WORKING. */
  subscriptionEndsAt: string | null;
}

interface MessagingChannelInput {
  kind: MessagingChannelKind;
  provider: string;
  label: string;
  displayNumber?: string;
  credentials?: Record<string, string>;
  ownerStaffId?: string | null;
  dailySendLimit?: number;
  makeDefault?: boolean;
}

export interface WhatsappCampaign {
  id: string;
  name: string;
  message_template: string;
  channel_id: string | null;
  audience: 'leads' | 'subscribers' | 'all' | 'manual' | 'segment';
  audience_filter: Record<string, unknown>;
  throttle_per_minute: number;
  status: 'draft' | 'scheduled' | 'sending' | 'sent' | 'failed' | 'cancelled';
  scheduled_at: string | null;
  sent_at: string | null;
  recipient_count: number;
  sent_count: number;
  fail_count: number;
  skipped_count: number;
  /** WhatsApp's receipts and the customer writing back after the send. */
  delivered_count?: number;
  read_count?: number;
  replied_count?: number;
  template_name?: string | null;
  template_language?: string | null;
  variables?: string[];
  created_at: string;
}

interface WhatsappCampaignInput {
  name: string;
  messageTemplate: string;
  audience?: WhatsappCampaign['audience'];
  audienceFilter?: Record<string, unknown>;
  channelId?: string | null;
  throttlePerMinute?: number;
  scheduledAt?: string | null;
  // An approved Meta template; params fill its {{1}}, {{2}}… in order.
  templateName?: string | null;
  templateLanguage?: string | null;
  templateParams?: string[];
}

export interface WhatsappCampaignPreview {
  recipientCount: number;
  skippedCount: number;
  capReached: boolean;
  estimatedMinutes: number;
  samples: { name: string | null; phone: string; message: string }[];
  skipReasons: { name: string | null; phone: string; reason: string }[];
}

export interface WhatsappCampaignRecipient {
  id: string;
  subject_type: 'lead' | 'subscriber' | 'manual';
  phone: string;
  name: string | null;
  status: 'queued' | 'sent' | 'failed' | 'skipped';
  skip_reason: string | null;
  delivery_status: string | null;
  provider_status: string | null;
  last_error: string | null;
  delivered?: number | boolean | null;
  was_read?: number | boolean | null;
  replied?: number | boolean | null;
}

// ── Shared inbox ──────────────────────────────────────────────────────────────
export interface InboxConversation {
  lead_id: string | null;
  subscriber_id: string | null;
  name: string | null;
  phone: string | null;
  psid: string | null;
  last_at: string;
  last_message: string | null;
  last_direction: 'IN' | 'OUT';
  inbound_count: number;
  /** false once 24h have passed since the customer last wrote — Meta rejects plain text after that */
  messengerWindowOpen: boolean;
}

export interface ExtraRequestRow {
  id: string;
  subscriberId: string | null;
  subscriberName: string;
  subscriberPhone: string;
  clientCode: string | null;
  kind: 'carnet' | 'book' | 'attestation';
  title: string | null;
  amount: number;
  currency: string;
  status: string;
  date: string;
  method: string | null;
  takenBy: string | null;
  branch: string | null;
  note: string | null;
}

export interface InboxMessage {
  id: string;
  type: 'WHATSAPP' | 'MESSENGER' | string;
  direction: 'IN' | 'OUT';
  date: string;
  notes: string;
  staff_name: string | null;
  channel_label: string | null;
}

// ── Admin ─────────────────────────────────────────────────────────────────────
const A = true; // auth flag
const post = (path: string, body: unknown) => apiFetch<{ ok: boolean; id?: string; code?: string }>(path, { method: 'POST', body: JSON.stringify(body) }, A);
const patch = (path: string, body: unknown) => apiFetch<{ ok: boolean }>(path, { method: 'PATCH', body: JSON.stringify(body) }, A);
const del = (path: string) => apiFetch<{ ok: boolean }>(path, { method: 'DELETE' }, A);
const put = (path: string, body: unknown) => apiFetch<{ ok: boolean }>(path, { method: 'PUT', body: JSON.stringify(body) }, A);

type PulseFigures = {
  bookings: number; installments: number; moneyEgp: number; newLeads: number; contacts: number;
  calls: number; whatsapp: number; followUpsDue: number; followUpsOverdue: number;
};
/** A rep's own month, today, target and latest events — «إحصائياتي». */
export type SalesPulse = {
  today: string; monthStart: string; dayOfMonth: number; daysInMonth: number;
  month: PulseFigures; todayFigures: PulseFigures;
  target: { revenue: number; leads: number };
  streak: number;
  bestDay: { day: string; bookings: number; moneyEgp: number } | null;
  recent: Array<{ kind: 'booking' | 'installment' | 'lead'; id: string; at: string; day?: string; name: string; item?: string; amountEgp?: number }>;
};

/** One round of «جدول الدقي» — the schedule a rep can sell, never who sits in it. */
export type SalesScheduleRound = {
  id: string; code: string; branch: string; courseId: string; courseTitle: string; instructorId: string; instructorName: string; receptionName: string;
  dayOfWeek: string; timeSlot: string; room: string; startDate: string;
  /** 0 = not started yet; 1 or 2 = the lecture it is on. */
  lecture: number;
  nextSession: string | null;
};

/** A query string from the filters that are set; an empty one is left out. */
const queryOf = (query: Record<string, string | number>): string =>
  new URLSearchParams(Object.entries(query).filter(([, value]) => value !== '').map(([key, value]) => [key, String(value)])).toString();

/** Every row of a paged admin list (?limit/&offset), a page at a time until one comes back short. */
async function allPages(path: string, pageSize: number): Promise<AR[]> {
  const all: AR[] = [];
  for (let page = 0; page < 20; page++) {
    const rows = await apiFetch<AR[]>(`${path}?limit=${pageSize}&offset=${page * pageSize}`, {}, A);
    all.push(...rows);
    if (rows.length < pageSize) break;
  }
  return all;
}

/** A file sent as multipart: the browser sets the boundary itself, and a big file gets minutes, not the 15 seconds of a JSON request. */
async function uploadForm<T>(path: string, form: FormData, timeoutMs = 5 * 60_000): Promise<T> {
  const headers: Record<string, string> = {};
  const token = getToken();
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${API_BASE}${path}`, { method: 'PUT', body: form, headers, credentials: 'include', cache: 'no-store', signal: controller.signal });
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) sessionIsOver(path);
    if (!res.ok) throw new Error(res.status === 403 ? arabicRefusal(body.error) : (body.error || `HTTP ${res.status}`));
    return body as T;
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw new Error('الرفع أخد وقت طويل — جرّب تاني على نت أسرع أو بملف أصغر');
    throw error;
  } finally { clearTimeout(timer); }
}

export type CourseDocumentTier = 'FREE' | 'FIRST_PAYMENT' | 'EIGHTY_PERCENT';
export interface CourseDocument { tier: CourseDocumentTier; title: string; fileName: string; size: number; updatedAt: string }

export const mysqlAdmin = {
  // ── The three PDFs of a course, each opened by what the client has paid (api/routes/course-documents.js) ──
  listCourseDocuments: (courseId: string) => apiFetch<{ documents: CourseDocument[] }>(`/admin/courses/${encodeURIComponent(courseId)}/documents`, {}, A),
  uploadCourseDocument: (courseId: string, tier: CourseDocumentTier, file: File, title: string) => {
    const form = new FormData();
    form.append('title', title);
    form.append('pdf', file, file.name);
    return uploadForm<{ ok: boolean; document: CourseDocument }>(`/admin/courses/${encodeURIComponent(courseId)}/documents/${tier}`, form);
  },
  removeCourseDocument: (courseId: string, tier: CourseDocumentTier) => apiFetch<{ ok: boolean }>(`/admin/courses/${encodeURIComponent(courseId)}/documents/${tier}`, { method: 'DELETE' }, A),
  // ── Generic helpers (for ad-hoc admin endpoints) ──
  /**
   * A file the server writes row by row (api/lib/csvExport.js): the CSV text of the whole table or the days asked for. It throws — «تعذر التصدير» with the reason — when the server
   * refuses, when the download breaks half-way (the server ends it on an error) or when what came back is not a CSV file, so no screen can save an empty or short file as if it were whole.
   */
  adminDownloadCsv: async (path: string): Promise<string> => {
    const headers: Record<string, string> = {};
    const token = getToken();
    if (token) headers['Authorization'] = `Bearer ${token}`;
    let res: Response;
    try { res = await fetch(`${API_BASE}${path}`, { headers, credentials: 'include', cache: 'no-store' }); }
    catch { throw new Error('تعذر التصدير: لا يوجد اتصال بالخادم.'); }
    if (!res.ok) {
      const body = await res.json().catch(() => ({} as { error?: string }));
      throw new Error(`تعذر التصدير: ${res.status === 403 ? 'ليس لديك صلاحية على هذا التصدير' : (body.error || `HTTP ${res.status}`)}`);
    }
    if (!(res.headers.get('content-type') || '').toLowerCase().includes('text/csv')) throw new Error('تعذر التصدير: رد الخادم ليس ملف CSV.');
    try { return await res.text(); }
    catch { throw new Error('تعذر التصدير: انقطع التحميل قبل اكتمال الملف — لم يتم إنشاء ملف.'); }
  },
  adminGet: <T = AR>(path: string) => apiFetch<T>(path, {}, A),
  adminPost: <T = AR>(path: string, body: AR) => apiFetch<T>(path, { method: 'POST', body: JSON.stringify(body) }, A),
  adminPatch: <T = AR>(path: string, body: AR) => apiFetch<T>(path, { method: 'PATCH', body: JSON.stringify(body) }, A),
  adminPut: <T = AR>(path: string, body: unknown) => apiFetch<T>(path, { method: 'PUT', body: JSON.stringify(body) }, A),
  adminDelete: <T = AR>(path: string) => apiFetch<T>(path, { method: 'DELETE' }, A),
  // Managers only (api/routes/payment-corrections.js): void a payment with its
  // books, commissions and access, or correct it.
  voidPayment: (id: string, reason: string) =>
    apiFetch<AR>(`/admin/payments/${encodeURIComponent(id)}`, { method: 'DELETE', body: JSON.stringify({ reason }) }, A),
  correctPayment: (id: string, body: AR) =>
    apiFetch<AR & { mode?: string; id?: string }>(`/admin/payments/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) }, A),
  /** Is this operation number already on a payment of the institute? Asked by the payment dialog before it submits. */
  checkTransactionReference: (ref: string, exclude?: string) =>
    apiFetch<{ inUse: boolean; message?: string }>(`/admin/payments/transaction-reference?ref=${encodeURIComponent(ref)}${exclude ? `&exclude=${encodeURIComponent(exclude)}` : ''}`, {}, A),
  revokeCourseCompletion: (id: string, reason: string) =>
    apiFetch<AR>(`/admin/completions/${encodeURIComponent(id)}/revoke`, {
      method: 'POST', body: JSON.stringify({ reason }),
    }, A),
  reissueCourseCompletion: (id: string, reason: string) =>
    apiFetch<AR>(`/admin/completions/${encodeURIComponent(id)}/reissue`, {
      method: 'POST', body: JSON.stringify({ reason }),
    }, A),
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
  // ── List (read) ──
  listAllCourses:          (limit = 500)  => apiFetch<AR[]>(`/admin/courses?limit=${limit}`, {}, A),
  getOnlineUsers:          ()             => apiFetch<AR[]>('/admin/online-users', {}, A),
  listAllTherapists:       ()             => apiFetch<AR[]>('/admin/therapists', {}, A),
  listSubscribersPage:     (limit = 500, offset = 0, opts?: { q?: string; status?: string; branch?: string }) =>
    apiFetch<AR[]>(`/admin/subscribers?limit=${limit}&offset=${offset}${opts?.q ? `&q=${encodeURIComponent(opts.q)}` : ''}${opts?.status ? `&status=${encodeURIComponent(opts.status)}` : ''}${opts?.branch ? `&branch=${encodeURIComponent(opts.branch)}` : ''}`, {}, A),
  /** «عملائي» a page at a time, filtered and counted by the server (api/lib/staffClientsView.js). */
  staffClientsPage:        (query: string): Promise<{
    rows: AR[]; total: number; tabCounts: Record<string, number>;
    followCounts: { overdue: number; today: number; tomorrow: number };
    figures: { total: number; local: number; saudi: number; intl: number; today: number; week: number; month: number; remaining: number; unassigned: number };
  }> => apiFetch(`/staff/subscribers?paged=1&${query}`, {}, A),
  /** «عملاء الدقي» a page at a time, filtered and counted by the server (api/routes/admin/dokkiclients.js). */
  dokkiClientsPage:        (query: string): Promise<{
    rows: AR[]; total: number; tabCounts: Record<string, number>;
    followCounts: { overdue: number; today: number; tomorrow: number };
    figures: { total: number; local: number; saudi: number; intl: number; today: number; week: number; month: number; remaining: number; unassigned: number; active?: number; finished?: number; paused?: number };
    /** How many of the matching clients nobody holds, and how many each person holds (the old-data distribution panel). */
    unassignedMatching?: number; assignedCounts?: Record<string, number>;
  }> => apiFetch(`/admin/dokki/clients?${query}`, {}, A),
  listLeadsPage:           (limit = 500, offset = 0, opts?: { q?: string; status?: string }) =>
    apiFetch<AR[]>(`/admin/leads?limit=${limit}&offset=${offset}${opts?.q ? `&q=${encodeURIComponent(opts.q)}` : ''}${opts?.status ? `&status=${encodeURIComponent(opts.status)}` : ''}`, {}, A),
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
  listAllLeads:            (pageSize = 5000, maxRows = 50000): Promise<AR[]> =>
    fetchAllPages(offset => `/admin/leads?limit=${pageSize}&offset=${offset}`, pageSize, maxRows),
  // A few leads by id, in the list's own shape — what a payment or a single
  // edit changed — instead of downloading the whole table again.
  listLeadsByIds:          (ids: string[]): Promise<AR[]> =>
    apiFetch(`/admin/leads?limit=100&ids=${ids.slice(0, 100).map(encodeURIComponent).join(',')}`, {}, A),
  // Server-side pipeline/KPI aggregates — the whole leads table summarised in one
  // query, so the CRM shows correct counts without loading every row.
  // Revenue from the books (payments.amount_egp, refunds netted) — the overview
  // used to add up the 500 newest orders in the browser.
  getOverviewRevenue:      (): Promise<{ totalEgp: number; monthEgp: number; todayEgp: number; payments: number; asOf: string }> =>
    apiFetch(`/admin/overview/revenue`, {}, A),
  // «نظرة عامة»'s top board: today against yesterday and last week, the alerts, who is in now (api/lib/overviewBoard.js).
  getOverviewBoard:        () => apiFetch<import('../pages/dashboard/tabs/overview/boardFigures').OverviewBoardData>(`/admin/overview/board`, {}, A),
  // «تقارير الإدارة» on the overview page: what each employee did, and each branch's money (api/lib/managementReports.js). `query` is managementFigures.periodQuery.
  getManagementEmployees:  (query: string) => apiFetch<import('../pages/dashboard/tabs/overview/managementFigures').EmployeeReport>(`/admin/reports/management/employees?${query}`, {}, A),
  getManagementBranches:   (query: string) => apiFetch<import('../pages/dashboard/tabs/overview/managementFigures').BranchReport>(`/admin/reports/management/branches?${query}`, {}, A),
  // What the accounts overview draws (api/routes/finance-payments-register.js): revenue by type, course, month and box, summed by the database.
  // The orders desk, a page of it and its counts from the database (api/routes/orders-page.js).
  getOrdersPage:           (query: URLSearchParams): Promise<OrdersPage> => apiFetch(`/admin/orders/page?${query.toString()}`, {}, A),
  getLeadSegment:          (filters: { status: string; source: string; minScore: number; daysNew: number; q: string; pageSize: number }): Promise<LeadSegment> =>
    apiFetch(`/admin/leads/segments?${new URLSearchParams({ status: filters.status, source: filters.source, minScore: String(filters.minScore), daysNew: String(filters.daysNew), q: filters.q, pageSize: String(filters.pageSize) })}`, {}, A),
  getRevenueBreakdown:     (month: string, branch?: string): Promise<RevenueBreakdown> =>
    apiFetch(`/admin/finance/revenue-breakdown?month=${encodeURIComponent(month)}${branch ? `&branch=${encodeURIComponent(branch.toUpperCase())}` : ''}`, {}, A),
  getLeadStats:            (): Promise<{ total: number; byStatus: Record<string, number>; assigned: number; unassigned: number; totalDealValue: number; byOwner: Record<string, { total: number; converted: number; avgScore: number; comms: Record<string, number> }>; bySource: Record<string, number>; byMonth: Record<string, { total: number; converted: number }>; avgScore: number; totalCommunications: number; createdToday: number; collectionHolders?: Array<{ id: string; name: string; count: number }>; scoreBands?: { high: number; mid: number; low: number } }> =>
    apiFetch(`/admin/leads/stats`, {}, A),
  // Each rep's clients' collected payments in a month, in EGP — what «أداء المبيعات» used to sum out of the clients
  // it had loaded with their payments.
  getRepRevenue:           (month: string): Promise<{ month: string; byStaff: Record<string, number> }> =>
    apiFetch(`/admin/leads/rep-revenue?month=${encodeURIComponent(month)}`, {}, A),
  // The header bell's count: open leads followed up today or overdue, in the
  // caller's own scope — instead of the 500 newest leads to count them from.
  getDueFollowups:         (): Promise<{ due: number; overdue: number; today: number }> =>
    apiFetch(`/admin/leads/followups-due`, {}, A),
  // The CRM workspace panels — reminders, weekly scorecard, redistribution
  // suggestions — in one request. Each of them used to filter the full leads
  // array in the browser, which is what forced all 26k rows down the wire.
  // Per-rep lead counts for a date range, so the staff scoreboard does not need
  // the table to count rows per person.
  // «إحصائياتي» for the signed-in rep (api/lib/salesPulse.js).
  getMyPulse: () => apiFetch<SalesPulse>('/admin/crm/my-pulse', {}, A),
  getStaffLeadPerformance: (from?: string | null): Promise<StaffLeadPerformance> =>
    apiFetch(`/admin/leads/staff-performance${from ? `?from=${encodeURIComponent(from)}` : ''}`, {}, A),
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
  getSalesTeamPerformance: (): Promise<SalesTeamPerformance> => apiFetch('/admin/reports/sales-performance', {}, A),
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
  // parts: 'reminders' (the follow-ups, the two queues, the completion rate) or 'ops' (the weekly scorecard, the redistribution suggestions, the open load per rep); each screen asks for its own half.
  getCrmInsights:          (idleDays = 14, parts?: 'reminders' | 'ops'): Promise<CrmInsights> =>
    apiFetch(`/admin/leads/crm-insights?idleDays=${idleDays}${parts ? `&parts=${parts}` : ''}`, {}, A),
  assignSubscriberCollection: (subId: string, collectionId: string | null, collectionName: string | null) =>
    apiFetch<AR>(`/admin/subscribers/${subId}/assign-collection`, { method: 'PUT', body: JSON.stringify({ collectionId, collectionName }) }, A),
  bulkAssignCollection: () =>
    apiFetch<{ ok: boolean; assigned: number; staffCount: number; staff: string[] }>('/admin/bulk-assign-collection', { method: 'POST', body: '{}' }, A),
  getClientByCode:         (code: string) => apiFetch<{ type: 'subscriber' | 'lead'; data: AR }>(`/staff/client/${encodeURIComponent(code)}`, {}, A),
  getCustomerTimeline:     (subscriberId: string) => apiFetch<AR[]>(`/staff/subscribers/${encodeURIComponent(subscriberId)}/timeline`, {}, A),
  enrollmentWelcome:       (payload: { email: string; name: string; courseTitle: string; branch: string; courseIds: string[]; phone?: string }) =>
    apiFetch<{ ok: boolean; newAccount: boolean }>('/staff/enrollment-welcome', { method: 'POST', body: JSON.stringify(payload) }, A),
  updateMyProfile:         (data: { name?: string; phone?: string; image?: string | null }) => apiFetch<AR>('/staff/me', { method: 'PATCH', body: JSON.stringify(data) }, A),
  requestMyEmailChange:    (newEmail: string, currentPassword: string) => apiFetch<{ ok: boolean; sentTo: string }>('/staff/me/email/request', { method: 'POST', body: JSON.stringify({ newEmail, currentPassword }) }, A),
  confirmMyEmailChange:    (newEmail: string, code: string) => apiFetch<{ ok: boolean; email: string }>('/staff/me/email/confirm', { method: 'POST', body: JSON.stringify({ newEmail, code }) }, A),
  setMyPhoto:              (dataUrl: string) => apiFetch<{ ok: boolean; image: string }>('/staff/me/photo', { method: 'POST', body: JSON.stringify({ dataUrl }) }, A),
  removeMyPhoto:           () => apiFetch<{ ok: boolean }>('/staff/me/photo', { method: 'POST', body: JSON.stringify({ remove: true }) }, A),
  getMyPreferences:        ()             => apiFetch<{ waNumber?: string; waTemplates?: { id: string; title: string; body: string }[]; customTags?: string[] }>('/staff/me/preferences', {}, A),
  saveMyPreferences:       (data: { waNumber?: string; waTemplates?: { id: string; title: string; body: string }[]; customTags?: string[] }) => apiFetch<AR>('/staff/me/preferences', { method: 'PUT', body: JSON.stringify(data) }, A),
  // ── Messaging channels: who a message is sent from ────────────────────────
  // Credentials go up but never come back down — the API returns hasCredentials,
  // never the values, so a compromised admin session cannot read a rep's token.
  listMessagingChannels:   (kind?: MessagingChannelKind) =>
    apiFetch<MessagingChannel[]>(`/admin/messaging/channels${kind ? `?kind=${kind}` : ''}`, {}, A),
  createMessagingChannel:  (data: MessagingChannelInput) =>
    apiFetch<MessagingChannel>('/admin/messaging/channels', { method: 'POST', body: JSON.stringify(data) }, A),
  updateMessagingChannel:  (id: string, data: Partial<MessagingChannelInput> & { isActive?: boolean; mergeCredentials?: boolean }) =>
    apiFetch<MessagingChannel>(`/admin/messaging/channels/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(data) }, A),
  setDefaultMessagingChannel: (id: string) =>
    apiFetch<MessagingChannel>(`/admin/messaging/channels/${encodeURIComponent(id)}/default`, { method: 'POST' }, A),
  deleteMessagingChannel:  (id: string) =>
    apiFetch<AR>(`/admin/messaging/channels/${encodeURIComponent(id)}`, { method: 'DELETE' }, A),
  listWapilotInstances:    (apiKey: string) =>
    apiFetch<{ ok: boolean; instances: WapilotInstance[] }>("/admin/messaging/wapilot/instances", { method: "POST", body: JSON.stringify({ apiKey }) }, A),
  testMessagingChannel:    (id: string, to?: string, message?: string) =>
    apiFetch<{ ok: boolean; messageId?: string }>(`/messaging/channels/${encodeURIComponent(id)}/test`, { method: 'POST', body: JSON.stringify({ to, message }) }, A),

  getMyWhatsappChannel:    ()             => apiFetch<MessagingChannel | null>('/staff/me/whatsapp-channel', {}, A),
  saveMyWhatsappChannel:   (data: { provider?: string; label?: string; displayNumber?: string; credentials: Record<string, string>; mergeCredentials?: boolean }) =>
    apiFetch<MessagingChannel>('/staff/me/whatsapp-channel', { method: 'PUT', body: JSON.stringify(data) }, A),
  deleteMyWhatsappChannel: ()             => apiFetch<AR>('/staff/me/whatsapp-channel', { method: 'DELETE' }, A),

  // ── التسجيلات (self-registered, not yet a lead or an online client) ──────
  listRegistrations:       ()             => apiFetch<RegistrationItem[]>('/admin/registrations', {}, A),
  convertRegistrationToOnline: (userId: string, branch?: string) =>
    apiFetch<{ ok: boolean; subscriberId: string }>(`/admin/registrations/${encodeURIComponent(userId)}/convert-online`, { method: 'POST', body: JSON.stringify({ branch }) }, A),
  convertRegistrationToLead: (userId: string, branch?: string) =>
    apiFetch<{ ok: boolean; leadId: string }>(`/admin/registrations/${encodeURIComponent(userId)}/convert-lead`, { method: 'POST', body: JSON.stringify({ branch }) }, A),
  deleteRegistration: (userId: string) =>
    apiFetch<AR>(`/admin/registrations/${encodeURIComponent(userId)}`, { method: 'DELETE' }, A),

  // ── WhatsApp campaigns ────────────────────────────────────────────────────
  listWhatsappCampaigns:   ()             => apiFetch<WhatsappCampaign[]>('/admin/whatsapp-campaigns', {}, A),
  createWhatsappCampaign:  (data: WhatsappCampaignInput) =>
    apiFetch<WhatsappCampaign>('/admin/whatsapp-campaigns', { method: 'POST', body: JSON.stringify(data) }, A),
  deleteWhatsappCampaign:  (id: string) =>
    apiFetch<AR>(`/admin/whatsapp-campaigns/${encodeURIComponent(id)}`, { method: 'DELETE' }, A),
  previewWhatsappCampaign: (id: string) =>
    apiFetch<WhatsappCampaignPreview>(`/admin/whatsapp-campaigns/${encodeURIComponent(id)}/preview`, { method: 'POST' }, A),
  sendWhatsappCampaign:    (id: string) =>
    apiFetch<{ ok: boolean; queued: number; total?: number; skipped: number; estimatedMinutes: number; scheduled: boolean; startsAt: string | null }>(`/admin/whatsapp-campaigns/${encodeURIComponent(id)}/send`, { method: 'POST' }, A),
  cancelWhatsappCampaign:  (id: string) =>
    apiFetch<{ ok: boolean; stopped: number }>(`/admin/whatsapp-campaigns/${encodeURIComponent(id)}/cancel`, { method: 'POST' }, A),
  whatsappCampaignRecipients: (id: string) =>
    apiFetch<WhatsappCampaignRecipient[]>(`/admin/whatsapp-campaigns/${encodeURIComponent(id)}/recipients`, {}, A),

  replyInThread:           (data: { leadId?: string; subscriberId?: string; message: string; via?: "whatsapp" | "messenger" }) =>
    apiFetch<{ ok: boolean; id: string; channelId: string | null }>("/admin/messaging/inbox/reply", { method: "POST", body: JSON.stringify(data) }, A),
  listAllStaff:            ()             => apiFetch<AR[]>('/admin/staff', {}, A),
  listAllConsultations:    (limit = 500)  => apiFetch<AR[]>(`/admin/consultations?limit=${limit}`, {}, A),
  listAllExpenses:         ()             => apiFetch<AR[]>('/admin/expenses', {}, A),
  // The expenses screen, a page at a time, with the figures the database adds up over the whole scope (api/routes/admin-operations.js).
  getExpensesPage:         (query: { limit?: number; offset?: number; category?: string; from?: string; to?: string; branch?: string }): Promise<ExpensesPage> => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== '' && value !== 'all') params.set(key, String(value));
    return apiFetch<ExpensesPage>(`/admin/expenses/page?${params}`, {}, A);
  },
  listActivityLogs:        (limit = 200)  => apiFetch<AR[]>(`/admin/activity-logs?limit=${limit}`, {}, A),
  listAllOrders:           (limit = 500)  => apiFetch<AR[]>(`/admin/orders?limit=${limit}`, {}, A),
  runAbandonedCheckout:    (hours = 24, limit = 100) => apiFetch<{ ok: boolean; scanned: number; sent: number; failed: number; skipped: number }>('/admin/automation/abandoned-checkout/run', { method: 'POST', body: JSON.stringify({ hours, limit }) }, A),
  smartRouteLeads:         (mode: 'all' | 'unassigned' = 'unassigned', limit = 100) => apiFetch<{ ok: boolean; assigned: number; reps: number }>('/admin/crm/leads/smart-route', { method: 'POST', body: JSON.stringify({ mode, limit }) }, A),
  getPushPublicKey:        ()              => apiFetch<{ ok: boolean; enabled: boolean; publicKey: string | null }>('/push/vapid-public-key'),
  saveDokkiClassroom:      (body: AR)       => post('/admin/dokki/classrooms', body),
  bookDokkiClassroom:      (body: AR)       => post('/admin/dokki/classrooms/book', body),
  checkinDokkiStudent:     (code: string)   => post('/admin/dokki/checkins', { code }),
  saveDokkiInventoryItem:  (body: AR)       => post('/admin/dokki/inventory/items', body),
  postDokkiInventoryTransaction: (body: AR) => post('/admin/dokki/inventory/transactions', body),
  getSubscriberLoyalty:    (id: string)     => apiFetch<AR>(`/admin/subscribers/${encodeURIComponent(id)}/loyalty`, {}, A),
  awardSubscriberLoyalty:  (id: string, points: number, reason: string) => apiFetch<{ ok: boolean; balance: number }>(`/admin/subscribers/${encodeURIComponent(id)}/loyalty/award`, { method: 'POST', body: JSON.stringify({ points, reason }) }, A),
  redeemSubscriberLoyalty: (id: string, points: number, reason: string) => apiFetch<{ ok: boolean; balance: number }>(`/admin/subscribers/${encodeURIComponent(id)}/loyalty/redeem`, { method: 'POST', body: JSON.stringify({ points, reason }) }, A),
  listAllDaqqiRounds:      (finished?: number) => apiFetch<AR[]>(finished === undefined ? '/admin/daqqi-rounds' : `/admin/daqqi-rounds?finished=${finished}`, {}, A),
  // The open rounds a booking can seat a client in, for whoever records the booking.
  listDaqqiRoundsForBooking: (branch: string) => apiFetch<AR[]>(`/admin/daqqi-rounds/for-booking?branch=${encodeURIComponent(branch)}`, {}, A),
  // «جدول الدقي» for the sales team: rounds not started or on lecture 1–2, no attendees.
  listDaqqiSalesSchedule: () => apiFetch<SalesScheduleRound[]>('/admin/daqqi-rounds/sales-schedule', {}, A),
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
  listAllContactMessages:  ()             => apiFetch<AR[]>('/admin/contact-messages', {}, A),
  listAllCertificateRequests: (limit = 3000) => apiFetch<AR[]>(`/admin/certificate-requests?limit=${limit}`, {}, A),
  // Carnets, books and extra attestations a client paid for («طلبات إضافية»).
  listExtraRequests: (limit = 2000) => apiFetch<ExtraRequestRow[]>(`/admin/extra-requests?limit=${limit}`, {}, A),
  /** «زر تعديل للشهادات» — the name, type, course, money, box and notes of one request. */
  updateCertificateDetails: (id: string, body: AR) => put(`/admin/certificate-requests/${encodeURIComponent(id)}/details`, body),
  updateCertificateRequest: (id: string | number, status: string, notes?: string) =>
    patch(`/admin/certificate-requests/${id}`, { status, notes }),
  deleteCertificateRequest: (id: string | number) => del(`/admin/certificate-requests/${id}`),
  getFinancialPnl: (from: string, to: string, branch?: string) =>
    apiFetch<{ from: string; to: string; branch: string | null; branchId: string | null; totalRevenue: number; totalExpenses: number; netProfit: number; margin: number }>(
      `/admin/financial/pnl?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}${branch ? `&branch=${encodeURIComponent(branch)}` : ''}`,
      {},
      A,
    ),
  getFinancialBalanceSheet: (asOf: string) =>
    apiFetch<{
      asOf: string;
      branch: string | null;
      assets: { cashAndEquivalents: number; totalRevenue: number; totalAssets: number };
      liabilities: { outstandingReceivables: number; totalLiabilities: number };
      equity: { retainedEarnings: number; contributedEquity: number; totalEquity: number };
      summary: { totalRevenue: number; totalExpenses: number; totalRefunds: number; netPosition: number; ledgerImbalance: number };
    }>(`/admin/financial/balance-sheet?asOf=${encodeURIComponent(asOf)}`, {}, A),
  getFinancialCashFlow: (from: string, to: string) =>
    apiFetch<{
      period: { from: string; to: string };
      branch: string | null;
      operating: { inflows: number; outflows: number; refunds: number; netOperatingCashFlow: number };
      monthly: Array<{ month: string; revenue: number; refunds: number; expenses: number; netCashFlow: number }>;
    }>(`/admin/financial/cash-flow?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, {}, A),
  listAllAutomationWorkflows: ()          => apiFetch<AR[]>('/admin/automation-workflows', {}, A),
  getSettings:             ()             => apiFetch<AR>('/admin/settings', {}, A),
  /** «اسأل AI»: the assistant that reads the system through functions on the server (api/routes/admin-ai-agent.js). */
  askAdminAi: (body: { messages: Array<{ role: 'user' | 'assistant'; content: string }> }) =>
    apiFetch<{ text: string; toolsUsed?: string[] }>('/admin/ai/ask', { method: 'POST', body: JSON.stringify(body) }, A),
  generateAdminAi: (body: { systemPrompt?: string; messages: Array<{ role: 'user' | 'assistant'; content: string }>; maxTokens?: number }) =>
    apiFetch<{ text: string }>('/admin/ai/generate', { method: 'POST', body: JSON.stringify(body) }, A).catch((error: unknown) => {
      // A POST is not asked again, so the page's own wait running out is the end of it: said as a sentence, not as «signal is aborted».
      if (error instanceof DOMException && error.name === 'AbortError') throw new Error('الذكاء الاصطناعي اتأخر في الرد أكتر من اللازم — اطلب نص أقصر أو قسّم الطلب لأجزاء وجرّب تاني');
      throw error;
    }),
  // The admin route needs manage_content, which no role holds, so a staff
  // account gets 403 and would otherwise run with no content at all. The public
  // route returns the same object to anonymous callers, so this loses nothing —
  // and a caller that already knows it is not an admin goes there directly
  // rather than collecting the 403 first.
  getContent:              async (admin = true) => {
    // Once the admin route has refused this account (a 403 on 75% of its calls in the production log), the public one is asked directly.
    if (!admin || adminContentRefused) return apiFetch<AR>('/content');
    try {
      return await apiFetch<AR>('/admin/content', {}, A);
    } catch (error) {
      if (error instanceof Error && /permission|403/i.test(error.message)) adminContentRefused = true;
      return await apiFetch<AR>('/content');
    }
  },
  getDiscounts:            ()             => apiFetch<AR[]>('/admin/discounts', {}, A),
  getPayments:             async (startDate?: string, endDate?: string, maxRows = 50000, branch?: string) => {
    const all: AR[] = [];
    const pageSize = 5000;
    while (all.length < maxRows) {
      const p = new URLSearchParams({ limit: String(pageSize), offset: String(all.length) });
      if (startDate) p.set('startDate', startDate);
      if (endDate)   p.set('endDate', endDate);
      if (branch)    p.set('branch', branch);
      const page = await apiFetch<AR[]>(`/admin/payments?${p}`, {}, A);
      all.push(...page);
      if (page.length < pageSize) break;
    }
    return all.slice(0, maxRows);
  },

  // ── Courses ──
  saveCourse:    (o: AR) => post('/admin/courses', o),
  deleteCourse:  (id: string) => del(`/admin/courses/${id}`),

  // ── Bundles ──
  listAllBundles: (limit = 200) => apiFetch<AR[]>(`/admin/bundles?limit=${limit}`, {}, A),
  saveBundle:    (o: AR) => post('/admin/bundles', o),
  deleteBundle:  (id: string) => del(`/admin/bundles/${id}`),

  // ── Therapists ──
  saveTherapist:   (o: AR) => post('/admin/therapists', o),
  deleteTherapist: (id: string) => del(`/admin/therapists/${id}`),

  // ── Testimonials ──
  saveTestimonial:   (o: AR) => post('/admin/testimonials', o),
  deleteTestimonial: (id: string | number) => del(`/admin/testimonials/${id}`),

  // ── Subscribers ──
  saveSubscriber:   (o: AR) => post('/admin/subscribers', o),
  deleteSubscriber: (id: string) => del(`/admin/subscribers/${id}`),
  convertSubscriberToLead: (id: string) =>
    apiFetch<{ ok: boolean; leadId: string; subscriberId: string }>(
      `/admin/subscribers/${encodeURIComponent(id)}/convert-to-lead`,
      { method: 'POST', body: '{}' },
      A
    ),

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
  listHrJobs:       ()             => apiFetch<AR[]>('/admin/hr/jobs', {}, A),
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
  createHrApplicant: (jobId: string, o: AR) => post(`/admin/hr/jobs/${encodeURIComponent(jobId)}/applicants`, o),

  // ── Sales targets (per-staff, per-month — single source of truth) ──
  listSalesTargets: (period?: string) => apiFetch<AR[]>(`/admin/sales-targets${period ? `?period=${encodeURIComponent(period)}` : ''}`, {}, A),
  saveSalesTarget:  (o: AR) => post('/admin/sales-targets', o),

  // ── Lectures ──
  saveLecture:   (o: AR) => post('/admin/lectures', o),
  deleteLecture: (id: string) => del(`/admin/lectures/${id}`),

  // ── Chapters ──
  saveChapter:   (o: AR) => post('/admin/chapters', o),
  deleteChapter: (id: string) => del(`/admin/chapters/${id}`),

  updateConsultationStatus:  (id: string, status: string, notes?: string, link?: string) =>
    patch(`/admin/consultations/${id}`, { status, notes, meeting_link: link }),
  // Any of the three, alone: the desk changes a booking's status, its notes or its session link independently.
  updateConsultation: (id: string, fields: { status?: string; notes?: string; meeting_link?: string | null }) =>
    patch(`/admin/consultations/${id}`, fields),
  deleteConsultation: (id: string) => del(`/admin/consultations/${id}`),

  // Staff-created refund. The route has existed since refunds were built but
  // nothing in the admin ever called it, so a refund could only ever start from
  // the customer's side.
  createRefundByAdmin: (payload: {
    subscriber_id: string; payment_id?: string | null; amount: number;
    currency: string; reason: string; refund_method: string;
    /** The course it is for: a course id, or 'bundle:<id>'. */
    course_item?: string | null;
  }) => post('/admin/refund-requests/by-admin', payload as unknown as AR),

  // ── Orders ──
  updateOrderStatus: (id: string, status: string, reason?: string) => patch(`/admin/orders/${id}`, { status, ...(reason ? { reason } : {}) }),
  deleteOrder:       (id: string) => del(`/admin/orders/${id}`),

  // ── Subscriber Payments (payments table) ──
  // The employee the owner named in the payment dialog (lib/paymentAttribution.ts).
  saveSubscriberPayment: (subscriber_id: string, payment: AR) => {
    const staffId = takePaymentAttribution();
    const photos = takePendingPhotos();
    return post('/admin/subscriber-payments', {
      subscriber_id,
      payment: { ...payment, ...(staffId && !payment.staffId ? { staffId } : {}), ...(photos ? { photos } : {}) },
    }).then(answer => { noteReceipt(answer); return answer; });
  },
  saveLeadPayment: (lead_id: string, payment: AR, subscriber?: { email?: string; nationalId?: string }) => {
    const staffId = takePaymentAttribution();
    const photos = takePendingPhotos();
    if (staffId && !payment.staffId) payment = { ...payment, staffId };
    if (photos) payment = { ...payment, photos };
    return (
    apiFetch<{
      ok: boolean;
      id: string;
      subscriberId: string;
      subscriberCreated: boolean;
      status: string;
      approvalRequired?: boolean;
    }>(
      '/admin/subscriber-payments',
      { method: 'POST', body: JSON.stringify({ lead_id, payment, subscriber }) },
      A,
    ).then(answer => { noteReceipt(answer); return answer; }));
  },
  // paymentMethod is only needed when settling a payment that was stored
  // without one — the API refuses to mark money received without saying how it
  // arrived, and nothing else can edit a stored method.
  updatePaymentStatus: (id: string, status: 'paid' | 'failed' | 'pending', reviewNote?: string, paymentMethod?: string, transfer?: { transferId: string } | { transferIds: string[] }) =>
    apiFetch<{ ok: boolean; id: string; status: string }>(
      `/admin/payments/${encodeURIComponent(id)}/status`,
      { method: 'PATCH', body: JSON.stringify({ status, reviewNote, paymentMethod, ...(transfer ? { transfer } : {}) }) },
      A,
    ),
  // ── Credentials (admin reset) ──
  updateSubscriberCredentials: (subscriberId: string, currentEmail: string, opts: { newEmail?: string; newPassword?: string }) =>
    apiFetch<{ ok: boolean }>(`/admin/subscribers/${subscriberId}/credentials`, { method: 'PUT', body: JSON.stringify({ currentEmail, ...opts }) }, A),
  getSubscriberPassword: (subscriberId: string) =>
    apiFetch<{ plain_password: string | null }>(`/admin/subscribers/${subscriberId}/password`, {}, A),

  updateEnrollmentAccess: (subscriber_id: string, course_id: string, access_level: 'full' | 'limited', lecture_limit?: number) =>
    post('/admin/enrollments', { subscriber_id, course_id, bundle_id: null, access_level, lecture_limit }),

  // ── Expenses ──
  saveExpense:   (o: AR) => post('/admin/expenses', o),
  updateExpense: (o: AR) => patch(`/admin/expenses/${o.id}`, o),
  deleteExpense: (id: string) => del(`/admin/expenses/${id}`),

  // ── Daqqi Rounds ──
  saveDaqqiRound:   (o: AR) => post('/admin/daqqi-rounds', o),
  deleteDaqqiRound: (id: string) => del(`/admin/daqqi-rounds/${id}`),
  /** «تسكين»: seats one client in a round — one row, not the whole round posted back. */
  addDaqqiAttendee: (roundId: string, subscriberId: string) =>
    post(`/admin/daqqi-rounds/${encodeURIComponent(roundId)}/attendees`, { subscriberId }),
  removeDaqqiAttendee: (roundId: string, subscriberId: string) =>
    del(`/admin/daqqi-rounds/${encodeURIComponent(roundId)}/attendees/${encodeURIComponent(subscriberId)}`),
  transferDaqqiAttendee: (data: { subscriberId: string; fromRoundId: string; toRoundId: string }) =>
    post('/admin/daqqi-rounds/transfer-attendee', data),

  // ── Join-Us applications ──
  updateJoinUs: (id: string, status: string, notes?: string) => patch(`/admin/join-us/${id}`, { status, notes }),
  deleteJoinUs: (id: string) => del(`/admin/join-us/${id}`),

  // ── Contact Messages ──
  updateContactMessage: (id: string, status: string, adminNote?: string) => patch(`/admin/contact-messages/${id}`, { status, adminNote }),
  deleteContactMessage: (id: string) => del(`/admin/contact-messages/${id}`),

  // ── Community ──
  saveCommunityPost:          (o: AR) => post('/admin/community/posts', o),
  deleteCommunityPost:        (id: string) => del(`/admin/community/posts/${id}`),
  saveCommunityLibraryItem:   (o: AR) => post('/admin/community/library', o),
  deleteCommunityLibraryItem: (id: string) => del(`/admin/community/library/${id}`),
  saveCommunityVideo:         (o: AR) => post('/admin/community/videos', o),
  deleteCommunityVideo:       (id: string) => del(`/admin/community/videos/${id}`),
  saveCommunityEvent:         (o: AR) => post('/admin/community/events', o),
  deleteCommunityEvent:       (id: string) => del(`/admin/community/events/${id}`),

  // ── Quizzes ──
  saveQuiz:   (o: AR) => post('/admin/quizzes', o),
  deleteQuiz: (id: string) => del(`/admin/quizzes/${id}`),

  // ── Live Streams ──
  // the answer carries the link the system made when the live was saved with none (api/routes/core/catalog.js)
  saveLiveStream:   (o: AR) => apiFetch<{ ok: boolean; id?: string; streamUrl?: string; systemMade?: boolean }>('/admin/live-streams', { method: 'POST', body: JSON.stringify(o) }, A),
  getRoomMaker:     () => apiFetch<{ configured: boolean; provider: 'zoom' | 'google_meet' | null }>('/admin/live-streams/room-maker', {}, A),
  deleteLiveStream: (id: string) => del(`/admin/live-streams/${id}`),

  // ── Automation Workflows ──
  saveAutomationWorkflow:   (o: AR) => post('/admin/automation-workflows', o),
  deleteAutomationWorkflow: (id: string) => del(`/admin/automation-workflows/${id}`),

  // ── Inbox ──
  saveInboxConversation:   (o: AR) => post('/admin/inbox', o),
  deleteInboxConversation: (id: string) => del(`/admin/inbox/${id}`),

  // ── Settings / Content / Discounts / Notifications ──
  saveSettings:      (data: AR) => put('/admin/settings', data),
  saveContent:       (data: AR) => put('/admin/content', data),
  // Partial update. PUT is refused when the payload would drop existing keys,
  // so anything short of the complete document has to come through here.
  patchContent:      (data: AR) => apiFetch<{ ok: boolean }>('/admin/content', { method: 'PATCH', body: JSON.stringify(data) }, true),
  saveDiscounts:     (data: unknown[]) => put('/admin/discounts', data),
  saveNotifications: (data: unknown[]) => put('/admin/notification-settings', data),
  getNotificationSettings: () => apiFetch<AR[]>('/admin/notification-settings', {}, A),

  // ── Payment Proofs ──
  /** A page of receipts, the open ones first; or one client's (subscriberId). */
  listPaymentProofs: (opts: { status?: 'PENDING' | 'APPROVED' | 'REJECTED'; branch?: string; subscriberId?: string; limit?: number; offset?: number } = {}) => {
    const params = new URLSearchParams();
    if (opts.status) params.set('status', opts.status);
    if (opts.branch) params.set('branch', opts.branch);
    if (opts.subscriberId) params.set('subscriber_id', opts.subscriberId);
    if (opts.limit) params.set('limit', String(opts.limit));
    if (opts.offset) params.set('offset', String(opts.offset));
    const query = params.toString();
    return apiFetch<AR[]>(`/admin/payment-proofs${query ? `?${query}` : ''}`, {}, A);
  },
  /** How many receipts in each state, over all of them in reach. */
  countPaymentProofs: (branch?: string) =>
    apiFetch<{ count: number; byStatus: Record<string, number> }>(`/admin/payment-proofs?countOnly=1${branch ? `&branch=${encodeURIComponent(branch)}` : ''}`, {}, A),
  getPaymentProofImage: (id: string, branch?: string) =>
    apiFetch<{ image: string | null; url?: string | null }>(`/admin/payment-proofs/${id}/image${branch ? `?branch=${encodeURIComponent(branch)}` : ''}`, {}, A),
  reviewPaymentProof: (id: string, action: 'approve' | 'reject', reviewer_note?: string, branch?: string) =>
    apiFetch<{ ok: boolean; status: string; pendingSecondApproval?: boolean; review_due_at?: string }>(`/admin/payment-proofs/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ action, reviewer_note, branch }),
    }, A),

  // ── Atomic client-code counter ──
  issueClientCode: () => apiFetch<{ ok: boolean; code: string }>('/admin/client-code', { method: 'POST', body: '{}' }, A),
  /** Move the unassigned live pool (optionally only leads created before a date) into "محلي قديم". */
  moveLeadsToArchive: (options: { createdBefore?: string; dryRun?: boolean } = {}) =>
    apiFetch<{ ok: boolean; matched?: number; moved?: number }>(
      '/admin/leads/move-to-archive', { method: 'POST', body: JSON.stringify(options) }, A
    ),
  /** Assign codes from the MySQL counter to ALL leads/subscribers that are missing a valid code.
   *  Server handles atomicity — never generates codes locally. */
  bulkAssignClientCodes: () =>
    apiFetch<{ ok: boolean; assigned: number; nextCounter?: number; message?: string }>(
      '/admin/bulk-assign-client-codes', { method: 'POST', body: '{}' }, A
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

  // ── Staff-built tabs inside العملاء المحتملين / الأونلاين / الدقي ──
  getSectionTabs: () => apiFetch<SectionTabsWire>('/admin/section-tabs', {}, A),
  saveSectionTabs: (data: SectionTabsWire) =>
    apiFetch<SectionTabsWire>('/admin/section-tabs', { method: 'PUT', body: JSON.stringify(data) }, A),

  // ── Column widths of the tables, approved by the management for everybody ──
  getTableLayouts: () => apiFetch<Record<string, Record<string, number>>>('/staff/table-layouts', {}, A),
  saveTableLayout: (tableId: string, columns: Record<string, number>) =>
    apiFetch<Record<string, Record<string, number>>>(`/admin/table-layouts/${encodeURIComponent(tableId)}`, { method: 'PUT', body: JSON.stringify({ columns }) }, A),
  resetTableLayout: (tableId: string) =>
    apiFetch<{ ok: boolean }>(`/admin/table-layouts/${encodeURIComponent(tableId)}`, { method: 'DELETE' }, A),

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

  getWhatsAppConfig: () => apiFetch<{ provider: 'meta' | 'green-api'; instanceId: string; hasToken: boolean; metaPhoneId: string; hasMetaToken: boolean }>('/admin/whatsapp-config', {}, A),
  // Accepts the full config (provider + the relevant creds). Blank secrets are kept
  // server-side, so the form needn't re-send tokens it doesn't change.
  saveWhatsAppConfig: (cfg: { provider?: 'meta' | 'green-api'; instanceId?: string; apiToken?: string; metaPhoneId?: string; metaToken?: string }) =>
    put('/admin/whatsapp-config', cfg),

  getFbLeadConfig: () => apiFetch<Record<string, unknown>>('/admin/facebook-lead-ads-config', {}, A),
  saveFbLeadConfig: (cfg: Record<string, unknown>) =>
    apiFetch<{ ok: boolean }>('/admin/facebook-lead-ads-config', { method: 'PUT', body: JSON.stringify(cfg) }, A),

  // ── Refresh Token ──
  refreshToken: () => apiFetch<{ ok: boolean }>('/auth/refresh', { method: 'POST', body: '{}' }, A),

  // ── Promo Codes ──
  listPromoCodes: () => apiFetch<AR[]>('/admin/promo-codes', {}, A),
  createPromoCode: (data: AR) => apiFetch<{ ok: boolean; id: string }>('/admin/promo-codes', { method: 'POST', body: JSON.stringify(data) }, A),
  updatePromoCode: (id: string, data: AR) => apiFetch<{ ok: boolean }>(`/admin/promo-codes/${id}`, { method: 'PATCH', body: JSON.stringify(data) }, A),
  deletePromoCode: (id: string) => apiFetch<{ ok: boolean }>(`/admin/promo-codes/${id}`, { method: 'DELETE' }, A),

  // ── Notifications ──
  getNotifications: () => apiFetch<{ rows: AR[]; unread: number }>('/admin/notifications', {}, A),
  markAllNotificationsRead: () => apiFetch<{ ok: boolean }>('/admin/notifications/read-all', { method: 'PATCH', body: '{}' }, A),
  markNotificationRead: (id: string) => apiFetch<{ ok: boolean }>(`/admin/notifications/${id}/read`, { method: 'PATCH', body: '{}' }, A),
  deleteNotification: (id: string) => apiFetch<{ ok: boolean }>(`/admin/notifications/${id}`, { method: 'DELETE' }, A),

  // ── Content analytics ──
  getLessonAnalytics: (courseId: string) => apiFetch<AR[]>(`/admin/lesson-analytics/${encodeURIComponent(courseId)}`, {}, A),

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
