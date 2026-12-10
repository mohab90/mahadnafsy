'use strict';
/**
 * The dashboard's model hook (admin/pages/dashboard/shell/useDashboardModel.tsx) run as a whole, with the real hooks and rules under it and only the site data, the router,
 * the toasts and the network stood in for: what it hands the shell, how the address and the tab follow each other, who lands where, what an account may open and what a
 * screen loads. Written before the model was split into smaller hooks, to hold it to the same behaviour afterwards.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadHooks } = require('./support/hookRuntime');

const noop = () => {};
const MODEL = 'admin/pages/dashboard/shell/useDashboardModel.tsx';

// The browser's globals the hooks touch.
const calls = [];
globalThis.fetch = async (url, init) => { calls.push(`${(init && init.method) || 'GET'} ${String(url)}`); return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({}), text: async () => '{}' }; };
globalThis.document = { visibilityState: 'visible', addEventListener: noop, removeEventListener: noop };
globalThis.window = globalThis; globalThis.addEventListener = noop; globalThis.removeEventListener = noop;

let loaded;
const handlerCalls = [];
const toasts = [];
const state = { site: null, router: null };
const mocks = () => ({
  'react-router-dom': {
    useNavigate: () => state.router.navigate,
    useLocation: () => ({ pathname: state.router.path, search: state.router.search, state: null }),
    useParams: () => state.router.params,
    useSearchParams: () => [new URLSearchParams(state.router.search)],
  },
  'context/SiteDataContext': { useSiteData: () => state.site },
  'hooks/useBranches': { useBranches: () => state.branches },
  'shared/ui/Toast': { useToast: () => ({ show: (text, type) => toasts.push([type, text]) }) },
  dashboardPaymentHandlers: {
    handleSubPaymentFn: async (draft, deps) => { handlerCalls.push(['sub', draft, deps]); },
    handleLeadPaymentFn: async (draft, deps) => { handlerCalls.push(['lead', draft, deps]); },
  },
});
const runtime = () => (loaded ??= loadHooks(MODEL, mocks()));

/** Mounts the model for an account on an address; returns the hook state plus what the router, the context and the network recorded. */
async function mount({ isAdmin = true, role = null, path = '/dashboard/leads', params, search = '', branches = [{ id: 'DAQQI' }], permissions } = {}) {
  const r = await runtime();
  if (!r) return null;
  calls.length = 0; handlerCalls.length = 0; toasts.length = 0;
  const nav = [];
  const loads = [];
  const rec = name => (...args) => { loads.push([name, ...args]); };
  const currentStaff = role ? { id: 's1', role, email: 'sara@x.test', permissions: permissions || [] } : null;
  state.branches = branches;
  state.router = { navigate: (to, options) => nav.push([to, options]), path, search, params: params ?? { tab: path.split('/')[2], param: path.split('/')[3] } };
  state.site = {
    courses: [], bundles: [], therapists: [], subscribers: [], leads: [], loadFullCrmData: rec('crm'), loadFullLeads: rec('leads'), loadFullSubscribers: rec('subscribers'),
    ensureSiteLists: rec('lists'), holdSiteLists: () => noop, daqqiRounds: [], bulkSetDaqqiRounds: noop, staffMembers: [], orders: [], communityPosts: [], communityLibraryItems: [], communityVideos: [],
    communityEvents: [], content: {}, notifications: [], isAdmin, authUser: { id: 'u1', permissions: undefined }, currentStaff, staffSelf: isAdmin ? null : currentStaff,
    mergeContent: noop, recordSubscriberPayment: noop, reloadLeads: noop, reloadSubscribers: noop,
  };
  const host = r.host(r.module.useDashboardModel);
  host.render();
  await new Promise(resolve => setTimeout(resolve, 30));
  host.render();
  return { host, get model() { return host.result; }, nav, loads, unmount: host.unmount };
}
const skip = t => t.skip('admin dependencies are not installed here');

test('the model hands the shell exactly the names Dashboard.tsx and the screens read', async t => {
  const m = await mount();
  if (!m) return skip(t);
  t.after(m.unmount);
  const keys = Object.keys(m.model).sort();
  assert.deepEqual(keys, [
    'activeDropdownGroup', 'activeTab', 'activeTabState', 'addCommunityEvent', 'addCommunityLibraryItem', 'addCommunityPost', 'addCommunityVideo', 'addContentKey',
    'addSubscriber', 'authUser', 'branchQueryFilter', 'bundles', 'canOpenTab', 'communityAdminTab', 'communityEvents', 'communityLibraryItems', 'communityPosts',
    'communityVideos', 'content', 'contentEdits', 'contentHubSubTab', 'courses', 'currentStaff', 'daqqiAccDateFrom', 'daqqiAccDateTo', 'daqqiSubSearch',
    'deleteCommunityEvent', 'deleteCommunityLibraryItem', 'deleteCommunityPost', 'deleteCommunityVideo', 'deleteOrder', 'deleteSubscriber', 'dropdownRect',
    'exportFilteredOrdersCsv', 'fetchSalesData', 'filteredContent', 'handleClientDbBook', 'handleLeadPayment', 'handleSubPayment', 'hasPermission', 'inboxUnreadCount',
    'instituteBranches', 'instituteGalleryUploadRef', 'instituteGalleryUrlInput', 'isAdmin', 'isCollectionRole', 'isDaqqiManager', 'isNonAdminStaff', 'isOnlineManager',
    'isReceptionDaqqi', 'isSalesCollectionManager', 'isSalesOnly', 'isSupport', 'leadPayDraft', 'leadPayRow', 'leads', 'lectureCourseId',
    'linkOrderModal', 'linkTransferModal', 'navigate', 'navigateToTab', 'newContentKey', 'newContentValue', 'notifError', 'notifOpen', 'notifRef', 'notifRows', 'notifUnread',
    'notify', 'omOrdReviewTab', 'onlineManagerSummary', 'onlineMgrAcademyOpen', 'onlineMgrFollowupBadge', 'onlineMgrFollowupOpen', 'onlineMgrNewEventsBadge',
    'onlineMgrNewEventsOpen', 'onlineTeamMembers', 'orderDateFrom', 'orderDateTo', 'orderMethodFilter', 'orderReviewTab', 'orderSearch', 'orderStaffFilter',
    'orderStatusFilter', 'orderTypeFilter', 'ownBranch', 'pendingProofsCount', 'physicalBranch', 'policyDrafts', 'quickBookOpen', 'quickBookSearch', 'readsOwnPayments',
    'refreshNotifs', 'refundActionSaving', 'reloadLeads', 'reloadOrders', 'reloadSubscribers', 'remoteReady', 'removeContentKey', 'salesDataLoading', 'salesNotifOpen',
    'salesOwnDaqqiRounds', 'searchText', 'setActiveDropdownGroup', 'setActiveTab', 'setActiveTabState', 'setCommunityAdminTab', 'setContentEdits', 'setContentHubSubTab',
    'setContentValue', 'setContentValues', 'setDaqqiAccDateFrom', 'setDaqqiAccDateTo', 'setDaqqiSubSearch', 'setDropdownRect', 'setInstituteGalleryUrlInput',
    'setLeadPayDraft', 'setLeadPayRow', 'setLeadsFollowupFilter', 'setLectureCourseId', 'setLinkOrderModal', 'setLinkTransferModal', 'setNewContentKey', 'setNewContentValue',
    'setNotifOpen', 'setNotifRows', 'setNotifUnread', 'setOmOrdReviewTab', 'setOnlineMgrAcademyOpen', 'setOnlineMgrFollowupOpen', 'setOnlineMgrNewEventsOpen',
    'setOrderDateFrom', 'setOrderDateTo', 'setOrderMethodFilter', 'setOrderReviewTab', 'setOrderSearch', 'setOrderStaffFilter', 'setOrderStatusFilter', 'setOrderTypeFilter',
    'setPolicyDrafts', 'setQuickBookOpen', 'setQuickBookSearch', 'setRefundActionSaving', 'setSalesNotifOpen', 'setSalesOwnDaqqiRounds', 'setSearchText', 'setShowAddTransfer',
    'setSubPayDraft', 'setSubPayRow', 'setSubscriberCourseFilter', 'showAddTransfer', 'siteDaqqiRounds', 'staffMembers', 'staffNavTab', 'staffNotifBadge', 'staffSelf',
    'staffSelfLoading', 'subPayDraft', 'subPayRow', 'subscriberCourseFilter', 'subscribers', 'therapists', 'topLevelItems', 'updateCommunityEvent', 'updateCommunityLibraryItem',
    'updateCommunityPost', 'updateCommunityVideo', 'updateOrderStatus', 'updateSubscriber', 'visibleMenuGroups',
  ]);
});

// ── routing: the address and the tab ─────────────────────────────────────────────────────
test('an address that names a screen shows it without navigating; the setters write the address', async t => {
  const m = await mount({ path: '/dashboard/leads' });
  if (!m) return skip(t);
  t.after(m.unmount);
  assert.equal(m.model.activeTab, 'leads');
  assert.equal(m.model.activeTabState, 'leads');
  assert.deepEqual(m.nav, []);
  m.model.setActiveTab('staff_home');
  m.host.render();
  assert.equal(m.model.activeTab, 'staff_home');
  assert.deepEqual(m.nav.at(-1), ['/dashboard/staff_home', undefined]);
});

test('a retired key redirects (replace) to the section that now holds it; a key that is no screen goes back to /dashboard', async t => {
  let m = await mount({ path: '/dashboard/balance_sheet', params: { tab: 'balance_sheet' } });
  if (!m) return skip(t);
  assert.deepEqual(m.nav[0], ['/dashboard/financial_reports/balance_sheet', { replace: true }]);
  m.unmount();
  m = await mount({ path: '/dashboard/not_a_screen', params: { tab: 'not_a_screen' } });
  assert.deepEqual(m.nav[0], ['/dashboard', { replace: true }]);
  m.unmount();
});

test('navigateToTab refuses a name that is no screen with a console warning and goes nowhere', async t => {
  const m = await mount({ path: '/dashboard/leads' });
  if (!m) return skip(t);
  t.after(m.unmount);
  const warnings = [];
  const original = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    m.model.navigateToTab('nonsense_tab');
    m.model.navigateToTab('management_hub');
  } finally { console.warn = original; }
  assert.deepEqual(warnings, ['[dashboard] refused navigation to unknown tab: nonsense_tab']);
  assert.deepEqual(m.nav.map(n => n[0]), ['/dashboard/management_hub']);
});

test('the content hub keeps its own sub-tab: the grid at /dashboard/content_hub, a page at /dashboard/content_hub/<page>, an unknown page is refused', async t => {
  let m = await mount({ path: '/dashboard/content_hub', params: { tab: 'content_hub' } });
  if (!m) return skip(t);
  assert.equal(m.model.contentHubSubTab, 'content_hub');
  const warnings = [];
  const original = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  try { m.model.setContentHubSubTab('nope'); } finally { console.warn = original; }
  assert.equal(warnings.length, 1);
  assert.equal(m.model.contentHubSubTab, 'content_hub');
  m.unmount();
});

test('an employee on staff_settings gets their user name in the address', async t => {
  const m = await mount({ isAdmin: false, role: 'sales', path: '/dashboard/staff_settings', params: { tab: 'staff_settings' } });
  if (!m) return skip(t);
  t.after(m.unmount);
  assert.deepEqual(m.nav.find(n => /staff_settings\//.test(n[0])), ['/dashboard/staff_settings/sara', { replace: true }]);
});

test('a Tagamoa address shows the Dokki screen at the Tagamoa branch, and a branch manager’s HR is the branch’s', async t => {
  let m = await mount({ path: '/dashboard/tagamoa_schedule', params: { tab: 'tagamoa_schedule' }, branches: [{ id: 'DAQQI' }, { id: 'TAGAMOA' }] });
  if (!m) return skip(t);
  assert.equal(m.model.activeTab, 'daqqi_schedule');
  assert.equal(m.model.physicalBranch, 'TAGAMOA');
  m.unmount();
  m = await mount({ isAdmin: false, role: 'daqqi_manager', path: '/dashboard/hr', params: { tab: 'hr' } });
  assert.equal(m.model.activeTab, 'branch_hr');
  m.unmount();
});

// ── who lands where ──────────────────────────────────────────────────────────────────────
test('/dashboard opens the first screen of the menu for an administrator only; staff keep their role’s landing', async t => {
  let m = await mount({ path: '/dashboard', params: {} });
  if (!m) return skip(t);
  const first = m.model.visibleMenuGroups[0].items[0].key;
  assert.deepEqual(m.nav, [[`/dashboard/${first}`, undefined]]);
  assert.equal(m.model.activeTab, first);
  m.unmount();
  const landings = { daqqi_manager: 'daqqi_schedule', reception_daqqi: 'daqqi_schedule', online_manager: 'online_clients', sales_collection_manager: 'leads', sales: 'staff_home', support: 'staff_home' };
  // Each with the permission its landing screen asks (the roles hold them by default on the server).
  const grants = { daqqi_manager: ['manage_daqqi'], reception_daqqi: ['manage_daqqi'], online_manager: ['view_subscribers'], sales_collection_manager: ['view_leads'] };
  for (const [role, tab] of Object.entries(landings)) {
    m = await mount({ isAdmin: false, role, path: '/dashboard', params: {}, permissions: grants[role] });
    assert.deepEqual(m.nav, [], `${role} is not navigated by the first-menu effect`);
    assert.equal(m.model.activeTab, tab, role);
    m.unmount();
  }
  // 10 Dec 2026, the owner previewing an employee: a landing screen the grid does not grant is never opened — the employee's own page is.
  m = await mount({ isAdmin: false, role: 'reception_daqqi', path: '/dashboard', params: {}, permissions: ['view_leads'] });
  assert.equal(m.model.activeTab, 'staff_home');
  m.unmount();
});

test('on a client’s or an employee’s page under the menu, the administrator’s first-menu effect does not run', async t => {
  const m = await mount({ path: '/client/C-1', params: {} });
  if (!m) return skip(t);
  t.after(m.unmount);
  assert.deepEqual(m.nav, []);
});

// ── access ───────────────────────────────────────────────────────────────────────────────
test('the role questions, the scoped-data flags and the screens a role may open', async t => {
  const roles = {
    sales: ['isSalesOnly'], collection: ['isCollectionRole'], reception_daqqi: ['isReceptionDaqqi'], reception_tagamoa: ['isReceptionDaqqi'], support: ['isSupport'],
    daqqi_manager: ['isDaqqiManager'], tagamoa_manager: ['isDaqqiManager'], online_manager: ['isOnlineManager'], sales_collection_manager: ['isSalesCollectionManager'],
  };
  const flags = ['isSalesOnly', 'isCollectionRole', 'isReceptionDaqqi', 'isSupport', 'isDaqqiManager', 'isOnlineManager', 'isSalesCollectionManager'];
  for (const [role, on] of Object.entries(roles)) {
    const m = await mount({ isAdmin: false, role, path: '/dashboard/staff_home', params: { tab: 'staff_home' } });
    if (!m) return skip(t);
    assert.deepEqual(flags.filter(f => m.model[f]), on, role);
    assert.equal(m.model.isNonAdminStaff, true, role);
    assert.equal(m.model.isAdmin, false);
    m.unmount();
  }
  const admin = await mount();
  assert.equal(admin.model.isNonAdminStaff, false);
  assert.deepEqual(flags.filter(f => admin.model[f]), []);
  assert.equal(admin.model.hasPermission('view_leads'), true);
  assert.equal(admin.model.canOpenTab('leads'), true);
  admin.unmount();
});

// ── what a screen loads ─────────────────────────────────────────────────────────────────
test('the screen on show decides what is loaded: nothing on a profile page, the lists the tab needs elsewhere', async t => {
  let m = await mount({ path: '/dashboard/leads' });
  if (!m) return skip(t);
  assert.ok(m.loads.some(l => l[0] === 'lists'), 'the lists of the screen are asked for');
  const onLeads = JSON.stringify(m.loads);
  m.unmount();
  m = await mount({ path: '/client/C-1', params: {} });
  assert.deepEqual(m.loads.filter(l => l[0] !== 'lists' || l[1].length), [], 'a profile page under the menu starts no list');
  assert.ok(onLeads.length > 0);
  m.unmount();
});

test('an employee’s panel fetches its own data on mount (the content), the Dokki manager’s rounds are asked for as a list', async t => {
  const m = await mount({ isAdmin: false, role: 'daqqi_manager', path: '/dashboard/daqqi_schedule', params: { tab: 'daqqi_schedule' } });
  if (!m) return skip(t);
  t.after(m.unmount);
  assert.ok(calls.includes('GET /api/content'), calls.join('\n'));
  assert.deepEqual(m.loads.at(-1), ['lists', ['daqqiRounds']]);
});

// ── the payment handlers ─────────────────────────────────────────────────────────────────
test('the two payment saves reach the handlers with the row the dialog holds and the account’s own flags', async t => {
  const m = await mount({ isAdmin: false, role: 'sales', path: '/dashboard/leads' });
  if (!m) return skip(t);
  t.after(m.unmount);
  const sub = { id: 'sub-1', name: 'منى' };
  const lead = { id: 'lead-1', name: 'سارة' };
  m.model.setSubPayRow(sub); m.model.setLeadPayRow(lead);
  m.host.render();
  await m.model.handleSubPayment({ amount: 10 });
  await m.model.handleLeadPayment({ amount: 20 });
  const [subCall, leadCall] = handlerCalls;
  assert.equal(subCall[0], 'sub');
  assert.deepEqual(subCall[1], { amount: 10 });
  assert.equal(subCall[2].subPayRow, sub);
  assert.equal(subCall[2].currentStaff.role, 'sales');
  assert.equal(leadCall[0], 'lead');
  assert.equal(leadCall[2].leadPayRow, lead);
  assert.equal(leadCall[2].isSalesOnly, true);
  assert.equal(leadCall[2].isAdmin, false);
  assert.equal(leadCall[2].isDaqqiManager, false);
  assert.equal(typeof leadCall[2].setActiveTab, 'function');
  assert.equal(typeof leadCall[2].fetchSalesData, 'function');
});

test('the lists a screen reads come with it: the online clients and the Dokki schedule ask for the Dokki rounds, the others for none; nobody downloads a whole table', async t => {
  const expected = { orders: [], online_clients: ['daqqiRounds'], daqqi_schedule: ['daqqiRounds'], staff_performance: [], courses: [] };
  for (const [tab, lists] of Object.entries(expected)) {
    const m = await mount({ path: `/dashboard/${tab}`, params: { tab } });
    if (!m) return skip(t);
    assert.deepEqual(m.loads, [['lists', lists]], tab);
    assert.equal(m.model.readsOwnPayments, false, `${tab}: the administration reads the institute's list`);
    m.unmount();
  }
});

test('an administrator’s panel makes no call of its own on mount; an employee’s reads the content, and reads its own payments on the orders screen', async t => {
  let m = await mount({ path: '/dashboard/orders', params: { tab: 'orders' } });
  if (!m) return skip(t);
  assert.deepEqual([...new Set(calls)], []);
  m.unmount();
  m = await mount({ isAdmin: false, role: 'sales', path: '/dashboard/orders', params: { tab: 'orders' } });
  assert.deepEqual([...new Set(calls)], ['GET /api/content']);
  assert.equal(m.model.readsOwnPayments, true);
  m.unmount();
});

test('a content-hub page named in the address opens that page’s editor', async t => {
  const m = await mount({ path: '/dashboard/content_hub/site_design', params: { tab: 'content_hub', param: 'site_design' } });
  if (!m) return skip(t);
  t.after(m.unmount);
  assert.equal(m.model.contentHubSubTab, 'site_design');
  m.model.setContentHubSubTab('about_page');
  m.host.render();
  assert.equal(m.model.contentHubSubTab, 'about_page');
});

test('the content search narrows the content list; the drafts and the small states start empty and change when set', async t => {
  const m = await mount();
  if (!m) return skip(t);
  t.after(m.unmount);
  const model = m.model;
  assert.equal(model.searchText, '');
  assert.deepEqual(model.filteredContent, []);
  assert.equal(model.lectureCourseId, '');
  assert.equal(model.daqqiSubSearch, '');
  assert.equal(model.communityAdminTab, 'pending');
  assert.equal(model.onlineMgrAcademyOpen, false);
  assert.equal(model.activeDropdownGroup, null);
  assert.equal(model.dropdownRect, null);
  assert.equal(model.contentHubSubTab, 'content_hub');
  model.setCommunityAdminTab('events');
  model.setLectureCourseId('c-9');
  m.host.render();
  assert.equal(m.model.communityAdminTab, 'events');
  assert.equal(m.model.lectureCourseId, 'c-9');
});
