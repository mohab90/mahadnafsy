'use strict';
// «تواصل / واتس / إيميل» on a ticket: when a contact counts as reached, when the form may be saved, what each channel opens, and the form drawn for each channel.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { renderAdmin } = require('./_renderAdmin');

const rules = renderAdmin('admin/pages/dashboard/tabs/ticket-contact/ticketContactRules.ts');
const form = renderAdmin('admin/pages/dashboard/tabs/ticket-contact/TicketContactForm.tsx', { automaticJsx: true });
const skip = !rules && 'admin dependencies are not installed';

test('an answered call or a sent e-mail was a conversation; a busy line, a wrong number or a read message was not', { skip }, () => {
  const { wasReached } = rules.module;
  for (const outcome of ['answered', 'sent']) assert.equal(wasReached(outcome), true, outcome);
  for (const outcome of ['no_answer', 'busy', 'wrong_number', 'read', '']) assert.equal(wasReached(outcome), false, outcome);
});

test('a conversation that did not happen can only be followed up; one that did lets the person choose', { skip }, () => {
  const { effectiveNextOf } = rules.module;
  assert.equal(effectiveNextOf(false, ''), 'follow_up'); assert.equal(effectiveNextOf(false, 'refund'), 'follow_up');
  assert.equal(effectiveNextOf(true, ''), ''); assert.equal(effectiveNextOf(true, 'escalate'), 'escalate');
});

test('the form saves only with what was said, the cause when reached, a next step, and a date for the next contact', { skip }, () => {
  const { contactReady } = rules.module;
  const base = { said: 'اتكلمنا', cause: 'المحاضر اتغيّر', reached: true, effectiveNext: 'resolved', nextDate: '2026-11-19' };
  assert.equal(contactReady(base), true);
  assert.equal(contactReady({ ...base, said: '   ' }), false, 'what was said, not blank');
  assert.equal(contactReady({ ...base, cause: ' ' }), false, 'reached: the cause is needed');
  assert.equal(contactReady({ ...base, reached: false, cause: '', effectiveNext: 'follow_up' }), true, 'not reached: no cause');
  assert.equal(contactReady({ ...base, effectiveNext: '' }), false, 'a next step');
  assert.equal(contactReady({ ...base, effectiveNext: 'follow_up', nextDate: '' }), false, 'another contact needs a date');
  assert.equal(contactReady({ ...base, effectiveNext: 'escalate', nextDate: '' }), true, 'other steps do not');
});

test('each channel starts at its own outcome, has its own title and opens its own link', { skip }, () => {
  const { firstOutcome, channelTitle, contactUrl, NEXT, NEXT_LABEL, OUTCOMES } = rules.module;
  assert.deepEqual(['call', 'whatsapp', 'email'].map(firstOutcome), ['answered', 'answered', 'sent']);
  assert.deepEqual(['call', 'whatsapp', 'email'].map(channelTitle), ['سجّل المكالمة', 'سجّل رسالة الواتساب', 'سجّل الإيميل']);
  assert.equal(contactUrl('call', '01012345678', '201012345678', 'a@b.c'), 'tel:+201012345678');
  assert.equal(contactUrl('email', '', '', 'a@b.c'), 'mailto:a@b.c');
  assert.match(contactUrl('whatsapp', '01012345678', '201012345678', ''), /^https:\/\/wa\.me\/20/);
  assert.deepEqual(NEXT.map(row => row[0]), ['resolved', 'follow_up', 'escalate', 'refund']);
  assert.deepEqual(Object.keys(NEXT_LABEL).sort(), NEXT.map(row => row[0]).sort(), 'every step has its sentence');
  assert.deepEqual(OUTCOMES.map(row => row[0]), ['answered', 'no_answer', 'busy', 'wrong_number']);
});

test('the call form asks for cause, what was said and the next step; the e-mail form starts as sent', { skip: skip || !form }, () => {
  const { TicketContactForm } = form.module;
  const draw = channel => form.markup(form.React.createElement(TicketContactForm, { channel, saving: false, onSubmit() {}, onClose() {} }));
  const call = draw('call');
  for (const text of ['سجّل المكالمة', 'حصل إيه؟', 'كان إيه سبب المشكلة الحقيقي؟', 'عملنا إيه / قلت للعميل إيه؟', 'وإيه اللي هيحصل بعد كده؟', 'المشكلة انتهت', 'هيسترد', 'ماردش', 'سجّل ونفّذ']) assert.match(call, new RegExp(text), text);
  assert.match(call, /<button[^>]*disabled=""[^>]*>سجّل ونفّذ/, 'nothing is typed, so it cannot be saved');
  assert.doesNotMatch(call, /بعت ومستني الرد/);
  const whatsapp = draw('whatsapp');
  assert.match(whatsapp, /سجّل رسالة الواتساب/); assert.match(whatsapp, /بعت ومستني الرد/);
  const email = draw('email');
  assert.match(email, /سجّل الإيميل/); assert.match(email, /<option value="sent" selected="">اتبعت/);
  assert.match(email, /كان إيه سبب المشكلة الحقيقي؟/, 'a sent e-mail is a conversation that was reached, so the cause is asked');
});
