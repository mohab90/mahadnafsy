'use strict';
/**
 * Two of the dashboard's hooks run on their own, with the same hook runtime as dashboardModelPinned.test.js: what the frame loads for the screen on show and how an
 * employee's panel is kept fresh (polling every two minutes, on return to the tab), and «قاعدة العملاء»'s book button (the row is read from the server by id).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadHooks } = require('./support/hookRuntime');

const skip = t => t.skip('admin dependencies are not installed here');

// ── the loading hook ──────────────────────────────────────────────────────────────────────
function documentStub() {
  const listeners = {};
  globalThis.document = {
    visibilityState: 'visible',
    addEventListener: (name, fn) => { (listeners[name] ||= []).push(fn); },
    removeEventListener: (name, fn) => { listeners[name] = (listeners[name] || []).filter(f => f !== fn); },
  };
  return listeners;
}

function timers() {
  const intervals = [];
  const realSet = globalThis.setInterval; const realClear = globalThis.clearInterval;
  globalThis.setInterval = (fn, ms) => { const entry = { fn, ms, cleared: false }; intervals.push(entry); return entry; };
  globalThis.clearInterval = entry => { if (entry) entry.cleared = true; };
  return { intervals, restore: () => { globalThis.setInterval = realSet; globalThis.clearInterval = realClear; } };
}

const baseArgs = rec => ({
  activeTab: 'leads', onProfilePage: false, isNonAdminStaff: false, usesStaffScopedData: false, readsOwnPayments: false, mayReadLeads: true, mayReadClients: true,
  loadFullCrmData: () => rec.push('crm'), loadFullLeads: () => rec.push('leads'), loadFullSubscribers: () => rec.push('subscribers'),
  ensureSiteLists: lists => rec.push(['lists', [...lists]]), holdSiteLists: lists => { rec.push(['hold', [...lists]]); return () => rec.push(['release', [...lists]]); }, fetchSalesData: () => rec.push('sales'), fetchSalesDataIfStale: ms => rec.push(['stale', ms]),
});

test('the loading hook asks for the screen’s lists, fetches the employee data once, and not a thing for a profile page’s lists', async t => {
  const r = await loadHooks('admin/pages/dashboard/shell/useDashboardLoading.ts');
  if (!r) return skip(t);
  documentStub();
  const clock = timers();
  t.after(clock.restore);
  const rec = [];
  const host = r.host(r.module.useDashboardLoading, baseArgs(rec));
  host.render();
  assert.deepEqual(rec, [['lists', []], ['hold', []], 'sales']);
  host.unmount();
  assert.deepEqual(rec.at(-1), ['release', []], 'the screen lets its lists go when it closes, so the background refresh stops keeping them (P12)');

  const onProfile = [];
  const profile = r.host(r.module.useDashboardLoading, { ...baseArgs(onProfile), onProfilePage: true });
  profile.render();
  assert.deepEqual(onProfile, ['sales'], 'a client’s page under the menu loads no list');
  profile.unmount();
});

test('the loading hook polls every 2 minutes while the tab is in front, refreshes on return, and stops on unmount', async t => {
  const r = await loadHooks('admin/pages/dashboard/shell/useDashboardLoading.ts');
  if (!r) return skip(t);
  const listeners = documentStub();
  const clock = timers();
  t.after(clock.restore);
  const rec = [];
  const host = r.host(r.module.useDashboardLoading, baseArgs(rec));
  host.render();
  rec.length = 0;
  assert.equal(clock.intervals.length, 1);
  assert.equal(clock.intervals[0].ms, 2 * 60 * 1000);
  clock.intervals[0].fn();
  assert.deepEqual(rec, [['stale', 110 * 1000]]);
  globalThis.document.visibilityState = 'hidden';
  clock.intervals[0].fn();
  listeners.visibilitychange.forEach(fn => fn());
  assert.deepEqual(rec, [['stale', 110 * 1000]], 'a hidden tab asks nothing');
  globalThis.document.visibilityState = 'visible';
  listeners.visibilitychange.forEach(fn => fn());
  assert.deepEqual(rec.at(-1), ['stale', 2 * 60 * 1000]);
  host.unmount();
  assert.equal(clock.intervals[0].cleared, true);
  assert.deepEqual(listeners.visibilitychange, []);
});

test('the loading hook re-asks for the lists when the screen changes', async t => {
  const r = await loadHooks('admin/pages/dashboard/shell/useDashboardLoading.ts');
  if (!r) return skip(t);
  documentStub();
  const clock = timers();
  t.after(clock.restore);
  const rec = [];
  const host = r.host(r.module.useDashboardLoading, n => ({ ...baseArgs(rec), activeTab: n === 0 ? 'leads' : 'online_clients' }));
  host.render();
  host.render();
  assert.deepEqual(rec.filter(x => Array.isArray(x) && x[0] === 'lists'), [['lists', []], ['lists', ['daqqiRounds']]]);
  host.unmount();
});

// ── the book button ───────────────────────────────────────────────────────────────────────
test('«حجز» in قاعدة العملاء reads the client or the lead by id and opens the payment dialog with its draft; a failed read is a toast', async t => {
  const reads = [];
  let subAnswer = [{ id: 'sub-1', name: 'منى', phone: '0100', enrolledCourseIds: [], paymentHistory: [] }];
  let leadAnswer = [{ id: 'lead-1', name: 'سارة', phone: '0111' }];
  const r = await loadHooks('admin/pages/dashboard/shell/useClientDbBooking.ts', {
    useClientsByIds: { fetchClientsByIds: async ids => { reads.push(['subscriber', ids]); if (subAnswer === 'fail') throw new Error('x'); return subAnswer; } },
    'lib/mysqlapi': { mysqlAdmin: { listLeadsByIds: async ids => { reads.push(['lead', ids]); return leadAnswer; } } },
    crmRows: { normalizeLeads: rows => rows },
  });
  if (!r) return skip(t);
  const set = {}; const toasts = [];
  const deps = {
    toastShow: (text, type) => toasts.push([type, text]),
    setSubPayRow: row => { set.subRow = row; }, setSubPayDraft: draft => { set.subDraft = draft; },
    setLeadPayRow: row => { set.leadRow = row; }, setLeadPayDraft: draft => { set.leadDraft = draft; },
  };
  const host = r.host(r.module.useClientDbBooking, deps);
  const { handleClientDbBook } = host.render();
  await handleClientDbBook('sub-1', 'subscriber');
  assert.deepEqual(reads, [['subscriber', ['sub-1']]]);
  assert.equal(set.subRow.id, 'sub-1');
  assert.ok(set.subDraft, 'the dialog opens with a draft for the client');
  await handleClientDbBook('lead-1', 'lead');
  assert.deepEqual(reads.at(-1), ['lead', ['lead-1']]);
  assert.equal(set.leadRow.id, 'lead-1');
  assert.ok(set.leadDraft);
  assert.deepEqual(toasts, []);
  subAnswer = 'fail'; leadAnswer = [];
  await handleClientDbBook('gone', 'subscriber');
  await handleClientDbBook('gone', 'lead');
  assert.deepEqual(toasts, [['error', 'تعذّر فتح العميل — جرّب تاني'], ['error', 'تعذّر فتح العميل المحتمل — جرّب تاني']]);
});

// ── the payment hook ──────────────────────────────────────────────────────────────────────
test('the payment saves hand the handlers exactly the values they need, loaded on first use', async t => {
  const calls = [];
  const r = await loadHooks('admin/pages/dashboard/shell/useDashboardPayments.ts', {
    dashboardPaymentHandlers: { handleSubPaymentFn: async (draft, deps) => { calls.push(['sub', draft, Object.keys(deps).sort()]); }, handleLeadPaymentFn: async (draft, deps) => { calls.push(['lead', draft, Object.keys(deps).sort()]); } },
  });
  if (!r) return skip(t);
  const host = r.host(r.module.useDashboardPayments, { notify() {}, subPayRow: null, leadPayRow: null, subscribers: [], bundles: [], courses: [], branchLabelMap: {}, currentStaff: null, isAdmin: true, isSalesOnly: false, isDaqqiManager: false, isReceptionDaqqi: false, recordSubscriberPayment() {}, recordSubscriberReceipt() {}, reloadLeads() {}, reloadSubscribers() {}, fetchSalesData() {}, setActiveTab() {} });
  const { handleSubPayment, handleLeadPayment } = host.render();
  await handleSubPayment({ a: 1 });
  await handleLeadPayment({ b: 2 });
  assert.deepEqual(calls[0], ['sub', { a: 1 }, ['bundles', 'courses', 'currentStaff', 'notify', 'recordSubscriberPayment', 'recordSubscriberReceipt', 'reloadSubscribers', 'subPayRow', 'subscribers']]);
  assert.deepEqual(calls[1], ['lead', { b: 2 }, [
    'branchLabelMap', 'bundles', 'courses', 'currentStaff', 'fetchSalesData', 'isAdmin', 'isDaqqiManager', 'isReceptionDaqqi', 'isSalesOnly', 'leadPayRow', 'notify',
    'recordSubscriberPayment', 'recordSubscriberReceipt', 'reloadLeads', 'reloadSubscribers', 'setActiveTab',
  ]]);
});
