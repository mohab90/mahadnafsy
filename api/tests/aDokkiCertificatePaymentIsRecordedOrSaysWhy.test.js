'use strict';
// QA item 1: the Dokki desk's payment dropped the certificate type and the new request's details before sending, the server refused it
// (CERTIFICATE_TYPE_REQUIRED), and the screen told the error, swallowed it and showed a receipt for money never recorded.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { renderAdmin } = require('./_renderAdmin');

const ROOT = path.join(__dirname, '..', '..');
const drawn = renderAdmin('admin/pages/dashboard/tabs/daqqi/daqqiPayment.ts');
const skip = !drawn && "the admin's dependencies are not installed";
const catalogue = { courses: [{ id: 'c1', price: { EGP: 1000 } }], bundles: [] };
const draft = extra => ({ amount: '300', currency: 'EGP', paymentType: 'certificate', bookingType: 'full', courseId: 'c1', date: '2026-12-13', extraItems: [], ...extra });

test('a certificate paid at the desk carries its type and the new request\'s name and dates', { skip }, () => {
  const [line] = drawn.module.buildDaqqiPaymentEntries(draft({ certType: 'INSTITUTE', nameEn: 'Mona Ahmed Ali', courseStartDate: '2026-09-01', courseEndDate: '2026-11-30', daqqiRoundId: 'r1' }), 300, 'DAQQI', catalogue);
  assert.equal(line.certType, 'INSTITUTE');
  assert.equal(line.nameEn, 'Mona Ahmed Ali');
  assert.deepEqual([line.courseStartDate, line.courseEndDate, line.daqqiRoundId], ['2026-09-01', '2026-11-30', 'r1']);
});

test('one paid on a request already open names it', { skip }, () => {
  const [line] = drawn.module.buildDaqqiPaymentEntries(draft({ certReqId: 'req-1' }), 300, 'DAQQI', catalogue);
  assert.equal(line.certId, 'req-1');
});

test('an added certificate row is a request for the course chosen, with its type', { skip }, () => {
  const lines = drawn.module.buildDaqqiPaymentEntries(draft({ paymentType: 'course', nameEn: 'Mona Ahmed Ali', extraItems: [{ amount: '200', type: 'certificate', certType: 'BOARD', label: 'شهادة' }] }), 300, 'DAQQI', catalogue);
  assert.equal(lines[1].certType, 'BOARD');
  assert.equal(lines[1].courseId, 'c1');
  assert.equal(lines[1].nameEn, 'Mona Ahmed Ali');
});

test('a refused payment keeps the dialog open: the error is thrown, not swallowed', () => {
  const screen = fs.readFileSync(path.join(ROOT, 'admin', 'pages', 'dashboard', 'tabs', 'DaqqiScheduleTab.tsx'), 'utf8');
  const at = screen.indexOf('const entries = buildDaqqiPaymentEntries(');
  const handler = screen.slice(at, screen.indexOf('const outcome = paymentOutcome(', at));
  // 13 Dec 2026: the lines are one receipt, saved whole or not at all, so a refusal reaches the dialog as it is and nothing was recorded.
  assert.match(handler, /await recordSubscriberReceipt\(daqqiPayModal\.subscriberId, lines\)/);
  assert.doesNotMatch(handler, /catch \(error\)/, 'nothing catches the refusal before the dialog');
  assert.doesNotMatch(handler, /catch \(error\) \{\s*notify\('error'[^}]*return;/);
});
