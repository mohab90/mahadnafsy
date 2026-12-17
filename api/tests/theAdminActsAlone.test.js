'use strict';
// 17 Dec 2026, the owner: «موضوع ان الادمن بيدخل حاجه وغيره لازم يقبلها دا سخيف افتح صلاحيات الادمن بالكامل يقدر يضيف ويعدل بنفسه».
// The owner's powers (the owner and an ADMIN account, middleware/auth.js holdsOwnerPowers) act alone; everyone else keeps the four eyes.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'unit-test-jwt-secret-0123456789-abcdefghijklmnopqrstuvwxyz';
const { entryStatus, confirmRefusal } = require('../lib/paymentApprovalPolicy');
const { paymentProofReviewStep } = require('../lib/paymentProofReview');

const admin = { isSuperAdmin: true, staffRecord: { id: 'st-admin', role: 'ADMIN' }, user: { email: 'walid@example.test' } };
const accountant = { isSuperAdmin: false, staffRecord: { id: 'st-acc', role: 'ACCOUNTANT', permissions_json: '["manage_financial"]' }, user: { email: 'acc@example.test' } };

test('what the admin records is confirmed as recorded; the accountant\'s waits', () => {
  assert.equal(entryStatus(admin, 'انستا باي 6046', 'paid'), 'paid');
  assert.equal(entryStatus(accountant, 'انستا باي 6046', 'paid'), 'pending');
  assert.equal(entryStatus(admin, 'انستا باي 6046', 'pending'), 'pending', 'asked to wait, it waits');
});

test('the admin confirms a payment they recorded; the accountant does not', async () => {
  const db = { query: async () => [[{ 1: 1 }]] }; // the audit says the caller created it
  assert.equal(await confirmRefusal(db, admin, { tenantId: 't', paymentId: 'p', staffId: 'st-admin', method: 'انستا باي' }), null);
  const refused = await confirmRefusal(db, accountant, { tenantId: 't', paymentId: 'p', staffId: 'st-acc', method: 'انستا باي' });
  assert.equal(refused.body.code, 'PAYMENT_SELF_APPROVAL');
});

test('a large receipt is approved by the admin in one step, by anyone else in two', () => {
  assert.equal(paymentProofReviewStep({ action: 'approve', secondReviewRequired: true, firstReviewerId: null, actorId: 'st-admin', alone: true }), 'final_approve');
  assert.equal(paymentProofReviewStep({ action: 'approve', secondReviewRequired: true, firstReviewerId: null, actorId: 'st-acc' }), 'first_approve');
});

test('refunds, new clients, leaves, lecturer fees, payroll and quotes let the owner\'s powers act alone', () => {
  const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  assert.match(read('routes/finance/refunds.js'), /normalizedStatus === 'APPROVED' && !require\('..\/..\/middleware\/auth'\)\.holdsOwnerPowers\(req\)/);
  assert.match(read('routes/subscriber-payments.js'), /request && !holdsOwnerPowers\(req\) && String\(request\.requested_by\)/);
  assert.match(read('routes/hr/attendance.js'), /status === 'APPROVED' && !holdsOwnerPowers\(req\)/);
  assert.match(read('routes/hr/compensation.js'), /!holdsOwnerPowers\(req\) && \[current\.staff_id, current\.created_by\]/);
  const payroll = read('routes/hr/payroll.js');
  for (const rule of [/status === 'APPROVED' && !alone/, /!alone && overrides\.some/, /status === 'PAID' && !alone/]) assert.match(payroll, rule);
  assert.match(read('routes/crm-quotes.js'), /holdsOwnerPowers\(req\) \? \{ \.\.\.banded, required: false \}/);
});
