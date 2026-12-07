'use strict';
/**
 * The dashboard frame's model hook (admin/pages/dashboard/shell/useDashboardModel.tsx) was 684 lines that decided, in one place, where an address leads, which
 * part of the menu a branch sees, whose payments a screen reads, what a screen loads and what the book button pre-fills. Those answers are pure modules now
 * (dashboardRoutes, dashboardRules, dashboardBooking, useDashboardFigures) and are run here with the values the production log and the lab showed.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { bundle } = require('./support/repo');

global.localStorage = global.localStorage || { getItem: () => null, setItem() {}, removeItem() {} };
const load = file => bundle(`admin/pages/dashboard/shell/${file}`);

test('an address leads to its screen, to the screen that replaced it, or to the overview — never to an empty page', t => {
  const routes = load('dashboardRoutes.ts');
  if (!routes) return t.skip('admin dependencies are not installed here');
  const { resolveUrlTab, RETIRED_SECTION_TABS } = routes;
  // a retired key opens the screen that holds it now, with its own section selected
  for (const [base, map] of RETIRED_SECTION_TABS) {
    for (const [key, section] of Object.entries(map)) {
      assert.deepEqual(resolveUrlTab(key), { redirect: `/dashboard/${base}/${section}` }, `${key} lands in ${base}`);
    }
  }
  assert.ok(RETIRED_SECTION_TABS.length >= 5, 'integrations, security, campaigns, staff performance, marketing hub');
  // the financial hub already contained these four
  for (const key of ['balance_sheet', 'cash_flow', 'budget_tracker', 'recurring_expenses']) {
    assert.deepEqual(resolveUrlTab(key), { redirect: `/dashboard/financial_reports/${key}` });
  }
  // a name the panel has never had (it drew the chrome and an empty page) lands on /dashboard, the first screen of the account's menu
  assert.deepEqual(resolveUrlTab('staff'), { redirect: '/dashboard' });
  assert.deepEqual(resolveUrlTab('__proto__'), { redirect: '/dashboard' }, 'a key that names an inherited property is no screen either');
  assert.deepEqual(resolveUrlTab(''), { redirect: '/dashboard' });
  // the four pages deleted on 18 Nov 2026 are no screens: old links and bookmarks land on /dashboard too
  for (const key of ['overview', 'management_reports', 'kpi_dashboard', 'presence_now']) assert.deepEqual(resolveUrlTab(key), { redirect: '/dashboard' }, key);
  // the client's address is spelt my_clients; the old spelling is rewritten, the new one is the screen
  assert.deepEqual(resolveUrlTab('online_clients'), { redirect: '/dashboard/my_clients' });
  assert.deepEqual(resolveUrlTab('subscribers'), { redirect: '/dashboard/my_clients' });
  assert.deepEqual(resolveUrlTab('my_clients'), { tab: 'online_clients' });
  assert.deepEqual(resolveUrlTab('management_hub'), { tab: 'management_hub' });
});

test('only a branch manager is held to their branch’s HR, whatever the case the role is stored in', t => {
  const routes = load('dashboardRoutes.ts');
  if (!routes) return t.skip('admin dependencies are not installed here');
  assert.equal(routes.isBranchHrOnly('daqqi_manager'), true);
  assert.equal(routes.isBranchHrOnly('TAGAMOA_MANAGER'), true);
  assert.equal(routes.isBranchHrOnly('hr'), false);
  assert.equal(routes.isBranchHrOnly('sales'), false);
  assert.equal(routes.isBranchHrOnly(undefined), false);
  assert.equal(routes.isBranchHrOnly(null), false);
});

test('a branch’s staff see their branch’s section of the menu, and a Dokki employee is refused Tagamoa’s tabs', t => {
  const rules = load('dashboardRules.ts');
  if (!rules) return t.skip('admin dependencies are not installed here');
  const { menuGroupsForBranch, mayOpenInBranch } = rules;
  const groups = [{ key: 'overview' }, { key: 'daqqi' }, { key: 'tagamoa' }, { key: 'hr' }];
  const keys = list => list.map(group => group.key);
  assert.deepEqual(keys(menuGroupsForBranch(groups, false, null)), ['overview', 'daqqi', 'hr'], 'Tagamoa is hidden until the branch is on');
  assert.deepEqual(keys(menuGroupsForBranch(groups, true, null)), ['overview', 'daqqi', 'tagamoa', 'hr'], 'the administration sees both');
  assert.deepEqual(keys(menuGroupsForBranch(groups, true, 'DAQQI')), ['overview', 'daqqi', 'hr'], 'a Dokki employee sees Dokki only');
  assert.deepEqual(keys(menuGroupsForBranch(groups, true, 'TAGAMOA')), ['overview', 'tagamoa', 'hr'], 'a Tagamoa employee sees Tagamoa only');
  assert.deepEqual(menuGroupsForBranch([], true, null), []);

  assert.equal(mayOpenInBranch(true, null, 'TAGAMOA'), true, 'the administration opens Tagamoa');
  assert.equal(mayOpenInBranch(true, 'DAQQI', 'DAQQI'), true);
  assert.equal(mayOpenInBranch(true, 'DAQQI', 'TAGAMOA'), false, 'the server refuses them Tagamoa’s data: the screen is not opened to ask');
  assert.equal(mayOpenInBranch(false, null, null), false, 'the gate’s own refusal stands');
});

test('the payments screen reads the employee’s own payments, except for whoever confirms transfers on «الطلبات»', t => {
  const rules = load('dashboardRules.ts');
  if (!rules) return t.skip('admin dependencies are not installed here');
  const { readsOwnPayments } = rules;
  const base = { usesStaffScopedData: true, confirmsTransfers: false, activeTab: 'orders', isOnlineManager: false };
  assert.equal(readsOwnPayments(base), true, 'an employee’s own clients’ payments');
  assert.equal(readsOwnPayments({ ...base, confirmsTransfers: true }), false, 'whoever confirms transfers reads the institute’s list, with its real statuses');
  assert.equal(readsOwnPayments({ ...base, confirmsTransfers: true, activeTab: 'leads' }), true, 'only on the payments screen');
  assert.equal(readsOwnPayments({ ...base, confirmsTransfers: true, isOnlineManager: true }), true, 'the online manager has a desk of their own');
  assert.equal(readsOwnPayments({ ...base, usesStaffScopedData: false }), false, 'the administration reads everything');
});

test('a screen opens with the whole table it needs only for an account that may read it, and without the lists a server-paged screen does not read', t => {
  const rules = load('dashboardRules.ts');
  const lists = bundle('admin/pages/dashboard/tabSiteLists.ts');
  if (!rules || !lists) return t.skip('admin dependencies are not installed here');
  const { loadPlanForTab } = rules;
  const all = { clientsArePaged: false, mayReadLeads: true, mayReadClients: true, usesStaffScopedData: false, readsOwnPayments: false };
  // the groups are empty in the product today (every screen pages from the server); the rule is run on groups of its own
  const groups = { crm: new Set(['crm_screen']), leads: new Set(['leads_screen']), subscribers: new Set(['clients_screen']) };
  const [crm, leadsOnly, clientsOnly] = ['crm_screen', 'leads_screen', 'clients_screen'];
  const plan = (args, over = {}) => loadPlanForTab({ ...all, ...args, ...over }, groups);

  assert.equal(plan({ activeTab: crm }).full, 'crm');
  assert.equal(plan({ activeTab: crm, mayReadClients: false }).full, null, 'the accountant is not sent to a 403 for the clients table');
  assert.equal(plan({ activeTab: crm, mayReadLeads: false }).full, null);
  assert.equal(plan({ activeTab: leadsOnly }).full, 'leads');
  assert.equal(plan({ activeTab: leadsOnly, mayReadLeads: false }).full, null);
  assert.equal(plan({ activeTab: clientsOnly }).full, 'subscribers');
  assert.equal(plan({ activeTab: clientsOnly, clientsArePaged: true }).full, null, '«عملائي» pages from the server: no full list');
  assert.equal(plan({ activeTab: clientsOnly, mayReadClients: false }).full, null);
  assert.equal(plan({ activeTab: 'site_design' }).full, null);

  // the lists: a screen nobody has mapped (site_design; analytics until it got its own lists, 7 Dec 2026) gets every list — a key that is no screen gets none (tabSiteLists.ts); the payments desk is a page of the server's list and asks the context for none
  const every = [...lists.listsForTab('site_design')];
  assert.ok(every.includes('orders') && every.includes('subscribers') && every.includes('leads'), 'an unmapped screen cannot open on an empty array it takes for "none"');
  assert.deepEqual([...plan({ activeTab: 'site_design' }).lists], every);
  for (const over of [{}, { usesStaffScopedData: true, readsOwnPayments: true }, { usesStaffScopedData: true, readsOwnPayments: false }]) {
    assert.deepEqual([...plan({ activeTab: 'orders' }, over).lists], [], 'the payments desk loads no list through the context');
  }
  assert.deepEqual([...plan({ activeTab: 'leads' }, { usesStaffScopedData: true, readsOwnPayments: true }).lists], [...lists.listsForTab('leads')], 'an employee’s other screens load what the administration’s do');
});

test('the book button opens a client on an instalment when they hold a course, and a lead on the course they asked about', t => {
  const booking = load('dashboardBooking.ts');
  if (!booking) return t.skip('admin dependencies are not installed here');
  const { subscriberBookingDraft, leadBookingDraft } = booking;
  assert.equal(subscriberBookingDraft({ branch: 'ONLINE_EGYPT', enrolledCourseIds: ['c1'] }).bookingType, 'installment');
  assert.equal(subscriberBookingDraft({ branch: 'ONLINE_EGYPT', enrolledCourseIds: [] }).bookingType, 'new_booking');
  assert.equal(subscriberBookingDraft({ branch: 'ONLINE_EGYPT' }).bookingType, 'new_booking', 'a client with no list of courses holds none');
  assert.equal(subscriberBookingDraft({ branch: 'ONLINE_EGYPT', enrolledCourseIds: ['c1'] }).courseId, '', 'the instalment names its course on the dialog');
  assert.equal(subscriberBookingDraft({ branch: 'ONLINE_SAUDI', enrolledCourseIds: [] }).currency, 'SAR', 'a Saudi client pays in riyals');
  assert.equal(subscriberBookingDraft({ branch: 'ONLINE_ABROAD', enrolledCourseIds: [] }).currency, 'USD');
  assert.equal(subscriberBookingDraft({ branch: null }).currency, 'EGP');

  const lead = leadBookingDraft({ branch: 'ONLINE_SAUDI', email: 'a@b.c', interestedCourseIds: ['raw:علم نفس متكامل', 'c9', 'c7'] });
  assert.equal(lead.courseId, 'c9', 'the imported free-text name is display-only, never a course id');
  assert.equal(lead.email, 'a@b.c');
  assert.equal(lead.branch, 'ONLINE_SAUDI');
  assert.equal(lead.currency, 'SAR');
  assert.equal(leadBookingDraft({ interestedCourseIds: ['raw:x'], enrolledCourseId: 'e1' }).courseId, 'e1', 'then the course they are enrolled in');
  const none = leadBookingDraft({});
  assert.equal(none.courseId, '');
  assert.equal(none.email, '');
  assert.equal(none.branch, '');
});

test('the frame’s small figure reads the server’s answer the way the menu badge draws it', t => {
  const figures = load('useDashboardFigures.ts');
  if (!figures) return t.skip('admin dependencies are not installed here');
  assert.equal(figures.pendingProofsFrom({ byStatus: { PENDING: 4 } }), 4);
  assert.equal(figures.pendingProofsFrom({ byStatus: { PENDING: '7' } }), 7);
  assert.equal(figures.pendingProofsFrom({ byStatus: {} }), 0);
  assert.equal(figures.pendingProofsFrom({ byStatus: { PENDING: 'x' } }), 0);
  assert.equal(figures.pendingProofsFrom(null), 0);
  assert.equal(figures.pendingProofsFrom(undefined), 0);
});
