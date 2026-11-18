// The panel's start-up, answered by two requests. transport.ts asks `takeBootstrapPiece` before it goes to the network and drops what is left on any write.
import { cairoMonthOnly } from '../../../shared/cairoDate';
import { screenSetOf } from '../bootstrapPaths';
import { API_BASE, REQUEST_TIMEOUT_MS, getToken } from './base';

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
export async function takeBootstrapPiece(path: string): Promise<unknown> {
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

/** Any write that changes figures: nothing of the start-up answer may be served after it. */
export function forgetBootstrapAnswers(): void {
  for (const state of Object.values(bootstraps)) if (state.answer) state.answer.pieces = {};
}
