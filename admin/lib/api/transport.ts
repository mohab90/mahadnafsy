// The one place a request leaves the admin: timeouts, the retry of a read, the share of identical reads in flight, the end of a dead session, and the
// helpers the calls of every domain are written with (post / patch / del / put, a query string, every page of a list, a multipart upload).
import { API_BASE, REQUEST_TIMEOUT_MS, arabicRefusal, getToken } from './base';
import { forgetBootstrapAnswers, takeBootstrapPiece } from './bootstrap';
import type { AR } from '../apiTypes';

// A generation of lecture notes or a quiz is 20-40 s of the provider's own time (api/lib/adminAi.js waits 40 s): at 15 s the page gave up on a reply that was coming.
// A reply of the team inbox waits for Meta's own answer (three calls when another app holds the conversation, and a file's upload): cut at 15 s it was told as failed and sent again.
const isInboxReply = (path: string) => path.startsWith('/admin/team-inbox/threads/') && path.endsWith('/reply');
const timeoutFor = (path: string) => (path.startsWith('/admin/ai/') || isInboxReply(path) ? 70_000 : REQUEST_TIMEOUT_MS);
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


// The panel's presence beat is a write that changes no figure (the server keeps it out of the held figures too, lib/httpApp.js QUIET_WRITES): it must not empty the start-up
// answer the panel is about to read, which it did — fired on mount, it sent every piece of the start-up to the network (17 requests, budget 8).
const QUIET_WRITES = ['/staff/presence'];

export async function apiFetch<T>(path: string, options: RequestInit = {}, auth = false, _retry = 0): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD' && !QUIET_WRITES.includes(path)) forgetBootstrapAnswers();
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
export const ACCOUNT_STOPPED_EVENT = 'mahad-account-stopped';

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
  signOutToLogin();
}

/** The cookie is httpOnly: it is ended by the API, and the login screen is shown after it. */
export function signOutToLogin(): void {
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
export async function fetchAllPages(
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
      // The account is not a working employee's any more (api/middleware/auth.js): the panel closes with a message, and nothing in it goes on asking.
      if (res.status === 403 && b.code === 'STAFF_REQUIRED') window.dispatchEvent(new Event(ACCOUNT_STOPPED_EVENT));
      // The server's code goes with the words, which are Arabic now (api/lib/arabicErrors.js): a screen that decides by the refusal reads the code.
      throw Object.assign(new Error(res.status === 403 ? arabicRefusal(b.error) : (b.error || `HTTP ${res.status}`)), { status: res.status, code: b.code, english: b.error_en }, b.item ? { item: b.item } : {});
      // `item`: which line of a receipt was refused (api/routes/subscriber-payments.js recordReceipt), so the desk is asked about that line alone.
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

// ── What the calls of every domain share ──
export const A = true; // auth flag
export const post = (path: string, body: unknown) => apiFetch<{ ok: boolean; id?: string; code?: string; updatedAt?: string | null }>(path, { method: 'POST', body: JSON.stringify(body) }, A);
export const patch = (path: string, body: unknown) => apiFetch<{ ok: boolean }>(path, { method: 'PATCH', body: JSON.stringify(body) }, A);
export const del = (path: string) => apiFetch<{ ok: boolean }>(path, { method: 'DELETE' }, A);
export const put = (path: string, body: unknown) => apiFetch<{ ok: boolean }>(path, { method: 'PUT', body: JSON.stringify(body) }, A);

/** A query string from the filters that are set; an empty one is left out. */
export const queryOf = (query: Record<string, string | number>): string =>
  new URLSearchParams(Object.entries(query).filter(([, value]) => value !== '').map(([key, value]) => [key, String(value)])).toString();

/** Every row of a paged admin list (?limit/&offset), a page at a time until one comes back short. */
export async function allPages(path: string, pageSize: number): Promise<AR[]> {
  const all: AR[] = [];
  for (let page = 0; page < 20; page++) {
    const rows = await apiFetch<AR[]>(`${path}?limit=${pageSize}&offset=${page * pageSize}`, {}, A);
    all.push(...rows);
    if (rows.length < pageSize) break;
  }
  return all;
}

/** A file sent as multipart: the browser sets the boundary itself, and a big file gets minutes, not the 15 seconds of a JSON request. */
export async function uploadForm<T>(path: string, form: FormData, timeoutMs = 5 * 60_000): Promise<T> {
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
