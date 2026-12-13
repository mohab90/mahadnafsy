'use strict';

// QA report, 12 Dec 2026, item 2: a lead's payment with more than one item and
// an operation number recorded the first item alone. Every item carried the
// same operation number, which is unique across all payments, so the second
// was refused with 409, and saving again was refused as a duplicate. The
// client's own payment already gave the number to its first item only; the
// lead's now does the same, and the others name it in their notes.
//
// Runs the admin's own handler (bundled with its esbuild); skipped where the
// admin's packages are not installed.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { ROOT } = require('./support/repo');

function load(entry) {
  let esbuild;
  try { esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild')); } catch { return null; }
  const out = esbuild.buildSync({
    entryPoints: [path.join(ROOT, entry)], bundle: true, write: false, format: 'cjs', platform: 'node', logLevel: 'silent',
    nodePaths: [path.join(ROOT, 'admin', 'node_modules')], define: { 'import.meta.env': '{}' }, jsx: 'automatic',
  });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module, module.exports, require);
  return module.exports;
}
const handlers = load('admin/pages/dashboard/dashboardPaymentHandlers.ts');

const lead = { id: 'lead-1', name: 'منى', email: 'mona@example.com' };
const base = {
  currency: 'EGP', customExpected: '', discountPct: '', note: '', paymentMethod: 'instapay', date: '2026-12-12',
  transactionId: 'TX-778899', fromAccountNumber: '01011112222', senderName: 'Mona', nationalId: '', branch: '', email: '',
};

async function save(draft) {
  const realFetch = globalThis.fetch;
  // The lead is already a client, so the items go through the desk's own saves: one receipt for several, recordSubscriberPayment for one.
  globalThis.fetch = async () => new Response(JSON.stringify({ clients: { 'lead-1': { id: 'sub-1', clientCode: 'C1' } } }), {
    status: 200, headers: { 'content-type': 'application/json' },
  });
  const hadStorage = 'localStorage' in globalThis;
  if (!hadStorage) globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  const recorded = [];
  // How many items each whole-receipt save carried (13 Dec 2026: a receipt is saved whole or not at all).
  const receipts = [];
  recorded.receipts = receipts;
  try {
    await handlers.handleLeadPaymentFn(draft, {
      leadPayRow: lead, bundles: [], courses: [{ id: 'c-1', title: 'كورس', price: { EGP: 3000 } }, { id: 'c-2', title: 'كورس 2', price: { EGP: 2000 } }],
      branchLabelMap: {}, recordSubscriberPayment: async (_id, payment) => { recorded.push(payment); return { status: 'paid' }; }, recordSubscriberReceipt: async (_id, payments) => { receipts.push(payments.length); recorded.push(...payments); return payments.map(() => ({ status: 'paid' })); },
      reloadLeads: async () => {}, reloadSubscribers: async () => {}, notify: () => {}, currentStaff: { id: 'st-1', name: 'Fatma' },
      isAdmin: true, isSalesOnly: false, isDaqqiManager: false, isReceptionDaqqi: false, fetchSalesData: async () => {}, setActiveTab: () => {},
    });
  } finally {
    globalThis.fetch = realFetch;
    if (!hadStorage) delete globalThis.localStorage;
  }
  return recorded;
}

test('a course with a carnet: the course carries the operation number, the carnet names it', { skip: !handlers }, async () => {
  const recorded = await save({ ...base, paymentType: 'course', bookingType: 'new_booking', courseId: 'c-1', amount: '3000',
    extraItems: [{ type: 'carneh', label: 'كارنيه', amount: '150' }] });
  assert.equal(recorded.length, 2);
  assert.deepEqual(recorded.receipts, [2], 'the course and the carnet go in one receipt, saved whole or not at all');
  assert.deepEqual(recorded.map(payment => payment.transactionId), ['TX-778899', undefined]);
  assert.match(recorded[1].note, /TX-778899/, 'the second item still names the number');
  assert.equal(recorded[1].senderName, 'Mona', 'who sent the money is true of every item');
});

test('two courses: only the first carries the operation number', { skip: !handlers }, async () => {
  const recorded = await save({ ...base, paymentType: 'course', bookingType: 'new_booking', courseId: 'c-1', amount: '3000',
    extraItems: [{ type: 'course', label: '', amount: '2000', courseId: 'c-2' }] });
  assert.deepEqual(recorded.map(payment => [payment.courseId, payment.transactionId]), [['c-1', 'TX-778899'], ['c-2', undefined]]);
});

test('a single item keeps its operation number', { skip: !handlers }, async () => {
  const recorded = await save({ ...base, paymentType: 'books', amount: '200', courseId: '', extraItems: [] });
  assert.deepEqual(recorded.map(payment => payment.transactionId), ['TX-778899']);
});
