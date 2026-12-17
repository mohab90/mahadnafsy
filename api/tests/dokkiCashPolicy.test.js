'use strict';

// 14 Nov 2026: only a payment into the Dokki cash box is confirmed as it is entered; every other one waits for the accountant or customer service,
// and nobody who is not one of them (or counting cash) confirms. The one helper every recording path asks: lib/paymentApprovalPolicy.js.
process.env.JWT_SECRET = process.env.JWT_SECRET || 'unit-test-jwt-secret-0123456789-abcdefghijklmnopqrstuvwxyz';
const test = require('node:test');
const assert = require('node:assert/strict');
const { confirmsOnEntry, entryStatus, mayConfirm, isDokkiCashBox } = require('../lib/paymentApprovalPolicy');

const as = role => ({ isSuperAdmin: false, staffRecord: { role, permissions_json: role === 'daqqi_manager' ? null : undefined } });
const OWNER = { isSuperAdmin: true, staffRecord: null };
// The owner's powers as the auth middleware marks them: an ADMIN account (middleware/auth.js holdsOwnerPowers).
const ADMIN_POWERS = { isSuperAdmin: true, staffRecord: { role: 'ADMIN' } };

test('the cash box is every way the desk writes it, and nothing else', () => {
  for (const method of ['كاش', 'نقدي', 'cash', 'خزنة الدقي', 'خزنة الدقي - كاش']) assert.equal(isDokkiCashBox(method), true, method);
  for (const method of ['انستا باي', 'تحويل بنكي', 'فودافون كاش 2020', 'card', 'بنك الراجحي', '', null]) assert.equal(isDokkiCashBox(method), false, String(method));
});

test('cash confirms on entry for the desk, the managers and the accounts; no other box does, whoever types it', () => {
  for (const role of ['daqqi_manager', 'admin', 'manager', 'accountant', 'support', 'online_manager', 'reception_daqqi']) {
    assert.equal(entryStatus(as(role), 'كاش'), 'paid', `${role} cash`);
    for (const method of ['انستا باي', 'تحويل بنكي', 'فودافون كاش 2020', 'card']) assert.equal(entryStatus(as(role), method), 'pending', `${role} ${method}`);
  }
  assert.equal(entryStatus(OWNER, 'كاش'), 'paid');
  // 17 Dec 2026, the owner: «الادمن بيدخل حاجه وغيره لازم يقبلها دا سخيف»: the owner's powers act alone — what they record is confirmed as recorded.
  assert.equal(entryStatus(ADMIN_POWERS, 'انستا باي'), 'paid', 'the owner\'s powers do not wait for anyone');
  assert.equal(entryStatus(as('sales'), 'كاش'), 'pending', 'a rep\'s cash waits for the accounts');
  assert.equal(entryStatus(as('collection'), 'كاش'), 'pending');
  assert.equal(confirmsOnEntry(as('accountant'), ''), false);
  assert.equal(entryStatus(as('admin'), 'انستا باي', 'pending'), 'pending');
});

test('who may confirm: the accountant, customer service and the owner for any box; a manager only counted cash', () => {
  for (const role of ['accountant', 'support', 'admin', 'manager']) assert.equal(mayConfirm(as(role), 'انستا باي'), true, role);
  assert.equal(mayConfirm(OWNER, 'تحويل بنكي'), true);
  for (const role of ['daqqi_manager', 'tagamoa_manager', 'online_manager', 'sales_collection_manager', 'reception_daqqi', 'sales', 'collection']) {
    assert.equal(mayConfirm({ isSuperAdmin: false, staffRecord: { role, permissions_json: '["manage_financial"]' } }, 'انستا باي'), false, `${role} transfer`);
  }
  assert.equal(mayConfirm({ isSuperAdmin: false, staffRecord: { role: 'daqqi_manager', permissions_json: '["manage_financial"]' } }, 'كاش'), true, 'a branch manager counts cash');
  assert.equal(mayConfirm({ isSuperAdmin: false, staffRecord: { role: 'collection', permissions_json: '["manage_financial"]' } }, 'كاش'), false);
});

// 19 Nov 2026: a box that says «خزنة» but names a transfer is the transfer; the Dokki visa confirms on entry like the cash box and needs no transfer.
test('«خزنة الدقي - انستا باي» is InstaPay; «فيزا الدقي» is a desk box', () => {
  const { isDeskBox, mustLinkTransfer } = require('../lib/paymentApprovalPolicy');
  for (const method of ['خزنة الدقي - انستا باي', 'خزنة الدقي - فودافون كاش', 'خزنة الدقي - تحويل بنكي', 'خزنة الدقي - فيزا']) assert.equal(isDokkiCashBox(method), false, method);
  for (const method of ['فيزا الدقي', 'خزنة الدقي - فيزا', 'Visa Dokki', 'خزنة الدقي', 'كاش']) assert.equal(isDeskBox(method), true, method);
  for (const method of ['فيزا', 'انستا باي', 'خزنة الدقي - انستا باي']) assert.equal(isDeskBox(method), false, method);
  assert.equal(entryStatus(as('daqqi_manager'), 'فيزا الدقي'), 'paid');
  assert.equal(entryStatus(as('daqqi_manager'), 'خزنة الدقي - انستا باي'), 'pending');
  assert.equal(mustLinkTransfer(as('accountant'), 'فيزا الدقي'), false, 'a card at the desk has no transfer');
  assert.equal(mustLinkTransfer(as('accountant'), 'خزنة الدقي - انستا باي'), true);
});
