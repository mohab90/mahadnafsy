'use strict';

// «اشتغل عليه فورا … كل شاشة تقرا من السيرفر بالصفحات» (18 Oct 2026). A sales rep's or a collection officer's
// «عملائي» filtered and paged the whole downloaded list in the browser; the server does it now
// (GET /api/staff/subscribers?paged=1, api/lib/staffClientsView.js). The server's rules are the screen's own written
// once more in JavaScript, so this runs both on the same clients: a change to one that forgets the other fails here.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const view = require('../lib/staffClientsView');
const { ROOT, read } = require('./support/repo');

function bundleScreen() {
  let esbuild;
  try { esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild')); } catch { return null; }
  const out = esbuild.buildSync({
    stdin: {
      contents: `
        export { followUpOf } from './lib/clientFollowUp';
        export { matchesSearch } from './lib/clientSearch';
        export { holdsIn } from './lib/coursePlacement';
        export { keepRatesOf } from './lib/money';
        export { branchMatchesFilter } from './pages/dashboard/branchWorkspaceFilters';
        export { subscriberBalance, subscriberMarket, isInternationalSubscriber } from './pages/dashboard/tabs/onlineClientsUtils';
      `,
      resolveDir: path.join(ROOT, 'admin'), loader: 'ts',
    },
    bundle: true, write: false, format: 'cjs', platform: 'node', logLevel: 'silent',
    nodePaths: [path.join(ROOT, 'admin', 'node_modules')], define: { 'import.meta.env': '{}' },
  });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module, module.exports, require);
  module.exports.keepRatesOf({ 'exchange.sar_to_egp': '13', 'exchange.usd_to_egp': '48' }); // the rates the server's catalogue carries below
  return module.exports;
}

// The screen's own follow-up code reads «tomorrow» off the real clock, so the day the two are compared on is today's.
const TODAY = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
const addDays = (days) => new Date(Date.parse(`${TODAY}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

// A small deterministic generator, so a failure names the same client every run.
function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const COURSES = [
  { id: 'c1', title: 'one', price: { EGP: 1000, SAR: 200, USD: 60 } },
  { id: 'c2', title: 'two', price: { EGP: 2000, SAR: 0, USD: 0 } },
  { id: 'c3', title: 'three', price: { EGP: 500 } },
];
const BUNDLES = [{ id: 'b1', title: 'track', price: { EGP: 2500, SAR: 500, USD: 120 }, courses: [{ id: 'c1' }, { id: 'c2' }] }];
const CATALOGUE = {
  rates: { EGP: 1, SAR: 13, USD: 48 },
  courses: new Map(COURSES.map(course => [course.id, { price: course.price }])),
  bundles: new Map(BUNDLES.map(bundle => [bundle.id, { price: bundle.price, courseIds: bundle.courses.map(c => c.id) }])),
};

function fixtures(count) {
  const next = random(20261018);
  const pick = list => list[Math.floor(next() * list.length)];
  const names = ['أحمد علي', 'احمد محمود', 'سارة حسن', 'Omar Test', 'منى إبراهيم', 'ياسمين'];
  return Array.from({ length: count }, (_, i) => {
    const payments = Array.from({ length: Math.floor(next() * 4) }, (_, k) => ({
      id: `p${i}-${k}`, amount: pick([0, 100, 500, 1000, 2500]), currency: pick(['EGP', 'EGP', 'SAR', 'USD']),
      paymentType: pick([undefined, 'course', 'other', 'installment', 'certificate']),
      courseId: pick(['c1', 'c2', 'c3', null]), bundleId: pick([null, null, 'b1']),
      courseExpected: pick([undefined, 0, 900, 3000]), at: addDays(-Math.floor(next() * 60)),
      status: pick(['paid', 'paid', 'pending', 'refunded', 'failed', undefined]),
    }));
    return {
      id: `s${i}`, name: pick(names), phone: pick(['01012345678', '+201112223334', '0555000111', '']),
      email: pick(['a@test.com', 'b@x.org', '']), clientCode: `C${100 + i}`, nationalId: pick(['', '29001010101010']),
      branch: pick(['ONLINE_EGYPT', 'ONLINE_SAUDI', 'ONLINE_ABROAD', 'DAQQI', 'TAGAMOA', null, 'online-saudi', 'خارج مصر']),
      market: pick([undefined, undefined, undefined, 'local', 'saudi', 'intl']),
      isActive: pick([true, true, false]), status: pick([undefined, 'active', 'trial']),
      clientStatus: pick([undefined, undefined, 'finished', 'paused', 'refunded', 'refund_pending', 'old_local', 'old_intl']),
      createdAt: new Date(Date.UTC(2026, 9, 18 - Math.floor(next() * 90), Math.floor(next() * 24))).toISOString(),
      coursePlacements: pick([{}, {}, { c1: 'DAQQI' }, { c2: 'ONLINE_EGYPT' }]),
      enrolledCourseIds: pick([[], ['c1'], ['c1', 'c2'], ['c3']]), enrolledBundleIds: pick([[], [], ['b1']]),
      customPrices: pick([undefined, {}, { c1: 800 }, { 'bundle:b1': 2000 }, { 'multi:x': 5 }]),
      priorPaid: pick([undefined, {}, { c2: 700 }, { 'bundle:b1': 100 }]),
      nextFollowUpDate: pick([undefined, null, addDays(-3), TODAY, addDays(1), addDays(5), addDays(20), `${addDays(-1)}T22:30:00.000Z`]),
      communications: pick([undefined, [], [{ date: '2026-10-01', nextFollowUp: addDays(-2) }, { date: '2026-10-10', nextFollowUp: TODAY }]]),
      installmentPlans: pick([undefined, [], [{ entries: [{ dueDate: addDays(-5), paidAt: null }, { dueDate: addDays(30) }] }], [{ entries: [{ dueDate: addDays(-5), paidAt: '2026-10-01' }] }]]),
      certificates: pick([[], [], [{ id: 'x' }]]), assignedCsId: pick([null, 'cs1', 'cs2']),
      paymentHistory: payments,
    };
  });
}

test('the follow-up, market, balance, search and branch rules answer as the screen\'s own functions do', () => {
  const screen = bundleScreen();
  if (!screen) return;
  for (const client of fixtures(400)) {
    const label = `${client.id} ${JSON.stringify(client.branch)}`;
    assert.equal(view.followUpOf(client, TODAY), screen.followUpOf(client, TODAY).status, `follow-up ${label}`);
    assert.equal(view.marketOf(client), screen.subscriberMarket(client), `market ${label}`);
    assert.equal(view.isInternational(client), screen.isInternationalSubscriber(client), `international ${label}`);
    assert.equal(view.holdsOnline(client), screen.holdsIn(client, branch => !['DAQQI', 'TAGAMOA'].includes(String(branch || '').toUpperCase().replace(/[-\s]/g, '_'))), `holds ${label}`);
    for (const slug of ['', 'all', 'online', 'ONLINE_EGYPT', 'online egypt', 'online-saudi', 'saudi', 'abroad', 'dokki', 'daqqi', 'tagamoa']) {
      assert.equal(view.branchMatchesFilter(client.branch, slug), screen.branchMatchesFilter(client.branch, slug), `branch ${slug} ${label}`);
    }
    const expected = screen.subscriberBalance({ ...client, moneyItems: require('../lib/clientItems').clientItems(client, CATALOGUE, view.clientCurrency(client)) }, COURSES, BUNDLES);
    const got = view.balanceOf(client, CATALOGUE);
    assert.equal(got.items, expected.items, `items ${label}`);
    assert.equal(got.paidAnything, expected.paidAnything, `paid anything ${label}`);
    assert.ok(Math.abs(got.remainingEgp - expected.remainingEgp) < 0.001, `remaining ${label}: ${got.remainingEgp} vs ${expected.remainingEgp}`);
    for (const query of ['احمد', 'أحمد', 'omar', '0101', '1012345', '+20111', 'C12', 'a@test', 'x', '555000111', '2900101']) {
      assert.equal(
        view.matchesSearch(query, { name: client.name, phone: client.phone, email: client.email, code: client.clientCode, nationalId: client.nationalId }),
        screen.matchesSearch(query, { name: client.name, phone: client.phone, email: client.email, code: client.clientCode, nationalId: client.nationalId }),
        `search «${query}» ${label}`);
    }
  }
});

const ctx = { today: TODAY, weekStart: '2026-10-18', monthStart: '2026-10-01', catalogue: CATALOGUE, allBranches: false };
const client = (id, extra = {}) => ({ id, name: `n${id}`, branch: 'ONLINE_EGYPT', isActive: true, paymentHistory: [], enrolledCourseIds: [], ...extra });
const filtersOf = (query = {}) => view.readFilters(query);

test('the tabs, the filters and the chips count the same clients the table lists', () => {
  const clients = [
    client('a', { enrolledCourseIds: ['c1'], nextFollowUpDate: addDays(-2) }),
    client('b', { enrolledCourseIds: ['c1'], branch: 'ONLINE_SAUDI', nextFollowUpDate: TODAY, assignedCsId: 'cs1' }),
    client('c', { clientStatus: 'finished' }),
    client('d', { clientStatus: 'paused', nextFollowUpDate: addDays(1) }),
    client('e', { isActive: false }),
    client('f', { branch: 'DAQQI', enrolledCourseIds: ['c1'] }),
    client('g', { branch: 'ONLINE_EGYPT', paymentHistory: [{ id: 'p', amount: 500, currency: 'EGP', courseId: 'c1', at: TODAY, status: 'paid' }] }),
  ];
  const everything = view.buildView(clients, filtersOf(), ctx);
  // A Dokki client is not on the online screen, a disabled one and the finished and paused ones are not «النشطين».
  assert.deepEqual(everything.ids, ['a', 'b', 'g']);
  assert.equal(everything.tabCounts.finished, 1);
  assert.equal(everything.tabCounts.paused, 1);
  // The tab counts the clients the list shows: an open course, or a booking awaiting approval.
  assert.equal(everything.tabCounts['real-local'], view.buildView(clients, filtersOf({ view: 'real-local' }), ctx).ids.length);
  assert.equal(everything.tabCounts['real-local'], 2);
  assert.deepEqual(view.buildView(clients, filtersOf({ view: 'real-local' }), ctx).ids, ['a', 'g']);
  assert.deepEqual(view.buildView(clients, filtersOf({ view: 'real-saudi' }), ctx).ids, ['b']);
  assert.deepEqual(view.buildView(clients, filtersOf({ branch: 'saudi' }), ctx).ids, ['b'], 'a branch workspace link narrows the screen');
  assert.deepEqual(everything.followCounts, { overdue: 1, today: 1, tomorrow: 0 }, 'the chips count what the tab and the other filters let through');
  assert.equal(view.buildView(clients, filtersOf({ view: 'paused' }), ctx).followCounts.tomorrow, 1);
  assert.deepEqual(view.buildView(clients, filtersOf({ follow: 'due' }), ctx).ids, ['a', 'b']);
  assert.deepEqual(view.buildView(clients, filtersOf({ follow: 'none' }), ctx).ids, ['g']);
  assert.deepEqual(view.buildView(clients, filtersOf({ collector: view.NO_COLLECTOR }), ctx).ids, ['a', 'g']);
  assert.deepEqual(view.buildView(clients, filtersOf({ collector: 'cs1' }), ctx).ids, ['b']);
  assert.deepEqual(view.buildView(clients, filtersOf({ course: 'c1' }), ctx).ids, ['a', 'b', 'g'], 'a course held by enrolment or by a payment, as the screen reads it');
  assert.deepEqual(view.buildView(clients, filtersOf({ q: 'n' }), ctx).ids, ['a', 'b', 'g']);
  assert.deepEqual(view.buildView(clients, filtersOf({ q: 'zzzz' }), ctx).ids, []);
  assert.equal(view.buildView(clients, filtersOf({ view: 'paused', follow: 'tomorrow' }), ctx).ids[0], 'd');
  // The figures above the table are over every client of the screen, whatever the filters say.
  const narrowed = view.buildView(clients, filtersOf({ q: 'zzzz' }), ctx);
  assert.deepEqual(narrowed.figures, everything.figures);
  assert.equal(everything.figures.total, 6, 'the Dokki client is not one of this screen\'s');
  assert.equal(everything.figures.today, 500);
  // A rep sees every client they sold, whichever branch studies.
  assert.equal(view.buildView(clients, filtersOf(), { ...ctx, allBranches: true }).figures.total, 7);
  // An unknown view or follow value falls back rather than listing nothing.
  const odd = view.readFilters({ view: 'booked2025', follow: 'whenever', cert: 'x', from: 'tomorrow' });
  assert.equal(odd.view, 'active');
  assert.equal(odd.follow, '');
  assert.equal(odd.cert, '');
  assert.equal(odd.from, '');
});

test('the endpoint answers for the same scope as the list, a page at a time', () => {
  const route = read('api/routes/admin/stafflists.js');
  assert.match(route, /if \(req\.query\.paged === '1'\) return res\.json\(await staffClientsPage\(req, sc\)\);/);
  // The scope is the one rule of the list, the home summary and the payments page.
  // (since 19 Nov 2026 the view reads each client's facts, lib/clientListFacts.js, for the scope's ids)
  assert.match(route, /async function scopeIds\(tenantId, sc\)[\s\S]*?\(\$\{sc\.where\}\)/);
  assert.match(route, /async function staffClientsPage\(req, sc\)[\s\S]*?scopeView\(req, sc, filters/);
  assert.match(route, /const pageIds = view\.ids\.slice\(offset, offset \+ limit\);[\s\S]*?loadShapedByIds\(tenantId, pageIds\)/, 'only the page is shaped in full');
  // The unpaged list still answers the refund form and every other caller as before.
  assert.match(route, /res\.json\(await shapeStaffSubscribers\(req\.tenantId, rows\)\);/);
});

test('the online manager\'s instalments: what is due, what is coming this week, what is paid is neither', () => {
  const plan = (entries, courseTitle = 'دورة') => ({ courseTitle, entries });
  const due = view.dueInstallments([
    { clientId: 'a', name: 'أ', phone: '0100', plan: plan([
      { amount: 500, currency: 'EGP', dueDate: addDays(-3) },
      { amount: 500, currency: 'EGP', dueDate: addDays(-9), paidAt: addDays(-8) },
      { amount: 500, currency: 'EGP', dueDate: addDays(3) },
    ]) },
    { clientId: 'b', name: 'ب', plan: plan([
      { amount: 200, currency: 'SAR', dueDate: TODAY },
      { amount: 200, currency: 'SAR', dueDate: addDays(7) },
      { amount: 200, currency: 'SAR', dueDate: addDays(8) },
    ]) },
  ], TODAY, addDays(7));
  assert.deepEqual(due.overdue.map(row => [row.clientId, row.dueDate]), [['a', addDays(-3)], ['b', TODAY]]);
  assert.deepEqual(due.upcoming.map(row => [row.clientId, row.dueDate]), [['a', addDays(3)], ['b', addDays(7)]]);
  assert.equal(due.overdue[1].phone, '');
});

test('the online manager\'s badges and panels read one server summary over the same scope', () => {
  const route = read('api/routes/admin/stafflists.js');
  assert.match(route, /router\.get\('\/api\/staff\/online-manager-summary', requireAuth, requireAdminOrStaff, requirePermission\('view_subscribers'\)/);
  const handler = route.slice(route.indexOf("'/api/staff/online-manager-summary'"));
  assert.match(handler.slice(0, 600), /staffSubscriberScope\(req\)/);
  assert.match(handler.slice(0, 4000), /AND p\.date >= \?/, 'the payments of the last seven days, from midnight of the day the screen showed (safeDateOnly), without a function on the column');
  assert.doesNotMatch(handler.slice(0, 4000), /DATE\(p\.date\)/);
});

test('the personal overviews add up collected money, what is owed and the instalments that are due', () => {
  const { buildOverview } = require('../lib/staffOverview');
  const plan = entries => [{ currency: 'EGP', entries }];
  const clients = [
    client('a', { leadId: 'L1', enrolledCourseIds: ['c1'], paymentHistory: [
      { amount: 1000, currency: 'EGP', courseId: 'c1', at: TODAY, status: 'paid', staffId: 'm1' },
      { amount: 400, currency: 'EGP', courseId: 'c1', at: TODAY, status: 'refunded', staffId: 'm1' },
      { amount: 300, currency: 'SAR', courseId: 'c1', at: addDays(-3), status: 'paid', staffId: 'm2' },
    ], installmentPlans: plan([{ amount: 500, dueDate: addDays(-2) }, { amount: 500, dueDate: addDays(2) }]) }),
    client('b', { leadId: 'L2', installmentPlans: plan([{ amount: 700, dueDate: TODAY }, { amount: 900, dueDate: addDays(9) }]) }),
  ];
  const team = [{ id: 'm1', name: 'م1', role: 'collection', leadIds: new Set(['L1']) }, { id: 'm2', name: 'م2', role: 'collection', leadIds: new Set(['L1', 'L2']) }];
  const calls = new Map([['m1', { today: 2, week: 5, month: 9 }]]);
  const out = buildOverview(clients, { today: TODAY, weekStart: addDays(-3), monthStart: '2026-10-01', catalogue: CATALOGUE, team, calls });
  assert.equal(out.clients, 2);
  assert.equal(out.money.today, 1000, 'a refunded payment is not money collected');
  assert.equal(out.money.week, 1000 + 300 * 13, 'the week starts on the day given, in pounds at the tenant\'s rate');
  assert.equal(out.last30.length, 30);
  assert.equal(out.last30[29].rev, 1000);
  assert.equal(out.last30[26].rev, 3900);
  assert.deepEqual([out.installments.overdue.count, out.installments.dueToday.count, out.installments.dueWeek], [1, 1, 1]);
  assert.deepEqual(out.installments.overdue.rows.map(row => [row.id, row.date, row.amount]), [['a', addDays(-2), 500]]);
  assert.deepEqual(out.courseCounts, { c1: 1 });
  const [m1, m2] = out.team;
  assert.deepEqual([m1.subs, m1.todayRev, m1.callsToday, m1.callsMonth, m1.overdue], [1, 1000, 2, 9, 1]);
  assert.deepEqual([m2.subs, m2.weekRev, m2.overdue], [2, 3900, 1], 'a lead worked by two officers counts for both');
  const route = read('api/routes/admin/stafflists.js');
  assert.match(route, /router\.get\('\/api\/staff\/overview-summary', requireAuth, requireAdminOrStaff, requirePermission\('view_subscribers'\)/);
});

test('the online hub asks the server for its figures instead of holding every online client and payment', () => {
  const route = read('api/routes/admin/stafflists.js');
  assert.match(route, /router\.get\('\/api\/admin\/online-team-summary', requireAuth, requireAdminOrStaff, requirePermission\('manage_subscribers'\)/);
  assert.doesNotMatch(route.slice(route.indexOf("'/api/admin/online-team-summary'"), route.indexOf("'/api/staff/payments'")), /DATE\(p\.date\)/);
  const tab = read('admin/pages/dashboard/tabs/online-team/useOnlineTeam.ts') + read('admin/pages/dashboard/tabs/OnlineTeamTab.tsx');
  assert.match(tab, /\/admin\/online-team-summary\?range=/);
  assert.doesNotMatch(tab, /getPayments|subscribers\.filter|onlineSubscribers/);
  assert.doesNotMatch(read('admin/pages/dashboard/dashboardTabGroups.ts'), /export const fullSubscriberTabs = new Set<string>\(\[[\s\S]*?'online_hub',/);
});
