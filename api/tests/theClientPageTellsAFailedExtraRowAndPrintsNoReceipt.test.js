'use strict';

// QA report, 12 Dec 2026, item 7: on the client's page, when an added row (a
// carnet, a book, a second course) was refused after the main payment went
// in, the save closed the dialog and returned as if all went well, so the
// dialog printed a receipt for rows never recorded. The main payment also
// left out the branch the dialog shows and a price the desk changed on an
// instalment. Now the failure is thrown to the dialog (no receipt), and the
// branch and the changed price are sent.
//
// Draws the client page's own hook once (bundled with the admin's esbuild,
// tests/_renderAdmin.js) and calls the save it returns; skipped where the
// admin's packages are not installed.

const test = require('node:test');
const assert = require('node:assert/strict');
const { renderAdmin } = require('./_renderAdmin');

const drawn = renderAdmin('admin/pages/unified-client/useUnifiedClientPayments.ts');

function pageWith(recordSubscriberPayment) {
  const { module, React, markup } = drawn;
  let model;
  const Probe = () => {
    model = module.useUnifiedClientPayments({
      subscriber: { id: 'sub-1', name: 'منى', branch: 'ONLINE_EGYPT', email: '', enrolledCourseIds: ['c-1'], paymentHistory: [] },
      subscribers: [], staffMembers: [], currentStaff: { id: 'st-1', name: 'Fatma' }, authUser: null,
      courses: [{ id: 'c-1', title: 'كورس', price: { EGP: 3000 } }], bundles: [], canSeePlans: false, isSaving: false, setIsSaving: () => {},
      addSubscriber: async () => true, recordSubscriberPayment, reloadLeads: async () => {}, reloadSubscribers: async () => {},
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
  const recorded = [];
  const page = pageWith(async (_id, payment) => {
    if (payment.paymentType === 'carneh') throw new Error('refused');
    recorded.push(payment);
    return { status: 'paid' };
  });
  await assert.rejects(page.handlePayModalSubmit(draft), /متدوسش حفظ تاني/);
  assert.equal(recorded.length, 1, 'the main payment went in');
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
