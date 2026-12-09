'use strict';

// «عملائي» for a sales rep or a collection officer, answered a page at a time (GET /api/staff/subscribers?paged=1).
//
// The screen filtered and paged the person's whole list in the browser: every client in scope with their payments
// (5,000 clients on the production-scale lab) came down at sign-in, after every write and every two minutes. Here the
// server applies the same filters to the same clients and sends the page, the figures above the table and the tab
// counts. The rules below are the screen's own, written once more in JavaScript — admin/lib/clientFollowUp.ts,
// admin/lib/agreedPrice.ts, admin/lib/clientSearch.ts, admin/lib/coursePlacement.ts and
// admin/pages/dashboard/tabs/onlineClientsUtils.ts — and api/tests/staffClientsView.test.js runs both on the same
// clients, so a change to one that forgets the other fails there.

const { foldText, SEARCH_MIN_CHARS } = require('./searchText');
const { clientItems, isCollected, itemKeyOf } = require('./clientItems');
const { clientCurrency, isOnlineBranch, isOnlineClient, marketOf, normBranch } = require('./clientMarket');
const { dateOnlyInTimeZone, addDaysToDateOnly } = require('./dates');
const { egpOf } = require('./paymentEgp');

const ONLY_EGP = Object.freeze({ EGP: 1 });
const TERMINAL = ['finished', 'paused', 'refunded', 'refund_pending'];
const DERIVED = Symbol('derived');
const NO_COLLECTOR = '__none__';
const FOLLOW_FILTERS = ['due', 'overdue', 'today', 'tomorrow', 'week', 'none'];
const VIEWS = ['active', 'real-local', 'real-saudi', 'real-intl', 'finished', 'paused', 'refunded', 'old_local'];
const MARKET_VIEWS = { 'real-local': 'local', 'real-saudi': 'saudi', 'real-intl': 'intl' };
// «عملاء الدقي» has its own tabs (OnlineClientsTab / ViewTabsBar): the lifecycle ones, the two booking years and the imports.
const DOKKI_VIEWS = ['active', 'no_subscription', 'finished', 'paused', 'refunded', 'booked2024', 'booked2025', 'old_data'];
const BOOKING_YEAR_VIEWS = { booked2024: 2024, booked2025: 2025 };
const OLD_DATA_STATUSES = ['old_data', 'daqqi_old_local', 'daqqi_old_intl'];
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;


/** The branch workspace a link names (?branch=…) and whether a client's branch is it (admin/pages/dashboard/branchWorkspaceFilters.ts). */
function branchSlugToFilter(slug) {
  const normalized = String(slug || '').trim().toUpperCase().replace(/[-\s]+/g, '_');
  if (!normalized || normalized === 'ALL') return '';
  if (normalized === 'ONLINE_EGYPT' || normalized === 'ONLINE') return 'ONLINE_EGYPT';
  if (normalized === 'ONLINE_SAUDI' || normalized === 'SAUDI') return 'ONLINE_SAUDI';
  if (normalized === 'ONLINE_ABROAD' || normalized === 'ABROAD' || normalized === 'INTERNATIONAL') return 'ONLINE_ABROAD';
  if (normalized === 'DAQQI' || normalized === 'DOKKI' || normalized === 'DQI') return 'DAQQI';
  return normalized;
}
function branchMatchesFilter(value, filter) {
  const wanted = branchSlugToFilter(filter);
  if (!wanted) return true;
  const branch = String(value || '').trim().toUpperCase().replace(/[-\s]+/g, '_');
  if (wanted === 'DAQQI') return branch === 'DAQQI' || branch === 'DOKKI' || branch === 'DQI';
  if (wanted === 'ONLINE_EGYPT') return branch === 'ONLINE_EGYPT' || branch === 'ONLINE';
  return branch === wanted;
}

/** A stored instant on the institute's clock, as YYYY-MM-DD (a zoneless time is UTC, a bare date is itself). */
function cairoDay(value) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value === 'string' && DATE_ONLY.test(value.trim())) return value.trim();
  const raw = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?(\.\d+)?$/.test(value.trim())
    ? `${value.trim().replace(' ', 'T')}Z` : value;
  const instant = new Date(raw);
  return Number.isNaN(instant.getTime()) ? '' : dateOnlyInTimeZone(instant);
}

// At the tenant's rates (lib/paymentEgp.js, 1 Dec 2026), which the catalogue carries; a foreign amount with no rate is not pounds and adds nothing. A payment is worth the pounds frozen on it.
const toEgp = (amount, currency, rates) => egpOf(amount, currency, rates || ONLY_EGP) || 0;
const paymentToEgp = (payment, rates) => payment.amountEgp ?? toEgp(payment.amount, payment.currency, rates);

// ── Where a client belongs ───────────────────────────────────────────────────────────────────────────────────
const holdsOnline = client => isOnlineBranch(client.branch) || Object.values(client.coursePlacements || {}).some(isOnlineBranch);

function isInternational(client) {
  const branch = normBranch(client.branch);
  if (branch === 'ONLINE_SAUDI' || branch === 'ONLINE_ABROAD') return true;
  const raw = String(client.branch || '').toLowerCase();
  if (raw.includes('saudi') || raw.includes('abroad') || raw.includes('خارج')) return true;
  return (client.paymentHistory || []).some(payment => payment.currency === 'SAR' || payment.currency === 'USD');
}

// ── Follow-up (admin/lib/clientFollowUp.ts) ─────────────────────────────────────────────────────────────────
const dayOf = value => {
  const text = String(value || '').trim();
  if (!text) return null;
  const day = DATE_ONLY.test(text) ? text : cairoDay(text);
  return DATE_ONLY.test(day) ? day : null;
};

/** The two dates a client's follow-up is read from: the next contact, and the earliest unpaid instalment (whatever the day). */
function followDatesOf(client) {
  const comms = client.communications || [];
  const last = comms.length ? [...comms].sort((a, b) => String(b.date).localeCompare(String(a.date)))[0] : null;
  const contactDate = dayOf(client.nextFollowUpDate) || dayOf(last?.nextFollowUp);
  let installmentDate = null;
  for (const plan of client.installmentPlans || []) {
    for (const entry of plan.entries || []) {
      const due = entry.paidAt ? null : dayOf(entry.dueDate);
      if (due && (!installmentDate || due < installmentDate)) installmentDate = due;
    }
  }
  return { contactDate, installmentDate };
}

function followUpOf(client, today) {
  return followStatusOf(followDatesOf(client), today);
}

/** overdue / today / tomorrow / week / later / none, on `today`. */
// tomorrow and a week on, worked out once per day rather than once per client
let around = { today: null, tomorrow: null, week: null };
const daysAround = today => {
  if (around.today !== today) around = { today, tomorrow: addDaysToDateOnly(today, 1), week: addDaysToDateOnly(today, 7) };
  return around;
};

function followStatusOf({ contactDate, installmentDate }, today) {
  const installmentDue = installmentDate && installmentDate <= today ? installmentDate : null;
  const date = [contactDate, installmentDue].filter(Boolean).sort()[0] || null;
  let status = 'none';
  if (date) {
    const { tomorrow, week } = daysAround(today);
    if (date < today) status = 'overdue';
    else if (date === today) status = 'today';
    else if (date === tomorrow) status = 'tomorrow';
    else if (date <= week) status = 'week';
    else status = 'later';
  }
  return status;
}

function matchesFollow(status, filter) {
  switch (filter) {
    case '': return true;
    case 'due': return status === 'overdue' || status === 'today';
    case 'week': return status === 'today' || status === 'tomorrow' || status === 'week';
    default: return status === filter;
  }
}

// ── What the client holds and owes: lib/clientItems.js, the one rule (the browser's copy, admin/lib/agreedPrice.ts, is gone) ──────────────

function balanceOf(client, catalogue) {
  const items = clientItems(client, catalogue, clientCurrency(client));
  return {
    items: items.length,
    remainingEgp: items.reduce((sum, item) => sum + toEgp(item.remaining, item.currency, catalogue.rates), 0),
    paidAnything: items.some(item => item.paid > 0),
  };
}

// ── Search (admin/lib/clientSearch.ts) ──────────────────────────────────────────────────────────────────────
const digitsOf = value => foldText(value).replace(/\D/g, '');
function matchesSearch(query, fields) {
  const q = foldText(query);
  if (q.length < SEARCH_MIN_CHARS) return true;
  if ([fields.name, fields.email, fields.code].some(value => foldText(value).includes(q))) return true;
  const digits = q.replace(/\D/g, '');
  if (digits.length < 3 || digits.length !== q.replace(/[\s+\-()]/g, '').length) return false;
  const core = digits.replace(/^0+/, '') || digits;
  return [fields.phone, fields.nationalId, fields.code]
    .some(value => { const stored = digitsOf(value); return Boolean(stored) && (stored.includes(digits) || stored.includes(core)); });
}

/**
 * matchesSearch over a client's fields folded once (clientFacts `search`): the same rule, without folding every client's
 * name again for every search.
 */
function searchMatcher(query) {
  const q = foldText(query);
  if (q.length < SEARCH_MIN_CHARS) return () => true;
  const digits = q.replace(/\D/g, '');
  const byDigits = digits.length >= 3 && digits.length === q.replace(/[\s+\-()]/g, '').length;
  const core = digits.replace(/^0+/, '') || digits;
  return ({ texts, digits: stored }) => texts.some(text => text.includes(q))
    || (byDigits && stored.some(value => Boolean(value) && (value.includes(digits) || value.includes(core))));
}

// ── The view ─────────────────────────────────────────────────────────────────────────────────────────────────
const hasBooking = client => (client.paymentHistory || [])
  .some(payment => Boolean(payment.courseId || payment.bundleId) && payment.status !== 'refunded' && payment.status !== 'failed');

function readFilters(query, { dokki = false } = {}) {
  const text = key => String(query[key] ?? '').trim();
  const view = (dokki ? DOKKI_VIEWS : VIEWS).includes(text('view')) ? text('view') : 'active';
  const follow = FOLLOW_FILTERS.includes(text('follow')) ? text('follow') : '';
  return {
    view, follow,
    branch: text('branch').slice(0, 40),
    q: text('q').slice(0, 100),
    from: DATE_ONLY.test(text('from')) ? text('from') : '',
    to: DATE_ONLY.test(text('to')) ? text('to') : '',
    course: text('course').slice(0, 80),
    collector: text('collector').slice(0, 80),
    status: text('status').slice(0, 40),
    cert: ['has_cert', 'no_cert'].includes(text('cert')) ? text('cert') : '',
    remaining: ['has_remaining', 'paid'].includes(text('remaining')) ? text('remaining') : '',
    // The Dokki screen's three: seated or not, in a round, with a reception's rounds.
    housing: dokki && ['housed', 'unhoused'].includes(text('housing')) ? text('housing') : '',
    round: dokki ? text('round').slice(0, 80) : '',
    reception: dokki ? text('reception').slice(0, 80) : '',
  };
}

/**
 * What the Dokki screen reads of the rounds, per client (OnlineClientsTab housingMap / housingNeeds / bookingYearsById,
 * daqqi/daqqiHousingNeeds.ts). `rounds`: [{ id, courseId, receptionId, finished, attendees: [{ subscriberId, bookedAt }] }]
 * in the order the schedule lists them (newest first).
 */
function dokkiRoundFacts(rounds) {
  // The round a client follows: the latest booking, a running round over a finished one (the first in the list on a tie).
  const chosen = new Map();
  const years = new Map();
  const seats = new Map();
  for (const round of rounds) {
    const live = !round.finished;
    for (const attendee of round.attendees || []) {
      const bookedAt = String(attendee.bookedAt || '');
      const held = chosen.get(attendee.subscriberId);
      if (!(held && ((held.live && !live) || (held.live === live && held.bookedAt >= bookedAt)))) {
        chosen.set(attendee.subscriberId, { roundId: round.id, receptionId: round.receptionId, bookedAt, live });
      }
      const year = Number(bookedAt.slice(0, 4));
      if (Number.isInteger(year) && year >= 1900) {
        if (!years.has(attendee.subscriberId)) years.set(attendee.subscriberId, new Set());
        years.get(attendee.subscriberId).add(year);
      }
      if (!seats.has(attendee.subscriberId)) seats.set(attendee.subscriberId, new Set());
      seats.get(attendee.subscriberId).add(round.courseId);
    }
  }
  return { chosen, years, seats, withRounds: [...new Set(rounds.map(round => round.courseId))] };
}

/**
 * What the view reads of one client, worked out once (lib/clientListFacts.js keeps it per client, so a list does not read
 * and shape every client in full). Plain JSON: it is stored as it is. `client`: shaped as the list endpoint shapes them.
 */
function clientFacts(client, catalogue) {
  const balance = balanceOf(client, catalogue);
  const collected = [];
  for (const payment of client.paymentHistory || []) {
    if (isCollected(payment)) collected.push([cairoDay(payment.at), paymentToEgp(payment, catalogue.rates)]);
  }
  return {
    id: client.id,
    branch: client.branch || null,
    placedBranches: Object.values(client.coursePlacements || {}),
    isActive: client.isActive !== false,
    clientStatus: client.clientStatus || '',
    // the filter «الحالة»: the client's own status, active when none was written
    status: client.status || 'active',
    online: isOnlineClient(client),
    market: marketOf(client),
    ...followDatesOf(client),
    remainingEgp: balance.remainingEgp, items: balance.items, paidAnything: balance.paidAnything,
    enrolledCourseIds: client.enrolledCourseIds || [],
    heldItems: [...new Set([
      ...(client.enrolledCourseIds || []), ...(client.enrolledBundleIds || []).map(id => `bundle:${id}`),
      ...(client.paymentHistory || []).map(itemKeyOf).filter(Boolean),
    ])],
    hasBooking: hasBooking(client),
    // «مسجّل بدون اشتراك»: no course, no bundle and no payment of any kind — the client file's own rule (admin unified-client/constants.ts clientStanding).
    empty: !(client.enrolledCourseIds || []).length && !(client.enrolledBundleIds || []).length && !(client.paymentHistory || []).length,
    certificates: (client.certificates || []).length,
    search: { texts: [client.name, client.email, client.clientCode].map(foldText), digits: [client.phone, client.nationalId, client.clientCode].map(digitsOf) },
    createdDay: cairoDay(client.createdAt),
    // the year a client with no round is counted under: read off the stored value as the screen always read it
    createdYear: Number(String(client.createdAt || '').slice(0, 4)),
    assignedCsId: client.assignedCsId || null,
    collected,
  };
}

/**
 * `clients`: every client in the person's scope, as the list endpoint shapes them (payments, enrolments, plans).
 * Returns `ids` of the clients matching, newest first as given, with the tab counts, the follow-up chips and the
 * figures above the table — all over the same clients, as the screen worked them out of its loaded list.
 */
function buildView(clients, filters, context) {
  return viewOfFacts(clients.map(client => clientFacts(client, context.catalogue)), filters, context);
}

/** The view over the clients' facts (clientFacts), in the scope's order. */
function viewOfFacts(clients, filters, { today, weekStart, monthStart, allBranches, dokki }) {
  const inBranch = filters.branch ? clients.filter(client => branchMatchesFilter(client.branch, filters.branch)) : clients;
  // The Dokki screen holds the clients the branch owns and the ones with a course placed in it (holdsIn on the branch).
  const dokkiHere = dokki ? branch => normBranch(branch) === dokki.branch : null;
  const all = dokki
    ? inBranch.filter(client => dokkiHere(client.branch) || client.placedBranches.some(dokkiHere))
    : (allBranches ? inBranch : inBranch.filter(client => isOnlineBranch(client.branch) || client.placedBranches.some(isOnlineBranch)));
  const rounds = dokki ? dokkiRoundFacts(dokki.rounds) : null;
  const bookedIn = (client, year) => {
    const booked = rounds.years.get(client.id);
    // A client in no round has no booking date: the year they registered stands in.
    return booked?.size ? booked.has(year) : client.createdYear === year;
  };
  // Seated for every course of theirs that has a round (daqqiHousingNeeds.ts): { housed, missing } as sets of courses.
  const needOf = client => {
    const housed = rounds.seats.get(client.id) || new Set();
    const held = new Set(client.enrolledCourseIds);
    return { housed, missing: rounds.withRounds.filter(courseId => !housed.has(courseId) && held.has(courseId)) };
  };
  // What the rules read of a client on this day, kept on the client's facts (lib/clientListFacts.js holds them between lists):
  // worked out again only when the day changes.
  const factsOf = client => {
    let derived = client[DERIVED];
    if (!derived || derived.today !== today) {
      const status = client.clientStatus;
      derived = {
        today, status, terminal: TERMINAL.includes(status), online: client.online, market: client.market,
        follow: followStatusOf(client, today), balance: { items: client.items, remainingEgp: client.remainingEgp, paidAnything: client.paidAnything },
      };
      Object.defineProperty(client, DERIVED, { value: derived, writable: true, configurable: true, enumerable: false });
    }
    return derived;
  };

  const live = client => client.isActive && !factsOf(client).terminal;
  const marketTab = (client, market) => factsOf(client).online && factsOf(client).market === market;
  // A Saudi or international client lives in the tab of their market, old or new, finished or not (refunded ones stay with the refunds)
  const foreign = client => factsOf(client).online && factsOf(client).market !== 'local';
  const foreignTab = client => client.isActive && !['refunded', 'refund_pending'].includes(factsOf(client).status);
  // «النشطين» at Dokki is the current clients: the ones before 2024 have their own tab and are not counted twice. A client saved with nothing — no course,
  // no payment — is not one of them (9 Dec 2026, the owner: «يطلعوا من النشطين»); they wait in «مسجّلين بدون اشتراك», nothing is deleted.
  const current = client => live(client) && !OLD_DATA_STATUSES.includes(factsOf(client).status);
  const tabCounts = dokki ? {
    active: all.filter(client => current(client) && !client.empty).length,
    no_subscription: all.filter(client => current(client) && client.empty).length,
    finished: all.filter(client => factsOf(client).status === 'finished').length,
    paused: all.filter(client => factsOf(client).status === 'paused').length,
    refunded: all.filter(client => ['refunded', 'refund_pending'].includes(factsOf(client).status)).length,
    booked2024: all.filter(client => bookedIn(client, 2024)).length,
    booked2025: all.filter(client => bookedIn(client, 2025)).length,
    old_data: all.filter(client => OLD_DATA_STATUSES.includes(factsOf(client).status)).length,
  } : {
    // the clients with a tab of their own for their age (محلي قديم) are not counted twice, nor the Saudi and international ones in the other tabs
    active: all.filter(client => live(client) && !['old_local', 'old_intl'].includes(factsOf(client).status)).length,
    'real-local': 0, 'real-saudi': 0, 'real-intl': 0,
    finished: all.filter(client => factsOf(client).status === 'finished' && !foreign(client)).length,
    paused: all.filter(client => factsOf(client).status === 'paused' && !foreign(client)).length,
    refunded: all.filter(client => ['refunded', 'refund_pending'].includes(factsOf(client).status)).length,
    old_local: all.filter(client => !foreign(client) && ['old_local', 'old_intl'].includes(factsOf(client).status)).length,
  };
  if (!dokki) for (const [tab, market] of Object.entries(MARKET_VIEWS)) {
    // The same clients the tab lists: an open course, or a booking that waits for approval (the button said «محلي 0» over a local client whose first payment was not approved yet).
    tabCounts[tab] = market === 'local'
      ? all.filter(client => marketTab(client, market) && live(client) && (client.enrolledCourseIds.length > 0 || client.hasBooking)).length
      : all.filter(client => marketTab(client, market) && foreignTab(client)).length;
  }

  const inView = client => {
    const { status, terminal } = factsOf(client);
    if (dokki) {
      switch (filters.view) {
        case 'active': return client.isActive && !terminal && !OLD_DATA_STATUSES.includes(status) && !client.empty;
        case 'no_subscription': return client.isActive && !terminal && !OLD_DATA_STATUSES.includes(status) && client.empty;
        case 'booked2024': case 'booked2025': return bookedIn(client, BOOKING_YEAR_VIEWS[filters.view]);
        case 'refunded': return status === 'refunded' || status === 'refund_pending';
        case 'old_data': return OLD_DATA_STATUSES.includes(status);
        default: return status === filters.view;
      }
    }
    switch (filters.view) {
      case 'active': return client.isActive && !terminal && !['old_local', 'old_intl'].includes(status);
      case 'real-saudi': case 'real-intl': return marketTab(client, MARKET_VIEWS[filters.view]) && foreignTab(client);
      case 'real-local':
        return marketTab(client, 'local') && client.isActive && !terminal
          && (client.enrolledCourseIds.length > 0 || client.hasBooking);
      case 'refunded': return status === 'refunded' || status === 'refund_pending';
      case 'old_local': return !foreign(client) && (status === 'old_local' || status === 'old_intl');
      default: return status === filters.view && !foreign(client);
    }
  };
  const searched = searchMatcher(filters.q);
  const matchesOthers = client => {
    if (!searched(client.search)) return false;
    if (filters.from && client.createdDay < filters.from) return false;
    if (filters.to && client.createdDay > filters.to) return false;
    if (filters.course && !client.heldItems.includes(filters.course)) return false;
    if (filters.collector === NO_COLLECTOR) { if (client.assignedCsId) return false; }
    else if (filters.collector && client.assignedCsId !== filters.collector) return false;
    if (filters.status && client.status !== filters.status) return false;
    if (dokki) {
      // «مسكن» is seated for every course of theirs that has a round; «غير مسكن» is none, or one still missing.
      if (filters.housing) {
        const { housed, missing } = needOf(client);
        const fully = housed.size > 0 && missing.length === 0;
        if (filters.housing === 'housed' && !fully) return false;
        if (filters.housing === 'unhoused' && fully) return false;
      }
      if (filters.round && rounds.chosen.get(client.id)?.roundId !== filters.round) return false;
      if (filters.reception && rounds.chosen.get(client.id)?.receptionId !== filters.reception) return false;
    }
    if (filters.cert === 'has_cert' && client.certificates === 0) return false;
    if (filters.cert === 'no_cert' && client.certificates > 0) return false;
    if (filters.remaining === 'has_remaining' && factsOf(client).balance.remainingEgp <= 0) return false;
    if (filters.remaining === 'paid') {
      const balance = factsOf(client).balance;
      if (!(balance.items > 0 && balance.paidAnything && balance.remainingEgp <= 0)) return false;
    }
    return true;
  };

  const followCounts = { overdue: 0, today: 0, tomorrow: 0 };
  const matching = [];
  let unassignedMatching = 0;
  for (const client of all) {
    if (!inView(client) || !matchesOthers(client)) continue;
    const follow = factsOf(client).follow;
    if (follow in followCounts) followCounts[follow] += 1;
    if (matchesFollow(follow, filters.follow)) {
      matching.push(client.id);
      if (!client.assignedCsId) unassignedMatching += 1;
    }
  }

  let collectedToday = 0; let collectedWeek = 0; let collectedMonth = 0; let remaining = 0; let remainingOld = 0; let unassigned = 0;
  const markets = { local: 0, saudi: 0, intl: 0 };
  // The Dokki strip: how many, how many are «النشطين» — the tab's own count, one figure on both (9 Dec 2026) — the finished and the paused.
  const dokkiCounts = { active: dokki ? tabCounts.active : 0, finished: 0, paused: 0 };
  const assignedCounts = {};
  for (const client of all) {
    const { online, market, balance, status } = factsOf(client);
    if (online) markets[market] += 1;
    if (status === 'finished') dokkiCounts.finished += 1;
    if (status === 'paused') dokkiCounts.paused += 1;
    // What is owed: a refunded client owes nothing, and at Dokki the records from before the system are their own figure (7 Dec 2026: the strip read 3.5 M
    // against 0.9 M in the table, with refunds and old imports inside it).
    if (status === 'refunded' || status === 'refund_pending') { /* nothing owed */ } else if (dokki && OLD_DATA_STATUSES.includes(status)) remainingOld += balance.remainingEgp;
    else remaining += balance.remainingEgp;
    if (!client.assignedCsId) unassigned += 1;
    else assignedCounts[client.assignedCsId] = (assignedCounts[client.assignedCsId] || 0) + 1;
    for (const [day, amount] of client.collected) {
      if (day === today) collectedToday += amount;
      if (day >= weekStart) collectedWeek += amount;
      if (day >= monthStart) collectedMonth += amount;
    }
  }
  return {
    ids: matching, tabCounts, followCounts,
    figures: { total: all.length, ...markets, ...(dokki ? dokkiCounts : {}), today: collectedToday, week: collectedWeek, month: collectedMonth, remaining, ...(dokki ? { remainingOld } : {}), unassigned },
    // The old-data distribution panel's: how many of the matching clients nobody holds, and how many each person holds —
    // on both screens, since the administration's online screen pages from the server too.
    unassignedMatching, assignedCounts,
  };
}

/**
 * The unpaid instalments that are due (on or before `today`) and the ones coming within `soonUntil`, over the
 * clients' plans — the online manager's badge and «متابعات التحصيل والأقساط» panel (admin/pages/dashboard/
 * DashboardOnlineManagerPanels.tsx). `plans`: [{ clientId, name, phone, plan }] with the plan as mapInstallmentPlan shapes it.
 */
function dueInstallments(plans, today, soonUntil) {
  const overdue = [];
  const upcoming = [];
  for (const { clientId, name, phone, plan } of plans) {
    for (const entry of plan.entries || []) {
      if (entry.paidAt || !entry.dueDate) continue;
      const row = { clientId, name, phone: phone || '', courseTitle: plan.courseTitle || '', amount: entry.amount, currency: entry.currency, dueDate: entry.dueDate };
      if (entry.dueDate <= today) overdue.push(row);
      else if (entry.dueDate <= soonUntil) upcoming.push(row);
    }
  }
  const byDate = (a, b) => a.dueDate.localeCompare(b.dueDate);
  return { overdue: overdue.sort(byDate), upcoming: upcoming.sort(byDate) };
}

module.exports = {
  NO_COLLECTOR, dueInstallments, VIEWS, balanceOf, clientCurrency, clientFacts, branchMatchesFilter, buildView, viewOfFacts, cairoDay, followUpOf, holdsOnline, isCollected,
  isInternational, marketOf, matchesSearch, paymentToEgp, readFilters, toEgp,
};
