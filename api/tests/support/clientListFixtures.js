'use strict';
// The server's side of the client list screens, for the screen driver: a table of clients, and answers shaped like
// GET /api/staff/subscribers?paged=1, GET /api/admin/dokki/clients and GET /api/admin/client-db/{page,summary}.
const NAMES = ['ليلى', 'أحمد', 'منى', 'خالد', 'سارة', 'عمر', 'نورا', 'محمود'];

/** One client the way the paged list sends it (see the lab's answer): paid, owed, a collector, a course. */
function makeClient(index, over = {}) {
  const id = `sub-${String(index).padStart(4, '0')}`;
  return {
    id, name: `${NAMES[index % NAMES.length]} ${index}`, email: `c${index}@perf.test`, phone: `10${String(30000000 + index)}`, phone2: '', firebaseUid: null, isActive: true, notes: null,
    createdAt: '2026-11-20T10:00:00.000Z', latestSubscriptionAt: '2026-11-20T10:00:00.000Z', source: 'manual', assignedSalesId: null, assignedSalesName: null,
    assignedCollectionId: null, assignedCollectionName: null, customPrices: { 'c-1': 3000 }, priorPaid: {}, coursePlacements: {}, enrolledCourseIds: ['c-1'], enrolledBundleIds: [],
    courseAccess: {}, certificates: [], clientCode: `C${10000 + index}`, extraCertificateRequests: [], branch: 'ONLINE_EGYPT', clientType: null, assignedCsId: null, assignedCsName: null,
    updatedAt: '2026-11-20T10:00:00.000Z', status: 'active',
    paymentHistory: [{ id: `pay-${index}`, amount: 1000, currency: 'EGP', paymentType: 'course', paymentMethod: 'CASH', isInstallment: false, courseId: 'c-1', bundleId: null, courseExpected: 3000, at: '2026-11-20', status: 'paid', branch: 'ONLINE_EGYPT' }],
    moneyItems: [{ item: 'c-1', title: 'دبلومة الاختبار', isTrack: false, partOf: null, courseIds: [], currency: 'EGP', catalogue: 3000, expected: 3000, source: 'client', paid: 1000, priorPaid: 0, pending: 0, remaining: 2000 }],
    ...over,
  };
}

const makeClients = (count, over = () => ({})) => Array.from({ length: count }, (_, index) => makeClient(index + 1, over(index + 1)));

/** What the paged list answers for `query` (a plain object): the slice of `table`, its total, the tab counts and the figures. */
function pagedAnswer(table, query, extra = {}) {
  const limit = Number(query.limit) || 50;
  const offset = Number(query.offset) || 0;
  const rows = table.slice(offset, offset + limit);
  return {
    rows, total: table.length,
    tabCounts: { active: table.length, 'real-local': table.length, 'real-saudi': 0, 'real-intl': 0, finished: 3, paused: 2, refunded: 1, old_local: 0, booked2024: 4, booked2025: 5, old_data: 6 },
    followCounts: { overdue: 7, today: 2, tomorrow: 1 },
    figures: { total: table.length, local: table.length, saudi: 0, intl: 0, today: 100, week: 700, month: 3000, remaining: 90000, unassigned: table.length, active: table.length, finished: 3, paused: 2 },
    ...extra,
  };
}

const COURSES = [{ id: 'c-1', title: 'دبلومة الاختبار', price: 3000 }, { id: 'c-2', title: 'دورة ثانية', price: 1500 }];

module.exports = { makeClient, makeClients, pagedAnswer, COURSES };
