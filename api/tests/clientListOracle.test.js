'use strict';

// «عملاء الأونلاين» and «عملاء الدقي» read each client's facts from client_list_facts (lib/clientListFacts.js) instead of
// shaping the whole scope in full. The ORACLE is lib/staffClientsView.js buildView as it was before (tests/support/
// clientsViewOracle.js, frozen): over the same clients — every tab, market, follow-up, money, search, date, course,
// collector, certificate, housing, round and reception rule — the facts, stored as JSON and read back, must give the
// same ids in the same order, the same tab counts, follow-up chips and figures, for every filter the screens send.

const test = require('node:test');
const assert = require('node:assert/strict');

const oracle = require('./support/clientsViewOracle');
const view = require('../lib/staffClientsView');

const TODAY = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
const addDays = days => new Date(Date.parse(`${TODAY}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
const WEEK_START = addDays(-new Date(`${TODAY}T00:00:00Z`).getUTCDay());
const MONTH_START = `${TODAY.slice(0, 7)}-01`;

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

const CATALOGUE = {
  rates: { EGP: 1, SAR: 13, USD: 48 },
  courses: new Map([['c1', { price: { EGP: 1000, SAR: 200, USD: 60 } }], ['c2', { price: { EGP: 2000, SAR: 0, USD: 0 } }], ['c3', { price: { EGP: 500 } }]]),
  bundles: new Map([['b1', { price: { EGP: 2500, SAR: 500, USD: 120 }, courseIds: ['c1', 'c2'] }]]),
};

function world(count, seed) {
  const next = random(seed);
  const pick = list => list[Math.floor(next() * list.length)];
  const clients = Array.from({ length: count }, (_, i) => {
    const created = new Date(Date.UTC(pick([2023, 2024, 2025, 2025, 2026]), Math.floor(next() * 12), 1 + Math.floor(next() * 27), Math.floor(next() * 24)));
    return {
      id: `s${String(i).padStart(4, '0')}`, name: pick(['أحمد علي', 'احمد محمود', 'سارة حسن', 'Omar Test', 'منى إبراهيم', 'هدى']),
      phone: pick(['01012345678', '+201112223334', '0555000111', '', '966500000001']),
      email: pick(['a@test.com', 'b@x.org', '']), clientCode: `C${100 + i}`, nationalId: pick(['', '29001010101010']),
      branch: pick(['DAQQI', 'DAQQI', 'TAGAMOA', 'ONLINE_EGYPT', 'ONLINE_EGYPT', 'ONLINE_SAUDI', 'ONLINE_ABROAD', 'dokki', 'online', null, 'خارج مصر']),
      isActive: pick([true, true, true, false]), status: pick([undefined, 'active', 'trial']),
      clientStatus: pick([undefined, undefined, undefined, 'finished', 'paused', 'refunded', 'refund_pending', 'old_data', 'daqqi_old_local', 'daqqi_old_intl', 'old_local', 'old_intl']),
      // as the database hands it (a Date) and as JSON does (a string): the booking-year fallback reads either the way it always did
      createdAt: pick([created, created.toISOString()]),
      coursePlacements: pick([{}, {}, {}, { c1: 'DAQQI' }, { c2: 'ONLINE_EGYPT' }, { c1: 'daqqi' }, { c3: 'TAGAMOA' }, { c2: 'ONLINE_SAUDI' }]),
      enrolledCourseIds: pick([[], ['c1'], ['c1', 'c2'], ['c3'], ['c2', 'c3']]), enrolledBundleIds: pick([[], [], ['b1']]),
      customPrices: pick([undefined, {}, { c1: 800 }, { 'bundle:b1': 2000 }]), priorPaid: pick([undefined, {}, { c2: 700 }]),
      market: pick([undefined, undefined, undefined, 'saudi', 'intl', 'local']),
      nextFollowUpDate: pick([undefined, null, addDays(-3), TODAY, addDays(1), addDays(5), addDays(20)]),
      communications: pick([undefined, [], [{ date: '2026-10-01', nextFollowUp: addDays(-2) }], [{ date: '2026-09-01', nextFollowUp: addDays(3) }, { date: '2026-10-02', nextFollowUp: TODAY }]]),
      installmentPlans: pick([undefined, [], [{ entries: [{ dueDate: addDays(-5), paidAt: null }, { dueDate: addDays(30) }] }], [{ entries: [{ dueDate: addDays(2) }] }], [{ entries: [{ dueDate: TODAY, paidAt: TODAY }] }]]),
      certificates: pick([[], [], [{ id: 'x' }]]), assignedCsId: pick([null, 'cs1', 'cs2', '']),
      paymentHistory: Array.from({ length: Math.floor(next() * 5) }, (_, k) => ({
        id: `p${i}-${k}`, amount: pick([0, 100, 500, 1000, 2500]), currency: pick(['EGP', 'EGP', 'SAR', 'USD']),
        paymentType: pick([undefined, 'course', 'other', 'certificate']), courseId: pick(['c1', 'c2', 'c3', null]), bundleId: pick([null, null, 'b1']),
        courseExpected: pick([undefined, 0, 900, 3000]), at: pick([TODAY, addDays(-1), addDays(-6), addDays(-20), addDays(-45), addDays(-400)]),
        status: pick(['paid', 'paid', 'pending', 'refunded', 'failed']),
      })),
    };
  });
  const rounds = Array.from({ length: 9 }, (_, i) => ({
    id: `r${i}`, courseId: ['c1', 'c2', 'c3'][i % 3], receptionId: pick(['rec1', 'rec2', '']), finished: i % 4 === 3,
    attendees: clients.filter(() => next() < 0.12).map(client => ({ subscriberId: client.id, bookedAt: pick(['2024-03-04', '2025-01-10', '2025-11-02', '2026-02-02', '']) })),
  }));
  return { clients, rounds };
}

const { clients, rounds } = world(600, 20261119);
// stored and read back: what client_list_facts holds
const stored = JSON.parse(JSON.stringify(clients.map(client => view.clientFacts(client, CATALOGUE))));

const ONLINE_FILTERS = [];
for (const v of view.VIEWS) {
  ONLINE_FILTERS.push({ view: v });
  for (const follow of ['due', 'overdue', 'today', 'tomorrow', 'week', 'none']) ONLINE_FILTERS.push({ view: v, follow });
}
for (const extra of [
  { q: 'احمد' }, { q: 'أحمد' }, { q: '0101234' }, { q: '1012345678' }, { q: 'c10' }, { q: 'test.com' }, { q: '2900' }, { q: 'x' },
  { from: '2025-01-01' }, { to: '2024-12-31' }, { from: '2025-03-01', to: '2025-09-30' },
  { course: 'c1' }, { course: 'c3' }, { course: 'bundle:b1' }, { collector: 'cs1' }, { collector: view.NO_COLLECTOR },
  { status: 'trial' }, { status: 'active' }, { cert: 'has_cert' }, { cert: 'no_cert' }, { remaining: 'has_remaining' }, { remaining: 'paid' },
  { branch: 'online' }, { branch: 'saudi' }, { branch: 'DAQQI' }, { q: 'سارة', follow: 'due', remaining: 'has_remaining' },
]) for (const v of ['active', 'real-local', 'real-saudi', 'finished', 'old_local']) ONLINE_FILTERS.push({ view: v, ...extra });

const DOKKI_FILTERS = [];
for (const v of ['active', 'no_subscription', 'finished', 'paused', 'refunded', 'booked2024', 'booked2025', 'old_data']) {
  DOKKI_FILTERS.push({ view: v });
  for (const extra of [{ follow: 'due' }, { follow: 'week' }, { housing: 'housed' }, { housing: 'unhoused' }, { round: 'r1' }, { round: 'r4' },
    { reception: 'rec1' }, { reception: 'rec2' }, { q: 'منى' }, { remaining: 'paid' }, { cert: 'has_cert' }, { collector: view.NO_COLLECTOR }, { course: 'c2' }]) {
    DOKKI_FILTERS.push({ view: v, ...extra });
  }
}

const filtersOf = (raw, dokki) => ({ ...view.readFilters(raw, { dokki }), branch: dokki ? '' : String(raw.branch || '') });
const context = extra => ({ today: TODAY, weekStart: WEEK_START, monthStart: MONTH_START, catalogue: CATALOGUE, ...extra });

for (const [label, extra, filterList, dokki] of [
  ['the administration\'s online screen', { allBranches: false }, ONLINE_FILTERS, false],
  ['a sales rep\'s «عملائي» (every branch)', { allBranches: true }, ONLINE_FILTERS, false],
  ['«عملاء الدقي»', { dokki: { branch: 'DAQQI', rounds } }, DOKKI_FILTERS, true],
]) {
  test(`${label}: the facts give what the oracle gave, for ${filterList.length} filters`, () => {
    let nonEmpty = 0;
    for (const raw of filterList) {
      const filters = filtersOf(raw, dokki);
      const expected = oracle.buildView(clients, filters, context(extra));
      const actual = view.viewOfFacts(stored, filters, context(extra));
      assert.deepEqual(actual, expected, JSON.stringify(raw));
      if (expected.ids.length) nonEmpty += 1;
    }
    // the fixture reaches the rules: most filters keep somebody
    assert.ok(nonEmpty > filterList.length * 0.6, `${nonEmpty} of ${filterList.length} filters kept a client`);
  });
}

test('the fixture covers every tab, market and follow-up state', () => {
  const online = oracle.buildView(clients, filtersOf({ view: 'active' }, false), context({ allBranches: false }));
  for (const [tab, count] of Object.entries(online.tabCounts)) assert.ok(count > 0, `online tab ${tab}`);
  for (const [chip, count] of Object.entries(online.followCounts)) assert.ok(count > 0, `follow ${chip}`);
  for (const market of ['local', 'saudi', 'intl']) assert.ok(online.figures[market] > 0, `market ${market}`);
  // the week starts on Sunday: that day it holds exactly what today holds, every other day it holds more
  assert.ok(online.figures.today > 0 && online.figures.month > 0 && online.figures.remaining > 0);
  if (WEEK_START === TODAY) assert.ok(online.figures.week >= online.figures.today);
  else assert.ok(online.figures.week > online.figures.today);
  const dokki = oracle.buildView(clients, filtersOf({ view: 'active' }, true), context({ dokki: { branch: 'DAQQI', rounds } }));
  for (const [tab, count] of Object.entries(dokki.tabCounts)) assert.ok(count > 0, `dokki tab ${tab}`);
});
