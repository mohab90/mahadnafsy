'use strict';

// The example that started the logic sweep (25 Nov 2026): the Dokki branch was shown «خزنة الإداري». The spelling rules read any till («خزنة …») as the Dokki
// cash box, so the administrative till was counted in the Dokki books and boxes, offered to the Dokki manager's expenses, and confirmed as it was typed. A till
// that names another place is its own box; it is still counted cash (no transfer to match), as every till is.

const test = require('node:test');
const assert = require('node:assert/strict');
const { canonicalChannel, CASH_BOX } = require('../lib/paymentChannels');
const { isDokkiCashBox } = require('../lib/paymentApprovalPolicy');
const { isCashMethod } = require('../lib/incomingTransfers');
const { boxKind } = require('../lib/branchBooks');
const { read } = require('./support/repo');

test('a till that names another place is not the Dokki cash box', () => {
  for (const till of ['خزنة الإداري', 'خزنة التجمع', 'خزنة احمد']) {
    assert.notEqual(canonicalChannel(till), CASH_BOX, till);
    assert.equal(isDokkiCashBox(till), false, till);
    assert.equal(boxKind('DAQQI', till), null, till);
    assert.equal(isCashMethod(till), true, `${till} is still counted cash`);
  }
});

test('the Dokki cash box keeps every spelling the desk typed', () => {
  for (const cash of ['خزنة الدقي', 'خزنة الدقي - كاش', 'خزنه الدقي كاش', 'كاش', 'نقدي', 'الخزنة']) assert.equal(canonicalChannel(cash), CASH_BOX, cash);
  assert.equal(canonicalChannel('خزنة الدقي - انستا باي'), 'انستا باي');
});

test('the dialog promises «confirmed on entry» only for the Dokki cash box, by the same words', () => {
  const shared = read('shared/paymentMethods.ts');
  const server = read('api/lib/paymentChannels.js');
  const words = source => /CASH_TILL_WORDS = (\/[^\n]+\/);/.exec(source)[1];
  assert.equal(words(shared), words(server));
  assert.match(read('admin/components/payment-modal/usePaymentModalModel.tsx'), /const confirmsOnEntry = \(isDokkiCashBox\(d\.paymentMethod\)/);
});
