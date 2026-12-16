'use strict';

// QA report, 12 Dec 2026, item 6: «إضافة دخل» sent the main payment alone and
// without its certificate details, so a certificate paid there was refused (no
// type, no name or dates for a new request); «التسجيلات» left out the
// transaction number, the date and whether it was an instalment; both dropped
// every added row without a word. Both screens now build their payments with
// lib/clientPaymentEntries.ts, which adds the rows through
// lib/extraPaymentEntries.ts as the client's page does.
//
// Runs the admin's own code (bundled with its esbuild); skipped where the
// admin's packages are not installed.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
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
const builder = fs.existsSync(path.join(ROOT, 'admin/lib/clientPaymentEntries.ts'))
  ? load('admin/lib/clientPaymentEntries.ts') : null;

const draft = {
  paymentType: 'certificate', bookingType: '', currency: 'EGP', courseId: 'c-1', amount: '700', customExpected: '', discountPct: '',
  certType: 'institute', certReqId: '', nameEn: 'Mona Ahmed Hassan', courseStartDate: '2026-10-01', courseEndDate: '2026-11-30',
  itemTitle: '', note: 'من الحسابات', paymentMethod: 'instapay', date: '2026-12-12', transactionId: 'TX-5544', fromAccountNumber: '0100',
  senderName: 'Mona',
  extraItems: [
    { type: 'carneh', label: 'كارنيه', amount: '150' },
    { type: 'certificate', label: 'البورد الأمريكي', amount: '700', certType: 'american_board' },
  ],
};

test('both screens build their payments with the shared builder and record every row in one receipt', () => {
  // 13 Dec 2026, the owner: «خلي كل الإيصال مع بعضه» — every row goes in one save, kept whole or not at all.
  for (const [file, save] of [
    ['admin/pages/dashboard/tabs/financial/useIncomeForm.ts', /recordSubscriberReceipt\(sub\.id, entries\)/],
    ['admin/pages/dashboard/tabs/RegistrationsTab.tsx', /mysqlAdmin\.saveReceipt\(\{ subscriber_id: subscriberId \}, entries/],
  ]) {
    const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
    assert.match(source, /clientPaymentEntries\(/, file);
    assert.match(source, save, `${file} records the added rows with the main payment`);
  }
});

test('a certificate paid on the income screen carries its type, name and dates', { skip: !builder }, () => {
  const [main] = builder.clientPaymentEntries(draft, { courses: [], bundles: [], now: 1 });
  assert.equal(main.paymentType, 'certificate');
  assert.equal(main.certType, 'institute');
  assert.equal(main.nameEn, 'Mona Ahmed Hassan');
  assert.equal(main.transactionId, 'TX-5544');
});

test('every added row is a payment of its own, without the operation number', { skip: !builder }, () => {
  const [, ...extras] = builder.clientPaymentEntries(draft, { courses: [], bundles: [], now: 1 });
  assert.deepEqual(extras.map(entry => [entry.paymentType, entry.amount, entry.certType]), [
    ['carneh', 150, undefined], ['certificate', 700, 'american_board'],
  ]);
  assert.ok(extras.every(entry => entry.transactionId === undefined), 'the number is unique: the main payment carries it');
  assert.ok(extras.every(entry => /TX-5544/.test(entry.note)), 'and the rows name it');
  assert.ok(extras.every(entry => entry.senderName === 'Mona'));
});

test('a booking from a registration keeps its transaction number, date, instalment flag and branch', { skip: !builder }, () => {
  const [main] = builder.clientPaymentEntries({ ...draft, paymentType: 'course', bookingType: 'installment', certType: '', extraItems: [] },
    { courses: [], bundles: [], branch: 'ONLINE_EGYPT', now: 1 });
  assert.deepEqual([main.transactionId, main.at, main.isInstallment, main.branch, main.courseId], ['TX-5544', '2026-12-12', true, 'ONLINE_EGYPT', 'c-1']);
  assert.equal(main.certType, undefined, 'a course payment carries no certificate fields');
});
