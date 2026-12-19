'use strict';

// 18 Dec 2026 live test, a certificate payment: the client's payments list showed it «🆕 حجز», the dialog's summary said «(بعد الخصم)» with no discount (the
// certificate's price set against its course's catalogue price), and « | 022» (the type's code) was appended to the staff's note.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');

test('«حجز» / «قسط» badges are for a course or a track only', () => {
  const panel = read('admin/pages/unified-client/UnifiedClientSubscriberPaymentsPanel.tsx');
  assert.match(panel, /const coursePayment = \(p: PaymentHistoryEntry\) => \['', 'course', 'bundle'\]/);
  assert.match(panel, /coursePayment\(p\) && p\.isInstallment === false/);
  assert.match(panel, /coursePayment\(p\) && p\.isInstallment === true/);
});

test('the report says «شهادة» for a certificate payment', () => {
  const runner = read('api/lib/reportRunner.js');
  const fn = runner.slice(runner.indexOf('function paymentKindWord'));
  const paymentKindWord = new Function('num', `${fn.slice(0, fn.indexOf('\n}\n') + 2)}; return paymentKindWord;`)(Number);
  assert.equal(paymentKindWord({ payment_type: 'CERTIFICATE', is_installment: 0 }), 'شهادة');
  assert.equal(paymentKindWord({ payment_type: 'CERTIFICATE', is_installment: 1 }), 'قسط شهادة');
  assert.equal(paymentKindWord({ payment_type: 'COURSE', is_installment: 0 }), 'حجز');
  assert.equal(paymentKindWord({ payment_type: 'COURSE', is_installment: 1 }), 'قسط');
  assert.equal(paymentKindWord({ payment_type: 'CARNEH', is_installment: 0 }), '—');
});

test('no «(بعد الخصم)» on anything but a course; the note names a certificate from the catalogue, never by its code', () => {
  const model = read('admin/components/payment-modal/usePaymentModalModel.tsx');
  assert.match(model, /const _hasDiscount = d\.paymentType !== 'course' \? false/);
  const payments = read('admin/pages/unified-client/useUnifiedClientPayments.ts');
  assert.match(payments, /DEFAULT_CERT_TYPES\.find\(item => item\.key === String\(type\)\.toLowerCase\(\)\)\?\.label;/);
  assert.doesNotMatch(payments, /\?\.label \|\| type;/, 'never the raw code');
});
