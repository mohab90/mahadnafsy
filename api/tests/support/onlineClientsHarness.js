'use strict';
// Opens «العملاء الأونلاين» / «عملاء الدقي» (admin/pages/dashboard/tabs/OnlineClientsTab.tsx) in the screen driver, over a fake server that holds a table of clients.
const { mountScreen, makeBrowser } = require('./screenDriver');
const { makeClients, pagedAnswer, COURSES } = require('./clientListFixtures');

const STUBS = {
  'context/SiteDataContext': 'stubs/siteDataContext.js',
  'context/siteDataSlices': 'stubs/siteDataSlices.js',
  'react-router-dom': 'stubs/routerDom.js',
  'shared/ui/confirmDialog': 'stubs/confirmDialog.js',
};
const FILE = 'admin/pages/dashboard/tabs/OnlineClientsTab.tsx';

/**
 * `table`: the clients the server holds; `tab`: 'online_clients' or 'daqqi_clients'; `role`/`isAdmin`: the signed-in account; `answer(request, table)`: the test's own
 * answer to a request (undefined = the usual one). Returns the screen (see screenDriver.mountScreen) with `.writes` (the writes the fake server was sent), `.calls`
 * (what the screen asked of its props) and `.router` (the address bar).
 */
async function openClients({ table = makeClients(140), tab = 'online_clients', isAdmin = true, role = 'admin', browser, search = '', answer: answerOver, props = {}, rounds = [], mobile = false } = {}) {
  const calls = { notify: [], updateSubscriber: [], deleteSubscriber: [], reloadSubscribers: 0, reloadLeads: 0, siteScoped: [], payRow: [], payDraft: 0 };
  const writes = [];
  const env = browser || makeBrowser({ mobile, answer: request => {
    if (answerOver) { const own = answerOver(request, table); if (own !== undefined) return own; }
    if (request.method !== 'GET') { writes.push(request); return { ok: true }; }
    if (request.path === '/staff/subscribers') return pagedAnswer(table, request.query);
    if (request.path === '/admin/dokki/clients') return pagedAnswer(table, request.query, { unassignedMatching: table.filter(c => !c.assignedCsId).length, assignedCounts: {} });
    if (request.path === '/admin/daqqi-rounds') return rounds;
    return {};
  } });
  globalThis.__ROUTER__ = { search, navigated: [] };
  globalThis.__CONFIRMS__ = []; globalThis.__CONFIRM_ANSWER__ = true;
  const staff = { id: 'st-1', name: 'موظف', role, email: 'staff@lab.test' };
  globalThis.__SITE_DATA__ = {
    courses: COURSES, bundles: [], content: {}, isAdmin, authUser: { permissions: '*' }, currentStaff: staff, staffMembers: [],
    setStaffScopedSubscribers: list => { calls.siteScoped.push(list.length); },
  };
  const screen = await mountScreen({
    file: FILE, stubs: STUBS, browser: env,
    props: {
      activeTab: tab, courses: COURSES, bundles: [], staffMembers: [], content: {}, salesOwnDaqqiRounds: rounds, setSalesOwnDaqqiRounds: () => {},
      updateSubscriber: async row => { calls.updateSubscriber.push(row); return true; }, addSubscriber: async () => true,
      reloadSubscribers: async () => { calls.reloadSubscribers += 1; }, reloadLeads: async () => { calls.reloadLeads += 1; },
      deleteSubscriber: async id => { calls.deleteSubscriber.push(id); return true; },
      notify: (type, text) => { calls.notify.push([type, text]); },
      isDaqqiManager: tab === 'daqqi_clients', canDeleteSubscriber: true, isReceptionDaqqi: false, isAdmin, isOnlineManager: false, isNonAdminStaff: !isAdmin,
      currentStaff: staff, staffSelf: staff, onlineTeamMembers: [], setSubPayRow: row => { calls.payRow.push(row && row.id); }, setSubPayDraft: () => { calls.payDraft += 1; },
      ...props,
    },
  });
  if (!screen) return null;
  screen.calls = calls; screen.writes = writes; screen.table = table; screen.router = globalThis.__ROUTER__;
  screen.confirms = () => globalThis.__CONFIRMS__;
  await screen.settle();
  return screen;
}

/** The selects of the filter bar (the table's own row selects excluded), found by an option each holds. */
const filterSelect = (screen, optionValue) => {
  const hit = screen.all(node => node.type === 'select').find(sel => !sel.props['data-row'] && screen.all(o => o.type === 'option' && o.props.value === optionValue, sel).length);
  if (!hit) throw new Error(`no select with an option «${optionValue}»`);
  return hit;
};
/** The requests to the list's endpoint since the last call, as one string each (path?sorted query). */
const listRequests = screen => screen.browser.take()
  .filter(r => r.method === 'GET' && (r.path === '/staff/subscribers' || r.path === '/admin/dokki/clients'))
  .map(r => r.path + '?' + Object.entries(r.query).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('&'));

module.exports = { openClients, filterSelect, listRequests };
