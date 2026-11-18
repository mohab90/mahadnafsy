'use strict';
/**
 * The Dokki schedule screen worked out what a client had paid, and built and edited its rounds, inside two 40-line handlers. They are functions now
 * (admin/pages/dashboard/tabs/daqqi/roundBuilders.ts) and their rules are pinned: a refunded or pending payment is not money collected, the edit form can clear a hall, a new round has no code yet.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { renderAdmin } = require('./_renderAdmin');

const load = () => renderAdmin('admin/pages/dashboard/tabs/daqqi/roundBuilders.ts');
const pay = (over = {}) => ({ id: 'p', amount: 1000, currency: 'EGP', paymentType: 'course', courseId: 'c1', at: '2026-11-01', ...over });

test('only paid pounds towards a course count as paid, and a pending, a refunded or a foreign-currency payment does not', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const { paidTowardsCourse } = r.module;
  assert.equal(paidTowardsCourse([pay(), pay({ id: 'p2', amount: 500, status: 'paid' })]), 1500, 'no status means paid');
  assert.equal(paidTowardsCourse([pay({ status: 'pending' })]), 0, 'a receipt nobody approved');
  assert.equal(paidTowardsCourse([pay({ status: 'refunded' })]), 0, 'a refund keeps its positive amount');
  assert.equal(paidTowardsCourse([pay({ currency: 'SAR' })]), 0);
  assert.equal(paidTowardsCourse([pay({ paymentType: 'certificate' })]), 0, 'a certificate is not course money');
  assert.equal(paidTowardsCourse(undefined), 0);
});

test('with a course named, a payment for another course is left out and one with no course counts', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const { paidTowardsCourse } = r.module;
  const payments = [pay({ courseId: 'c1', amount: 1000 }), pay({ id: 'x', courseId: 'c2', amount: 400 }), pay({ id: 'y', courseId: undefined, amount: 100 })];
  assert.equal(paidTowardsCourse(payments, 'c1'), 1100);
  assert.equal(paidTowardsCourse(payments, 'c2'), 500);
  assert.equal(paidTowardsCourse(payments), 1500);
});

test('a new round carries the form\'s fields with the names looked up, no code and no attendees', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const draft = { courseId: 'c1', instructorId: 'i1', receptionId: 'r1', dayOfWeek: 'الأحد', startDate: '2026-12-01', timeSlot: 'EVENING', roomId: ' قاعة 2 ' };
  const round = r.module.buildNewRound(draft, [{ id: 'i1', name: 'د. محاضر' }], [{ id: 'r1', name: 'ريسبشن' }], [{ name: ' قاعة 2 ' }]);
  assert.equal(round.code, '');
  assert.equal(round.status, 'new');
  assert.deepEqual(round.attendees, []);
  assert.equal(round.instructorName, 'د. محاضر');
  assert.equal(round.receptionName, 'ريسبشن');
  assert.equal(round.room, 'قاعة 2');
  assert.match(round.id, /^daqqi-\d+$/);
  const unknown = r.module.buildNewRound({ ...draft, instructorId: 'zz', roomId: '' }, [], [], []);
  assert.equal(unknown.instructorName, '');
  assert.equal(unknown.room, undefined);
});

test('the edit form changes the round\'s fields and an empty hall clears the hall', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const round = { id: 'r', code: '3000', courseId: 'old', room: 'قاعة 1', roomId: 'قاعة 1', status: 'active', attendees: [{ subscriberId: 's' }] };
  const draft = { courseId: 'c9', instructorId: 'i1', receptionId: 'r1', dayOfWeek: 'الخميس', startDate: '2026-12-10', timeSlot: 'MORNING', roomId: '' };
  const next = r.module.applyEditDraft(round, draft, [{ id: 'i1', name: 'د. محاضر' }], [{ id: 'r1', name: 'ريسبشن' }], []);
  assert.equal(next.courseId, 'c9');
  assert.equal(next.room, '', 'an empty string, so the server clears the hall');
  assert.equal(next.roomId, undefined);
  assert.equal(next.code, '3000', 'what the edit does not touch stays');
  assert.deepEqual(next.attendees, round.attendees);
});

test('the attendees of a new round are listed with what each paid', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const out = r.module.attendeesOf([{ id: 's1', name: 'منى', phone: '010', createdAt: '2026-11-01', paymentHistory: [pay({ amount: 700 }), pay({ id: 'q', status: 'pending', amount: 9999 })] }]);
  assert.deepEqual(out, [{ subscriberId: 's1', name: 'منى', phone: '010', bookedAt: '2026-11-01', amountPaid: 700 }]);
});
