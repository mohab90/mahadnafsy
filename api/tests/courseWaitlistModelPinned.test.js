'use strict';
/**
 * «قوائم انتظار الكورسات» (CourseWaitlistTab.tsx) had its words, its add rule, its notice rule and its table in one component with no test. They are a model and a table
 * now (tabs/course-waitlist/). Run here: a notice is claimed only when the server says it queued one, the add needs a name and a way to reach them, and the table is drawn.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { bundle } = require('./support/repo');
const { renderAdmin } = require('./_renderAdmin');

const DIR = 'admin/pages/dashboard/tabs/course-waitlist';
const model = bundle(`${DIR}/waitlistModel.ts`);
const skip = !model && 'admin dependencies are not installed here';

test('the manual add needs a name and an email or a phone, and sends trimmed values with the missing one as null', { skip }, () => {
  const { addRequest } = model;
  const bad = { error: 'أدخل الاسم وبريد إلكتروني أو رقم هاتف' };
  assert.deepEqual(addRequest({ name: '', email: 'a@b.c', phone: '' }), bad);
  assert.deepEqual(addRequest({ name: 'منى', email: '  ', phone: '' }), bad);
  assert.deepEqual(addRequest({ name: '  ', email: 'a@b.c', phone: '010' }), bad);
  assert.deepEqual(addRequest({ name: ' منى ', email: '', phone: ' 0100 ' }), { payload: { name: 'منى', email: null, phone: '0100' } });
  assert.deepEqual(addRequest({ name: 'م', email: ' a@b.c ', phone: '' }).payload, { name: 'م', email: 'a@b.c', phone: null });
});

test('a notice is claimed only when the server queued one; a plain status change says the new status', { skip }, () => {
  const { statusMessage } = model;
  assert.deepEqual(statusMessage('notified', true, { notified: true }), { type: 'success', text: 'تم إرسال إشعار توفر مقعد' });
  assert.equal(statusMessage('notified', true, { notified: false }).type, 'error', 'a phone and no email: nothing was sent');
  assert.equal(statusMessage('notified', true, null).type, 'error');
  assert.equal(statusMessage('notified', true, undefined).type, 'error');
  assert.deepEqual(statusMessage('enrolled', false, {}), { type: 'success', text: 'تم تحديث الحالة إلى: مُسجَّل' });
  assert.equal(statusMessage('cancelled', false, null).text, 'تم تحديث الحالة إلى: ملغى');
});

test('a row offers what its status allows, and a status the screen has no word for is shown as it is', { skip }, () => {
  const { actionsFor, statusLabel, statusColor, readReply, waitingCount, enrolledText } = model;
  assert.deepEqual(actionsFor('waiting'), { notify: true, enroll: true, cancel: true });
  assert.deepEqual(actionsFor('notified'), { notify: true, enroll: true, cancel: true }, 'notify again');
  assert.deepEqual(actionsFor('enrolled'), { notify: false, enroll: false, cancel: true });
  assert.deepEqual(actionsFor('cancelled'), { notify: false, enroll: true, cancel: false });
  assert.equal(statusLabel('waiting'), 'في الانتظار');
  assert.equal(statusLabel('paused'), 'paused');
  assert.equal(statusLabel('constructor'), 'constructor');
  assert.match(statusColor('weird'), /gray/);
  assert.deepEqual(readReply(null), { entries: [], enrolled: 0, maxStudents: null, availableSpots: null });
  assert.deepEqual(readReply({ waitlist: 'x' }).entries, []);
  assert.deepEqual(readReply({ waitlist: [{ id: 1 }], enrolled: 8, max_students: 10, available_spots: 2 }), { entries: [{ id: 1 }], enrolled: 8, maxStudents: 10, availableSpots: 2 });
  assert.equal(waitingCount([{ status: 'waiting' }, { status: 'notified' }, { status: 'waiting' }]), 2);
  assert.equal(enrolledText(8, 10), '8 / 10');
  assert.equal(enrolledText(8, null), '8', 'no limit set: no «/»');
  assert.equal(enrolledText(0, 0), '0 / 0');
});

const drawn = props => {
  let r = null;
  try { r = renderAdmin(`${DIR}/WaitlistTable.tsx`, { automaticJsx: true }); } catch { r = null; }
  return r ? r.markup(r.React.createElement(r.module.WaitlistTable, props)) : null;
};
const entry = (over = {}) => ({ id: 'w1', subscriber_id: null, name: 'منى', email: 'm@x.c', phone: '0100', position: 1, status: 'waiting', notified_at: null, client_code: 'C-5', created_at: '2026-11-01', ...over });

test('the table shows position, name with code, contacts, status and only the allowed actions; empty and loading say so', t => {
  const html = drawn({ entries: [entry(), entry({ id: 'w2', name: null, email: null, position: 2, status: 'enrolled' })], loading: false, busyId: null, onStatus() {} });
  if (html === null) return t.skip('admin dependencies are not installed here');
  assert.match(html, /منى/);
  assert.match(html, /\(C-5\)/);
  assert.match(html, /m@x\.c/);
  assert.match(html, /في الانتظار/);
  assert.match(html, /مُسجَّل/);
  assert.match(html, />—</, 'no name is a dash');
  assert.equal((html.match(/title="إشعار بتوفر مقعد"/g) || []).length, 1, 'an enrolled one cannot be notified');
  assert.equal((html.match(/title="تسجيل"/g) || []).length, 1, 'an enrolled one is not enrolled again');
  assert.equal((html.match(/title="إلغاء"/g) || []).length, 2);
  assert.match(drawn({ entries: [], loading: false, busyId: null, onStatus() {} }), /لا يوجد أحد في قائمة الانتظار/);
  assert.doesNotMatch(drawn({ entries: [], loading: true, busyId: null, onStatus() {} }), /لا يوجد أحد/);
  assert.doesNotMatch(drawn({ entries: [entry()], loading: false, busyId: 'w1', onStatus() {} }), /title="تسجيل"/, 'a busy row shows a spinner, not buttons');
});
