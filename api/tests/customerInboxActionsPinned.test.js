'use strict';
/**
 * «المشاكل والتذاكر» (the customer inbox) decided inside the screen what to ask the server, how to read the answer, which buttons a row gets and what to ask before a problem is solved
 * or closed. They are functions now (admin/pages/dashboard/tabs/inbox/inboxActions.ts) and the rules are pinned: the archive is paged fifty at a time and the active list is not, the
 * website's answered messages come once, a solved problem can only be reopened, a closing needs its reason.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { renderAdmin } = require('./_renderAdmin');

const load = () => renderAdmin('admin/pages/dashboard/tabs/inbox/inboxActions.ts');
const ticket = over => ({ source: 'ticket', status: 'open', origin: 'client', assignedTo: '', escalated: false, subscriberId: 'sub-1', clientCode: 'C-100', ...over });
const contact = over => ({ source: 'contact', status: 'open', ...over });
const staff = { staffId: '7' };

test('the active list asks for nothing but its filters; the archive asks for its page of fifty and its search', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const { inboxQuery, ARCHIVE_PAGE } = r.module;
  const none = { department: '', branchQueue: '', kind: '', archived: false, pageNo: 0, archiveQ: '' };
  assert.equal(ARCHIVE_PAGE, 50);
  assert.equal(inboxQuery(none), '');
  assert.equal(inboxQuery({ ...none, department: 'all', branchQueue: 'DAQQI', kind: 'staff' }), 'department=all&branch=DAQQI&origin=staff');
  assert.equal(inboxQuery({ ...none, pageNo: 3, archiveQ: 'مها' }), '', 'a page or a search of the active list is the browser’s, not the server’s');
  assert.equal(inboxQuery({ ...none, archived: true }), 'archive=1&limit=50&offset=0');
  assert.equal(inboxQuery({ ...none, archived: true, pageNo: 2 }), 'archive=1&limit=50&offset=100', 'the third page starts at 100');
  assert.equal(inboxQuery({ ...none, archived: true, pageNo: 1, archiveQ: 'مها', kind: 'client' }), 'origin=client&archive=1&limit=50&offset=50&q=%D9%85%D9%87%D8%A7');
});

test('reading the answer: no list is an empty list, the active count is the tickets and messages together, and the archive never moves it', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const { readInbox } = r.module;
  const answer = { tickets: [{ id: 1 }, { id: 2 }], contacts: [{ id: 'c' }], archiveCount: '41', originCounts: { client: { active: 2, archived: 40 }, staff: { active: 1, archived: 1 } } };
  const active = readInbox(answer, false, 0);
  assert.equal(active.tickets.length, 2);
  assert.equal(active.contacts.length, 1);
  assert.equal(active.activeCount, 3);
  assert.equal(active.archiveCount, 41);
  assert.deepEqual(active.originCounts, answer.originCounts);
  const archive = readInbox(answer, true, 0);
  assert.equal(archive.activeCount, null, 'what is waiting is counted from the active list only');
  assert.equal(archive.contacts.length, 1, 'the first page of the archive carries the answered website messages');
  assert.equal(readInbox(answer, true, 2).contacts.length, 0, 'a later page does not repeat them');
  assert.equal(readInbox(answer, true, 2).tickets.length, 2);
  for (const nothing of [null, undefined, {}, { tickets: 'x', contacts: {} }]) {
    const empty = readInbox(nothing, false, 0);
    assert.deepEqual([empty.tickets, empty.contacts, empty.archiveCount, empty.originCounts, empty.activeCount], [[], [], 0, null, 0], JSON.stringify(nothing));
  }
});

test('an open client ticket can be taken, solved, escalated and turned into a refund; its button says «رد»', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const { rowButtons } = r.module;
  const b = rowButtons(ticket(), staff);
  assert.deepEqual(b, { openLabel: 'رد', take: true, resolve: true, escalate: true, refund: true, reopen: false, profile: true, convert: false, markReplied: false });
});

test('a ticket already mine cannot be taken again, an escalated one cannot be escalated again, one with no client has no refund and no file', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const { rowButtons } = r.module;
  assert.equal(rowButtons(ticket({ assignedTo: '7' }), staff).take, false);
  assert.equal(rowButtons(ticket({ assignedTo: '8' }), staff).take, true, 'someone else’s can be taken over');
  assert.equal(rowButtons(ticket(), { staffId: null }).take, false, 'nobody signed in as staff: nothing to take it as');
  assert.equal(rowButtons(ticket({ escalated: true }), staff).escalate, false);
  const visitor = rowButtons(ticket({ subscriberId: '', clientCode: '' }), staff);
  assert.equal(visitor.refund, false);
  assert.equal(visitor.profile, false);
  assert.equal(visitor.resolve, true);
});

test('a solved or closed ticket can only be reopened (and its client’s file opened); an internal case opens with «فتح»', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const { rowButtons } = r.module;
  for (const status of ['done', 'closed']) {
    const b = rowButtons(ticket({ status }), staff);
    assert.deepEqual([b.reopen, b.take, b.resolve, b.escalate, b.refund, b.profile], [true, false, false, false, false, true], status);
  }
  assert.equal(rowButtons(ticket({ origin: 'staff' }), staff).openLabel, 'فتح');
  assert.equal(rowButtons(ticket({ origin: 'client' }), staff).openLabel, 'رد');
});

test('a website message can be turned into a ticket and marked answered (until it is), and has none of a ticket’s buttons', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const { rowButtons } = r.module;
  assert.deepEqual(rowButtons(contact(), staff), { openLabel: 'فتح', take: false, resolve: false, escalate: false, refund: false, reopen: false, profile: false, convert: true, markReplied: true });
  assert.equal(rowButtons(contact({ status: 'done' }), staff).markReplied, false, 'already answered');
  assert.equal(rowButtons(contact({ status: 'done' }), staff).convert, true);
});

test('solving asks how it was solved; closing asks why it is closed with no solution and refuses an empty reason', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const { resolveDialog, closeReasonError, resolveBody, resolveOk } = r.module;
  assert.deepEqual(resolveDialog('resolved'), {
    title: 'اتحلت إزاي؟', message: 'اكتب المشكلة اتحلت إزاي — بيتسجل على التذكرة وفي ملف العميل.', placeholder: 'الحل', confirmLabel: 'اتحلت',
  });
  assert.deepEqual(resolveDialog('closed'), {
    title: 'سبب القفل', message: 'ليه بتتقفل من غير حل؟ — بيتسجل على التذكرة وفي ملف العميل.', placeholder: 'السبب', confirmLabel: 'قفل',
  });
  assert.equal(closeReasonError('closed', ''), 'سبب القفل مطلوب');
  assert.equal(closeReasonError('closed', '   '), 'سبب القفل مطلوب');
  assert.equal(closeReasonError('closed', 'العميل لغى'), null);
  assert.equal(closeReasonError('resolved', ''), null, 'a solved problem may be written with no words');
  assert.deepEqual(resolveBody('resolved', 'اتغيرت كلمة السر'), { status: 'resolved', closed_reason: 'اتغيرت كلمة السر' });
  assert.deepEqual(resolveBody('resolved', ''), { status: 'resolved' }, 'no reason is no key');
  assert.deepEqual(resolveBody('closed', 'تكرار'), { status: 'closed', closed_reason: 'تكرار' });
  assert.equal(resolveOk('resolved'), 'اتسجلت إنها اتحلت');
  assert.equal(resolveOk('closed'), 'اتقفلت');
});

test('handing a problem over names the colleague, and a blank choice takes the owner off', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const { assignOk } = r.module;
  assert.equal(assignOk('9', 'منى'), 'اتحولت لـمنى');
  assert.equal(assignOk('9', undefined), 'اتحولت لـالزميل', 'a colleague the staff list does not hold is still «a colleague»');
  assert.equal(assignOk('', 'منى'), 'اتشال المسئول');
});

test('the inbox screen asks these rules and keeps none of the sentences or queries itself', () => {
  const screen = fs.readFileSync(path.join(__dirname, '..', '..', 'admin', 'pages', 'dashboard', 'tabs', 'CustomerInboxTab.tsx'), 'utf8');
  assert.match(screen, /from '\.\/inbox\/inboxActions'/);
  for (const moved of ['اتحلت إزاي', 'سبب القفل', 'اتسجلت إنها اتحلت', "set('archive'", 'const ARCHIVE_PAGE']) {
    assert.ok(!screen.includes(moved), `«${moved}» lives in inboxActions.ts`);
  }
});
