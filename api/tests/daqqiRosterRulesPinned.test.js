'use strict';
/**
 * The Dokki schedule screen decided inside its handlers whether a round may start, what a placement («تسكين») must ask first, whether a transfer is possible and what to say after a payment
 * or a new client. They are functions now (admin/pages/dashboard/tabs/daqqi/daqqiRosterRules.ts) and the rules are pinned, with the screen's own wording: a client already in the round is
 * told so (it used to do nothing), a finished round and a second open round of the same course are each asked before a placement, and nothing is claimed as confirmed when the server held it.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { renderAdmin } = require('./_renderAdmin');

const FILE = 'admin/pages/dashboard/tabs/daqqi/daqqiRosterRules.ts';
const load = () => renderAdmin(FILE);
const round = (id, over = {}) => ({ id, code: `R-${id}`, courseId: 'c1', status: 'active', attendees: [], ...over });
const sub = { id: 's1', name: 'هبة' };

test('a round needs its course, instructor, reception and first day', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const { createRoundBlocker } = r.module;
  const full = { courseId: 'c1', instructorId: 'i1', receptionId: 'r1', startDate: '2026-12-01' };
  assert.equal(createRoundBlocker(full), null);
  for (const missing of ['courseId', 'instructorId', 'receptionId', 'startDate']) {
    assert.equal(createRoundBlocker({ ...full, [missing]: '' }), 'الرجاء تعبئة جميع الحقول المطلوبة.', missing);
  }
  assert.equal(createRoundBlocker({}), 'الرجاء تعبئة جميع الحقول المطلوبة.');
});

test('placing a client: nothing chosen, an unknown client or round, and a client already there each stop with their own sentence', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const { placementPlan } = r.module;
  const rounds = [round('a', { attendees: [{ subscriberId: 's1' }] }), round('b')];
  assert.deepEqual(placementPlan(null, 'b', sub, rounds), { stop: 'اختر العميل والروند أولاً.', tone: 'error' });
  assert.deepEqual(placementPlan('s1', '', sub, rounds), { stop: 'اختر العميل والروند أولاً.', tone: 'error' });
  assert.deepEqual(placementPlan('s1', 'zzz', sub, rounds), { stop: 'تعذر العثور على العميل أو الروند.', tone: 'error' });
  assert.deepEqual(placementPlan('s1', 'b', undefined, rounds), { stop: 'تعذر العثور على العميل أو الروند.', tone: 'error' });
  assert.deepEqual(placementPlan('s1', 'a', sub, rounds), { stop: 'هبة مُسكَّن بالفعل في روند R-a.', tone: 'info' }, 'told, not silently ignored');
});

test('a placement into a round that is free asks nothing; into a finished round, or a second open round of the same course, it asks first', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const { placementPlan } = r.module;
  assert.deepEqual(placementPlan('s1', 'b', sub, [round('b')]), { questions: [] });
  assert.deepEqual(placementPlan('s1', 'b', sub, [round('b', { status: 'finished' })]), { questions: ['روند R-b منتهي. تسكين هبة فيه؟'] });
  const second = placementPlan('s1', 'b', sub, [round('a', { attendees: [{ subscriberId: 's1' }] }), round('b')]);
  assert.deepEqual(second, { questions: ['هبة مُسكَّن بالفعل في روند R-a لنفس الكورس. تسكينه في روند إضافي (R-b)؟'] });
  const both = placementPlan('s1', 'b', sub, [round('a', { attendees: [{ subscriberId: 's1' }] }), round('b', { status: 'finished' })]);
  assert.equal(both.questions.length, 2, 'the finished round is asked first, then the other round');
  assert.match(both.questions[0], /منتهي/);
  assert.match(both.questions[1], /لنفس الكورس/);
});

test('a client in a finished round, or in a round of another course, is no second placement', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const { placementPlan } = r.module;
  const old = round('a', { status: 'finished', attendees: [{ subscriberId: 's1' }] });
  assert.deepEqual(placementPlan('s1', 'b', sub, [old, round('b')]), { questions: [] }, 'a finished round of the same course is history');
  const other = round('a', { courseId: 'c2', attendees: [{ subscriberId: 's1' }] });
  assert.deepEqual(placementPlan('s1', 'b', sub, [other, round('b')]), { questions: [] }, 'another course');
  const someoneElse = round('a', { attendees: [{ subscriberId: 's9' }] });
  assert.deepEqual(placementPlan('s1', 'b', sub, [someoneElse, round('b')]), { questions: [] });
});

test('a transfer needs both rounds and the client in the first; anything else is refused without a word', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const { canTransfer } = r.module;
  const rounds = [round('a', { attendees: [{ subscriberId: 's1' }] }), round('b')];
  assert.equal(canTransfer(rounds, 's1', 'a', 'b'), true);
  assert.equal(canTransfer(rounds, 's2', 'a', 'b'), false, 'not in the first round');
  assert.equal(canTransfer(rounds, 's1', 'x', 'b'), false);
  assert.equal(canTransfer(rounds, 's1', 'a', 'x'), false);
  assert.equal(canTransfer([], 's1', 'a', 'b'), false);
});

test('after a desk payment, the line says «sent for review» when the server held it and «confirmed» only when it did not', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const { paymentOutcome } = r.module;
  assert.deepEqual(paymentOutcome(true), { type: 'info', text: 'تم إرسال الدفعة للمراجعة ✓ — بانتظار تأكيد المحاسب أو خدمة العملاء' });
  assert.deepEqual(paymentOutcome(false), { type: 'success', text: 'تم تسجيل الدفعة واتأكدت على طول.' });
});

test('after adding a client: held for review is info, paid and added are success, and a housing warning turns it to info with its text appended', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const { newClientOutcome } = r.module;
  const quiet = { warning: false, text: '' };
  assert.deepEqual(newClientOutcome({ approvalRequired: true, paid: true }, quiet), { type: 'info', text: 'تم إضافة العميل وإرسال الدفعة للمراجعة ✓ — بانتظار موافقة المدير' });
  assert.deepEqual(newClientOutcome({ paid: true }, quiet), { type: 'success', text: 'تم إضافة العميل وتسجيل الدفعة بنجاح.' });
  assert.deepEqual(newClientOutcome({}, quiet), { type: 'success', text: 'تم إضافة العميل بنجاح.' });
  const warned = newClientOutcome({ paid: true }, { warning: true, text: ' — الروند مليان' });
  assert.equal(warned.type, 'info');
  assert.equal(warned.text, 'تم إضافة العميل وتسجيل الدفعة بنجاح. — الروند مليان');
});

test('moving a round’s first day changes that day and nothing else', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const { withStartDate } = r.module;
  const before = round('a', { startDate: '2026-11-01', attendees: [{ subscriberId: 's1' }] });
  const after = withStartDate(before, '2026-11-15');
  assert.equal(after.startDate, '2026-11-15');
  assert.equal(before.startDate, '2026-11-01', 'the round it was given is not changed');
  assert.deepEqual({ ...after, startDate: '2026-11-01' }, before);
});

test('the schedule screen asks these rules and keeps none of the sentences itself', () => {
  const screen = fs.readFileSync(path.join(__dirname, '..', '..', 'admin', 'pages', 'dashboard', 'tabs', 'DaqqiScheduleTab.tsx'), 'utf8');
  assert.match(screen, /from '\.\/daqqi\/daqqiRosterRules'/);
  for (const moved of ['اختر العميل والروند أولاً', 'تعذر العثور على العميل أو الروند', 'مُسكَّن بالفعل في روند', 'بانتظار موافقة المدير', 'بانتظار تأكيد المحاسب أو خدمة العملاء']) {
    assert.ok(!screen.includes(moved), `«${moved}» lives in daqqiRosterRules.ts`);
  }
});
