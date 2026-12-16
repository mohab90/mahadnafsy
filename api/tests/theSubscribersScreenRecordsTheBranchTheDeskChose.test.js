'use strict';

// QA item 7 left one path behind, and the owner asked on 13 Dec 2026 to fix it at
// once («صلحها فورا»): the payment dialog on the subscribers screen
// (handleSubPaymentFn) never sent the branch the desk picked, so the server
// filed every payment under the client's own branch. Every payment of the save,
// added rows included, now carries the dialog's branch.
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

const client = { id: 'sub-1', name: 'منى', branch: 'ONLINE_EGYPT', paymentHistory: [], enrolledCourseIds: ['c-1'] };
const base = {
  paymentType: 'course', bookingType: 'installment', courseId: 'c-1', amount: '1000', currency: 'EGP', customExpected: '', discountPct: '',
  note: '', paymentMethod: 'cash', date: '2026-12-13', transactionId: '', fromAccountNumber: '', senderName: '', nationalId: '', email: '',
  extraItems: [{ type: 'carneh', label: 'كارنيه', amount: '150' }],
};

async function save(draft) {
  const hadWindow = 'window' in globalThis; const hadStorage = 'localStorage' in globalThis;
  if (!hadWindow) globalThis.window = { dispatchEvent: () => true, addEventListener: () => {} };
  if (!hadStorage) globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  const recorded = [];
  // How many items each whole-receipt save carried (13 Dec 2026: a receipt is saved whole or not at all).
  const receipts = [];
  recorded.receipts = receipts;
  try {
    await handlers.handleSubPaymentFn(draft, {
      subPayRow: client, subscribers: [client], bundles: [], courses: [{ id: 'c-1', title: 'كورس', price: { EGP: 3000 } }],
      recordSubscriberPayment: async (_id, payment) => { recorded.push(payment); return { status: 'paid' }; },
      recordSubscriberReceipt: async (_id, payments) => { receipts.push(payments.length); recorded.push(...payments); return payments.map(() => ({ status: 'paid' })); },
      reloadSubscribers: async () => {}, notify: () => {}, currentStaff: { id: 'st-1', name: 'Fatma' },
    });
  } finally {
    if (!hadWindow) delete globalThis.window;
    if (!hadStorage) delete globalThis.localStorage;
  }
  return recorded;
}

test('an instalment taken at the Dokki desk is filed under Dokki, the added carnet too', { skip: !handlers }, async () => {
  const recorded = await save({ ...base, branch: 'DAQQI' });
  assert.equal(recorded.length, 2);
  assert.deepEqual(recorded.map(payment => payment.branch), ['DAQQI', 'DAQQI']);
  assert.deepEqual(recorded.receipts, [2], 'the instalment and the carnet are one receipt');
});

test('a dialog with no branch sends none, so the server keeps the client\'s own', { skip: !handlers }, async () => {
  const recorded = await save({ ...base, branch: '' });
  assert.ok(recorded.every(payment => !('branch' in payment)));
});
