'use strict';

// QA report, 12 Dec 2026, item 7: on the client's page, when an added row (a
// carnet, a book, a second course) was refused after the main payment went
// in, the save closed the dialog and returned as if all went well, so the
// dialog printed a receipt for rows never recorded. The main payment also
// left out the branch the dialog shows and a price the desk changed on an
// instalment. Now the failure is thrown to the dialog (no receipt), and the
// branch and the changed price are sent. Since 13 Dec 2026 (the owner: «خلي كل
// الإيصال مع بعضه») the main payment and its added rows are one receipt, saved
// whole or not at all, so a refused row leaves nothing recorded.
//
// Draws the client page's own hook once (bundled with the admin's esbuild,
// tests/_renderAdmin.js) and calls the save it returns; skipped where the
// admin's packages are not installed.

const test = require('node:test');
const assert = require('node:assert/strict');
const { renderAdmin } = require('./_renderAdmin');

const drawn = renderAdmin('admin/pages/unified-client/useUnifiedClientPayments.ts');

// The one save stands in for both: a single payment, or each item of a receipt saved whole (a refused item refuses them all).
function pageWith(recordOne, receipts = []) {
  const recordSubscriberPayment = recordOne;
  const recordSubscriberReceipt = async (id, payments) => {
    receipts.push(payments.map(payment => payment.paymentType));
    const kept = [];
    for (const payment of payments) kept.push(await recordOne(id, payment, kept));
    return kept;
  };
  const { module, React, markup } = drawn;
  let model;
  const Probe = () => {
    model = module.useUnifiedClientPayments({
      subscriber: { id: 'sub-1', name: 'منى', branch: 'ONLINE_EGYPT', email: '', enrolledCourseIds: ['c-1'], paymentHistory: [] },
      subscribers: [], staffMembers: [], currentStaff: { id: 'st-1', name: 'Fatma' }, authUser: null,
      courses: [{ id: 'c-1', title: 'كورس', price: { EGP: 3000 } }], bundles: [], canSeePlans: false, isSaving: false, setIsSaving: () => {},
      addSubscriber: async () => true, recordSubscriberPayment, recordSubscriberReceipt, reloadLeads: async () => {}, reloadSubscribers: async () => {},
    });
    return null;
  };
  markup(React.createElement(Probe));
  return model;
}

const draft = {
  paymentType: 'course', bookingType: 'installment', currency: 'EGP', courseId: 'c-1', amount: '1000', customExpected: '2500',
  customPriceOn: true, discountPct: '', note: '', paymentMethod: 'cash', date: '2026-12-12', transactionId: '', fromAccountNumber: '',
  senderName: '', branch: 'DAQQI', certType: '', certReqId: '', itemTitle: '',
  extraItems: [{ type: 'carneh', label: 'كارنيه', amount: '150' }],
};

function withWindow(run) {
  const had = 'window' in globalThis;
  const events = [];
  if (!had) globalThis.window = { dispatchEvent: event => { events.push(event); return true; } };
  return Promise.resolve().then(() => run(events)).finally(() => { if (!had) delete globalThis.window; });
}

test('a refused added row reaches the dialog as an error, so no receipt is printed', { skip: !drawn }, () => withWindow(async () => {
  // Both rows go in one save, which the server keeps whole or rolls back whole (tests/integration/aReceiptIsSavedWholeOrNotAtAll).
  const receipts = [];
  const page = pageWith(async (_id, payment) => {
    if (payment.paymentType === 'carneh') throw new Error('refused');
    return { status: 'paid' };
  }, receipts);
  await assert.rejects(page.handlePayModalSubmit(draft), /refused/);
  assert.deepEqual(receipts, [['course', 'carneh']], 'the main payment and the carnet were one receipt, not two saves');
}));

test('the main payment carries the branch shown and the instalment price the desk changed', { skip: !drawn }, () => withWindow(async () => {
  const recorded = [];
  const page = pageWith(async (_id, payment) => { recorded.push(payment); return { status: 'paid' }; });
  await page.handlePayModalSubmit(draft);
  const [main, carnet] = recorded;
  assert.deepEqual([main.branch, main.courseExpected, main.customPrice, main.isInstallment], ['DAQQI', 2500, true, true]);
  assert.equal(carnet.branch, 'DAQQI', 'the added row was taken at the same desk');
}));

test('an instalment whose price the desk left alone sends none', { skip: !drawn }, () => withWindow(async () => {
  const recorded = [];
  const page = pageWith(async (_id, payment) => { recorded.push(payment); return { status: 'paid' }; });
  await page.handlePayModalSubmit({ ...draft, customExpected: '', customPriceOn: false, extraItems: [] });
  assert.equal(recorded[0].courseExpected, undefined);
  assert.equal(recorded[0].customPrice, undefined);
}));
