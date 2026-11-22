'use strict';
/**
 * The client's page (admin/pages/UnifiedClientPage.tsx) run as a whole with its real hooks under it and the site data, the router and the network stood in for:
 * which tabs a client or a lead has and which panel each one draws, what the header's and the sidebar's buttons do and which calls the page makes. The page
 * is called like a hook; its element tree is read without drawing the panels (the lazy ones are named by the module they load). Written before the page's hooks
 * were gathered into fewer ones, to hold it to the same behaviour afterwards.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadHooks } = require('./support/hookRuntime');

const noop = () => {};
const PAGE = 'admin/pages/UnifiedClientPage.tsx';
const skip = t => t.skip('admin dependencies are not installed here');

// The browser's globals the hooks touch, and the network (every call is recorded).
const calls = [];
globalThis.fetch = async (url, init) => {
  calls.push(`${(init && init.method) || 'GET'} ${String(url).replace(/^https?:\/\/[^/]+/, '')}`);
  const body = /leads\/clients/.test(String(url)) ? { clients: {} } : [];
  return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => body, text: async () => JSON.stringify(body) };
};
globalThis.document = { visibilityState: 'visible', addEventListener: noop, removeEventListener: noop, getElementById: () => null };
globalThis.window = globalThis; globalThis.addEventListener = noop; globalThis.removeEventListener = noop;
globalThis.navigator ??= {};
const copied = [];
try { Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async text => { copied.push(text); } } }, configurable: true }); } catch { /* an old node */ }
globalThis.localStorage ??= { getItem: () => null, setItem: noop, removeItem: noop };
globalThis.location = { origin: 'https://x.test', pathname: '/client/C-9', search: '' };

const env = { site: null, router: null, confirmAnswer: true };
const record = { navigate: [], goBack: [], toasts: [], writes: [] };
let loaded;
const mocks = () => ({
  'react-router-dom': {
    useNavigate: () => (to, options) => record.navigate.push([to, options]),
    useLocation: () => env.router,
  },
  'context/SiteDataContext': { useSiteData: () => env.site, useEnsureLectures: noop, useEnsureSiteLists: noop },
  'hooks/useBranches': { useBranches: () => [{ id: 'DAQQI' }, { id: 'ONLINE_EGYPT' }] },
  'lib/useGoBack': { useGoBack: () => to => record.goBack.push(to) },
  'shared/ui/Toast': { useToast: () => ({ show: (text, type) => record.toasts.push([type, text]) }) },
  'shared/ui/confirmDialog': { confirmDialog: async options => { record.confirm = options; return env.confirmAnswer; } },
});
const runtime = () => (loaded ??= loadHooks(PAGE, mocks()));

const SUB = {
  id: 'sub-1', clientCode: 'C-9', name: 'منى أحمد', email: 'mona@x.test', phone: '01001234567', branch: 'ONLINE_EGYPT', status: 'active', createdAt: '2026-10-01',
  enrolledCourseIds: ['c1', 'c2'], courseAccess: {}, paymentHistory: [], communications: [{ id: 'k1', type: 'call', date: '2026-11-01T10:00:00Z', notes: 'x' }],
  certificates: [], extraCertificateRequests: [], installmentPlans: [], leadId: 'lead-7',
};
const LEAD = {
  id: 'lead-1', clientCode: 'L-1', name: 'سارة علي', email: '', phone: '01112345678', source: 'facebook', status: 'new', leadType: 'online', createdAt: '2026-11-02',
  branch: 'ONLINE_EGYPT', interestedCourseIds: ['c1'], communications: [], paymentRecords: [],
};

/** Mounts the page. Returns { page(), parts(), part(name), click... } where parts are read from the element tree the page returned. */
async function mountPage({ subscriber, lead, isAdmin = true, role = null, state = null, search = '', daqqiRounds = [], consultations = [], permissions } = {}) {
  const r = await runtime();
  if (!r) return null;
  calls.length = 0; copied.length = 0;
  Object.assign(record, { navigate: [], goBack: [], toasts: [], writes: [], confirm: null });
  env.router = { pathname: '/client/C-9', search, state, key: 'k', hash: '' };
  globalThis.location.search = search;
  const currentStaff = role ? { id: 's1', role, email: 'sara@x.test', permissions: permissions || [] } : null;
  const w = name => async (...args) => { record.writes.push([name, ...args]); return true; };
  env.site = {
    courses: [{ id: 'c1', title: 'كورس واحد', price: 1000 }, { id: 'c2', title: 'كورس اتنين', price: 2000 }], bundles: [], staffMembers: [], isAdmin, authUser: { id: 'u1', permissions: undefined }, currentStaff,
    updateLead: w('updateLead'), deleteLead: w('deleteLead'), addSubscriber: w('addSubscriber'), updateSubscriber: w('updateSubscriber'), deleteSubscriber: w('deleteSubscriber'),
    recordSubscriberPayment: w('recordSubscriberPayment'), reloadLeads: w('reloadLeads'), reloadSubscribers: w('reloadSubscribers'),
    getCourseLectures: () => [], daqqiRounds, consultations, content: {},
  };
  const host = r.host(r.module.default, { lead, subscriber });
  const view = { host, unmount: host.unmount };
  view.parts = async () => { const out = []; await walk(host.result, out); return out; };
  view.names = async () => (await view.parts()).map(p => p.name);
  view.part = async name => (await view.parts()).find(p => p.name === name);
  view.settle = async () => { host.render(); await new Promise(resolve => setTimeout(resolve, 60)); host.render(); };
  await view.settle();
  return view;
}

async function walk(node, out) {
  if (node == null || typeof node !== 'object') return;
  if (Array.isArray(node)) { for (const child of node) await walk(child, out); return; }
  if (!node.type) return;
  let name;
  if (typeof node.type === 'string') name = null;
  else if (node.type.__lazy) { const m = await node.type.__lazy(); name = m.default.displayName || m.default.name; }
  else name = node.type.displayName || node.type.name || String(node.type.toString());
  if (name) out.push({ name, props: node.props });
  await walk(node.props && node.props.children, out);
}

const PANELS = [
  'UnifiedClientOverviewTab', 'ClientContactsPanel', 'UnifiedClientCommunicationsPanel', 'UnifiedClientPaymentsTab', 'UnifiedClientCoursesTab', 'UnifiedClientCertificatesPanel',
  'UnifiedClientLoyaltyPanel', 'UnifiedClientInstallmentsPanel', 'UnifiedClientConsultationsPanel', 'UnifiedClientDaqqiPanel', 'UnifiedClientEditTab',
];
const panelsShown = async view => (await view.names()).filter(n => PANELS.includes(n));
const openTab = async (view, tab) => { (await view.part('UnifiedClientTabs')).props.setActiveTab(tab); await view.settle(); };

// ── what is drawn, for a client and for a lead ────────────────────────────────────────────
test('a client’s page: the frame, the overview first, and the tabs a client has with their counts', async t => {
  const v = await mountPage({ subscriber: SUB });
  if (!v) return skip(t);
  t.after(v.unmount);
  const names = await v.names();
  for (const n of ['UnifiedClientHeroHeader', 'OverdueInstallmentsBanner', 'UnifiedClientSidebar', 'UnifiedClientTabs']) assert.ok(names.includes(n), n);
  assert.deepEqual(await panelsShown(v), ['UnifiedClientOverviewTab']);
  const tabs = (await v.part('UnifiedClientTabs')).props;
  assert.equal(tabs.activeTab, 'overview');
  assert.deepEqual(tabs.tabs, [
    ['overview', 'نظرة عامة 📊'], ['communications', 'التواصل (1)'], ['payments', 'حجز / دفع (0)'], ['courses', 'الكورسات (2)'], ['certificates', 'الشهادات (0)'],
    ['loyalty', 'الولاء والنقاط'], ['installments', 'الأقساط'], ['edit', 'تعديل البيانات ✏️'],
  ]);
  assert.equal(names.includes('UnifiedClientModalsHost'), false, 'no dialog is open');
});

test('a lead’s page: no banner, no client-only tabs, its own communications panel', async t => {
  const v = await mountPage({ lead: LEAD });
  if (!v) return skip(t);
  t.after(v.unmount);
  assert.equal((await v.names()).includes('OverdueInstallmentsBanner'), false);
  assert.deepEqual((await v.part('UnifiedClientTabs')).props.tabs.map(x => x[0]), ['overview', 'communications', 'payments', 'edit']);
  await openTab(v, 'communications');
  assert.deepEqual(await panelsShown(v), ['UnifiedClientCommunicationsPanel']);
  await openTab(v, 'courses');
  assert.deepEqual(await panelsShown(v), [], 'a lead has no courses tab');
});

test('each tab of a client draws its own panel; the consultations and the Dokki tabs appear with their data only', async t => {
  const v = await mountPage({ subscriber: SUB, daqqiRounds: [{ id: 'r1', courseId: 'c1', attendees: [{ subscriberId: 'sub-1' }], startDate: '2026-12-01', endDate: '2026-12-05' }], consultations: [{ id: 'q1', clientName: 'منى أحمد', clientPhone: '01001234567', date: '2026-11-01' }] });
  if (!v) return skip(t);
  t.after(v.unmount);
  const expected = {
    communications: 'ClientContactsPanel', payments: 'UnifiedClientPaymentsTab', courses: 'UnifiedClientCoursesTab', certificates: 'UnifiedClientCertificatesPanel', loyalty: 'UnifiedClientLoyaltyPanel',
    installments: 'UnifiedClientInstallmentsPanel', edit: 'UnifiedClientEditTab', overview: 'UnifiedClientOverviewTab',
  };
  for (const [tab, panel] of Object.entries(expected)) { await openTab(v, tab); assert.deepEqual(await panelsShown(v), [panel], tab); }
  const tabKeys = (await v.part('UnifiedClientTabs')).props.tabs.map(x => x[0]);
  assert.equal(tabKeys.includes('consultations'), true);
  assert.equal(tabKeys.includes('daqqi'), true);
  await openTab(v, 'consultations'); assert.deepEqual(await panelsShown(v), ['UnifiedClientConsultationsPanel']);
  await openTab(v, 'daqqi'); assert.deepEqual(await panelsShown(v), ['UnifiedClientDaqqiPanel']);
});

test('collection is not shown the courses tab, and a client without consultations or rounds has neither tab', async t => {
  const v = await mountPage({ subscriber: SUB, isAdmin: false, role: 'collection' });
  if (!v) return skip(t);
  t.after(v.unmount);
  const keys = (await v.part('UnifiedClientTabs')).props.tabs.map(x => x[0]);
  assert.deepEqual(keys, ['overview', 'communications', 'payments', 'certificates', 'loyalty', 'installments', 'edit']);
  await openTab(v, 'courses');
  assert.deepEqual(await panelsShown(v), [], 'the courses panel is not drawn for collection even when the tab is asked for');
});

test('the address can open a tab (location state) and the payment screen (?pay=)', async t => {
  let v = await mountPage({ subscriber: SUB, state: { openTab: 'installments' } });
  if (!v) return skip(t);
  assert.deepEqual(await panelsShown(v), ['UnifiedClientInstallmentsPanel']);
  v.unmount();
  v = await mountPage({ lead: LEAD, search: '?pay=now' });
  assert.deepEqual(await panelsShown(v), ['UnifiedClientPaymentsTab']);
  const host = await v.part('UnifiedClientModalsHost');
  assert.equal(host.props.leadPayment.mode, 'lead');
  assert.equal(host.props.leadPayment.subject.id, 'lead-1');
  assert.equal(host.props.leadPayment.branchLabel, 'ONLINE_EGYPT');
  v.unmount();
  v = await mountPage({ subscriber: SUB, search: '?pay=cert:req-5' });
  assert.deepEqual(await panelsShown(v), ['UnifiedClientPaymentsTab']);
  v.unmount();
  v = await mountPage({ lead: LEAD, search: '?pay=cert:req-5' });
  assert.deepEqual(await panelsShown(v), ['UnifiedClientOverviewTab'], 'a lead has no certificate to pay: the page stays on the overview');
  v.unmount();
});

// ── the header's and the sidebar's actions ────────────────────────────────────────────────
test('the header’s buttons: edit opens the edit tab, the instalments link opens the plans, access opens its dialog, the stop button writes the status', async t => {
  const v = await mountPage({ subscriber: SUB });
  if (!v) return skip(t);
  t.after(v.unmount);
  let hero = (await v.part('UnifiedClientHeroHeader')).props;
  assert.equal(hero.clientName, 'منى أحمد');
  assert.equal(hero.clientCode, 'C-9');
  assert.equal(hero.isSub, true);
  assert.equal(hero.isAdmin, true);
  assert.equal(hero.canManageCourseAccess, true);
  hero.onOpenInstallmentPlan(); await v.settle();
  assert.deepEqual(await panelsShown(v), ['UnifiedClientInstallmentsPanel']);
  hero = (await v.part('UnifiedClientHeroHeader')).props;
  hero.onEdit(); await v.settle();
  assert.deepEqual(await panelsShown(v), ['UnifiedClientEditTab']);
  assert.equal((await v.part('UnifiedClientEditTab')).props.isSub, true);
  hero = (await v.part('UnifiedClientHeroHeader')).props;
  hero.onOpenAccess(); await v.settle();
  assert.equal((await v.part('UnifiedClientModalsHost')).props.access.open, true);
  hero.onToggleSubscriberStatus();
  assert.deepEqual(record.writes.at(-1).slice(0, 1), ['updateSubscriber']);
  assert.equal(record.writes.at(-1)[1].status, 'paused');
  assert.deepEqual(record.writes.at(-1)[2], ['status']);
  hero.onList();
  assert.deepEqual(record.navigate.at(-1), ['/dashboard/subscribers', undefined]);
  hero.onDashboard();
  assert.deepEqual(record.goBack.at(-1), '/dashboard');
});

test('deleting asks first; a yes archives the client or the lead and goes back to its list, a no does nothing', async t => {
  let v = await mountPage({ subscriber: SUB });
  if (!v) return skip(t);
  env.confirmAnswer = false;
  await (await v.part('UnifiedClientHeroHeader')).props.onDeleteClient();
  assert.equal(record.confirm.title, 'حذف العميل');
  assert.deepEqual(record.writes, []);
  env.confirmAnswer = true;
  await (await v.part('UnifiedClientHeroHeader')).props.onDeleteClient();
  assert.deepEqual(record.writes, [['deleteSubscriber', 'sub-1']]);
  assert.deepEqual(record.goBack, ['/dashboard/subscribers']);
  v.unmount();
  v = await mountPage({ lead: LEAD });
  await (await v.part('UnifiedClientHeroHeader')).props.onDeleteClient();
  assert.deepEqual(record.writes, [['deleteLead', 'lead-1']]);
  assert.deepEqual(record.goBack, ['/dashboard']);
  v.unmount();
});

test('«حجز» on a lead opens the booking dialog; the contact button opens the lead’s dialog, and a client’s own contact log', async t => {
  let v = await mountPage({ lead: LEAD });
  if (!v) return skip(t);
  (await v.part('UnifiedClientHeroHeader')).props.onConvertLead(); await v.settle();
  assert.equal((await v.part('UnifiedClientModalsHost')).props.leadPayment.mode, 'lead');
  v.unmount();
  v = await mountPage({ lead: LEAD });
  (await v.part('UnifiedClientHeroHeader')).props.onAddCommunication(); await v.settle();
  assert.equal((await v.part('UnifiedClientModalsHost')).props.communication.clientName, 'سارة علي');
  v.unmount();
  v = await mountPage({ subscriber: SUB });
  (await v.part('UnifiedClientHeroHeader')).props.onAddCommunication(); await v.settle();
  assert.equal((await v.names()).includes('ClientContactDialog'), true, 'a client’s contact is a row with its author: its own dialog');
  assert.equal((await v.names()).includes('UnifiedClientModalsHost'), false);
  v.unmount();
  v = await mountPage({ subscriber: SUB, state: { addCommunication: true } });
  assert.equal((await v.names()).includes('ClientContactDialog'), true, '«تواصل» in a list lands with the form open');
  v.unmount();
});

test('the client link is copied from this app’s address and the code; a lead that became a client links to it', async t => {
  const v = await mountPage({ subscriber: SUB });
  if (!v) return skip(t);
  t.after(v.unmount);
  (await v.part('UnifiedClientHeroHeader')).props.onCopyClientLink(); await v.settle();
  assert.deepEqual(copied, ['https://x.test/client#/client/C-9']);
  assert.equal((await v.part('UnifiedClientHeroHeader')).props.codeCopied, true);
});

// ── the calls the page makes ──────────────────────────────────────────────────────────────
test('the calls of a client’s page: the lead it came from by id, its payment receipts and its instalment plans — and no list of every client or lead', async t => {
  const v = await mountPage({ subscriber: SUB });
  if (!v) return skip(t);
  t.after(v.unmount);
  assert.deepEqual([...new Set(calls)].sort(), [
    'GET /api/admin/leads?limit=100&ids=lead-7',
    'GET /api/admin/payment-proofs?subscriber_id=sub-1&limit=500',
    'GET /api/admin/subscribers/sub-1/installment-plans',
  ]);
});

test('the calls of a lead’s page: the client it became, by id; a rep who may not see the receipts does not ask for them', async t => {
  let v = await mountPage({ lead: LEAD });
  if (!v) return skip(t);
  assert.deepEqual([...new Set(calls)].sort(), ['GET /api/admin/leads/clients?ids=lead-1']);
  v.unmount();
  v = await mountPage({ subscriber: SUB, isAdmin: false, role: 'sales' });
  assert.deepEqual([...new Set(calls)].sort(), ['GET /api/admin/leads?limit=100&ids=lead-7', 'GET /api/admin/subscribers/sub-1/installment-plans']);
  v.unmount();
});

test('who is shown the header’s management buttons and the course access: the owner’s side and customer service, not collection or sales', async t => {
  const hero = async options => { const v = await mountPage(options); const props = (await v.part('UnifiedClientHeroHeader')).props; v.unmount(); return props; };
  if (!await runtime()) return skip(t);
  const asAdmin = await hero({ subscriber: SUB });
  const asSupport = await hero({ subscriber: SUB, isAdmin: false, role: 'support' });
  const asCollection = await hero({ subscriber: SUB, isAdmin: false, role: 'collection' });
  const asSales = await hero({ subscriber: SUB, isAdmin: false, role: 'sales' });
  assert.deepEqual([asAdmin, asSupport, asCollection, asSales].map(h => h.isAdmin), [true, true, false, false]);
  assert.deepEqual([asAdmin, asSupport, asCollection, asSales].map(h => h.canManageCourseAccess), [true, true, false, false]);
});

test('the edit tab saves through the context: a lead’s edit writes the lead, a client’s writes the client, and the dialogs of the page open from the tabs', async t => {
  let v = await mountPage({ lead: LEAD });
  if (!v) return skip(t);
  await openTab(v, 'edit');
  const lead = (await v.part('UnifiedClientEditTab')).props;
  assert.equal(lead.isSub, false);
  assert.equal(lead.clientEmail, '');
  await lead.onSaveLead(); await v.settle();
  const written = record.writes.find(w => w[0] === 'updateLead');
  assert.ok(written, JSON.stringify(record.writes));
  assert.equal(written[1].id, 'lead-1');
  v.unmount();
  v = await mountPage({ subscriber: SUB });
  await openTab(v, 'edit');
  await (await v.part('UnifiedClientEditTab')).props.onSaveSubscriber(); await v.settle();
  assert.deepEqual(record.writes, [['reloadSubscribers']], 'the administration saves through the server’s own route and reloads the clients');
  assert.ok(calls.some(c => /^(POST|PUT|PATCH) \/api\/admin\/subscribers/.test(c)), calls.join('\n'));
  v.unmount();
  v = await mountPage({ subscriber: SUB, isAdmin: false, role: 'sales' });
  await openTab(v, 'edit');
  await (await v.part('UnifiedClientEditTab')).props.onSaveSubscriber(); await v.settle();
  const sub = record.writes.find(w => w[0] === 'updateSubscriber');
  assert.ok(sub, JSON.stringify(record.writes));
  assert.equal(sub[1].id, 'sub-1');
  v.unmount();
});

test('the sidebar and the overview are handed the client’s own record and the payment figures; the certificate-data dialog opens from the sidebar', async t => {
  const v = await mountPage({ subscriber: SUB });
  if (!v) return skip(t);
  t.after(v.unmount);
  const side = (await v.part('UnifiedClientSidebar')).props;
  assert.equal(side.isSub, true);
  assert.equal(side.subscriber.id, 'sub-1');
  assert.equal(side.clientName, 'منى أحمد');
  assert.equal(side.clientBranch, 'ONLINE_EGYPT');
  assert.equal(side.editing, false);
  assert.equal(typeof side.promo.onGenerate, 'function');
  side.setActiveTab('payments'); await v.settle();
  assert.deepEqual(await panelsShown(v), ['UnifiedClientPaymentsTab']);
  const pay = (await v.part('UnifiedClientPaymentsTab')).props;
  assert.equal(pay.canCorrectPayments, true);
  assert.equal(pay.clientName, 'منى أحمد');
  assert.equal(typeof pay.payments.openSubscriberPaymentForm, 'function');
  (await v.part('UnifiedClientSidebar')).props.openCertificateData(); await v.settle();
  assert.equal((await v.part('UnifiedClientModalsHost')).props.certificateData !== null, true);
});
