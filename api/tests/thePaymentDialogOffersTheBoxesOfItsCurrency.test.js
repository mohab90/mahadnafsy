'use strict';

// Logic sweep, 25 Nov 2026: the payment dialog offered every box whatever the payment's currency — «أحمد السعودية» on a pound payment, the pound
// boxes on a riyal one — and the server refused the save (lib/boxCatalog.js assertRegisteredBox: «الخزنة … بعملة الجنيه مش مسجلة»). The dialog now
// offers the boxes of the payment's currency, read from the name by the server's own rule.

const test = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('./support/repo');
const { currencyOfName } = require('../lib/boxCatalog');

const regexesOf = source => [...String(source).matchAll(/\/(\S*(?:سعود|ويسترن)\S*?)\/i/g)].map(match => match[1]);

test('the dialog reads a box\'s currency by the server\'s rule', () => {
  const server = regexesOf(read('api/lib/boxCatalog.js'));
  const screen = regexesOf(read('admin/lib/paymentMethods.ts'));
  assert.equal(server.length, 2);
  assert.deepEqual(screen, server);
  assert.equal(currencyOfName('أحمد السعودية'), 'SAR');
  assert.equal(currencyOfName('ويسترن يونيون'), 'USD');
  assert.equal(currencyOfName('فودافون كاش 4645'), 'EGP');
});

test('the dialog offers the boxes of the payment\'s currency and clears a box the currency left behind', () => {
  const model = read('admin/components/payment-modal/usePaymentModalModel.tsx');
  // and of the branch the booking is for (bookingChoices.ts, 2 Dec 2026): the Dokki cash and visa boxes are the Dokki desk's
  assert.match(model, /paymentMethods: string\[\] = bookingBoxes\(boxesInCurrency\(usePaymentBoxes\(content\['finance\.payment_methods'\]\), d\.currency\), bookingBranch\)/);
  assert.match(model, /if \(d\.paymentMethod && !paymentMethods\.includes\(d\.paymentMethod\)\) set\(\{ paymentMethod: '' \}\)/);
});
