'use strict';
/**
 * «رسايل العملاء» (messaging/MessagesHealthPanel.tsx): the kinds, the explanation of a dead message and the switch rules were written in the component.
 * They are a model (messaging/health/healthModel.ts), run here: opening a risky kind is confirmed and closing never is, an error is explained in words, a template needs a name.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { bundle } = require('./support/repo');

const m = bundle('admin/pages/dashboard/tabs/messaging/health/healthModel.ts');
const skip = !m && 'admin dependencies are not installed here';

test('a click flips one kind; only opening a risky one asks first', { skip }, () => {
  assert.deepEqual(m.nextPanel(['otp'], 'payment'), ['otp', 'payment']);
  assert.deepEqual(m.nextPanel(['otp', 'payment'], 'otp'), ['payment']);
  assert.deepEqual(m.nextPanel([], 'otp'), ['otp']);
  assert.equal(m.needsConfirm([], 'broadcast'), true);
  assert.equal(m.needsConfirm(['broadcast'], 'broadcast'), false, 'closing a risky kind never asks');
  assert.equal(m.needsConfirm([], 'otp'), false);
  assert.equal(m.needsConfirm([], 'constructor'), false, 'an inherited property is no kind');
  for (const k of ['automation', 'broadcast', 'marketing']) assert.equal(m.KINDS[k].risk, true, k);
  assert.ok(Object.values(m.KINDS).every(k => k.label && k.hint));
});

test('a dead message is explained in words, and an error it does not know is shown as it came', { skip }, () => {
  const cases = { category_disabled: 'مقفول', opted_out: 'ستوب', templates_need_meta: 'Meta', daily_limit_reached: 'حده اليومي', 'Invalid login: 535': 'كلمة السر', ETIMEDOUT: 'مش بيرد', invalid_number: 'مكتوب غلط', not_configured: 'متظبطة', 'account suspended': 'جدّد الاشتراك' };
  for (const [error, word] of Object.entries(cases)) assert.ok(m.explain(error).includes(word), error);
  assert.equal(m.explain('something odd'), 'something odd');
  assert.equal(m.explain(''), '');
  assert.equal(m.kindLabel('otp'), 'أكواد الدخول');
  assert.equal(m.kindLabel('newkind'), 'newkind');
  assert.equal(m.kindLabel('toString'), 'toString');
});

test('the template save sends only the kinds with a name, trimmed, in Arabic when no language is given; managers switch kinds', { skip }, () => {
  assert.deepEqual(m.templatesPayload({ otp: { name: ' otp_ar ', language: ' ' }, payment: { name: '   ', language: 'en' }, crm: { name: 'c', language: 'en_US' } }), { otp: { name: 'otp_ar', language: 'ar' }, crm: { name: 'c', language: 'en_US' } });
  assert.deepEqual(m.templatesPayload({}), {});
  assert.equal(m.canSwitchKinds(true, undefined), true);
  assert.equal(m.canSwitchKinds(false, 'Manager'), true);
  for (const role of ['sales', 'support', '', null, undefined]) assert.equal(m.canSwitchKinds(false, role), false, String(role));
});
