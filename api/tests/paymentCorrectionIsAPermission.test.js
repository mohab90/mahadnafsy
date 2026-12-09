'use strict';
// 9 Dec 2026, the owner: correcting a payment is its own permission («تصحيح الدفعات», correct_payments) that he ticks for anyone,
// and the jobs that corrected before (the administration, the manager, the accountant) keep it — an old saved grid has no box for it.
const test = require('node:test');
const assert = require('node:assert/strict');
const { canCorrectPayments } = require('../lib/paymentCorrections');
const { PERMISSIONS, ROLE_PERMS } = require('../constants/permissions');

const asStaff = (role, grid) => ({ staffRecord: { role, permissions_json: grid === undefined ? null : JSON.stringify(grid) } });

test('the permission exists and the accountant has it by default', () => {
  assert.equal(PERMISSIONS.CORRECT_PAYMENTS, 'correct_payments');
  assert.ok(ROLE_PERMS.accountant.includes('correct_payments'));
});

test('a sales rep corrects payments only once the box is ticked for them', () => {
  assert.equal(canCorrectPayments(asStaff('sales')), false);
  assert.equal(canCorrectPayments(asStaff('sales', ['view_leads', 'manage_payments'])), false);
  assert.equal(canCorrectPayments(asStaff('sales', ['view_leads', 'manage_payments', 'correct_payments'])), true);
  assert.equal(canCorrectPayments(asStaff('support', ['confirm_transfers', 'correct_payments'])), true);
});

test('the jobs that corrected before keep it, whatever an old grid says', () => {
  assert.equal(canCorrectPayments(asStaff('accountant', ['view_orders', 'manage_financial'])), true);
  assert.equal(canCorrectPayments(asStaff('manager', ['view_dashboard'])), true);
  assert.equal(canCorrectPayments(asStaff('admin')), true);
  assert.equal(canCorrectPayments({ isSuperAdmin: true, staffRecord: null }), true);
});
