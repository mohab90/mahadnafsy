'use strict';
/**
 * «المشاكل والتذاكر» (the customer inbox) decided inside the screen what to ask the server, how to read the answer, which buttons a row gets and what to ask before a problem is solved
 * or closed. They are functions now (admin/pages/dashboard/tabs/inbox/inboxActions.ts) and the rules are pinned: both lists are paged fifty at a time and filtered and counted by the server,
 * the website's messages come with the first page, a solved problem can only be reopened, a closing needs its reason.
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

test('both lists ask the server for a page of fifty and for every filter; nothing is filtered or counted in the browser', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const { inboxQuery, INBOX_PAGE } = r.module;
  const none = { department: '', branchQueue: '', kind: '', archived: false, pageNo: 0, view: 'waiting', source: 'all', category: '', priority: '', owner: '', search: '' };
  assert.equal(INBOX_PAGE, 50);
  assert.equal(inboxQuery(none), 'limit=50&offset=0');
  assert.equal(inboxQuery({ ...none, department: 'all', branchQueue: 'DAQQI', kind: 'staff' }), 'department=all&branch=DAQQI&origin=staff&limit=50&offset=0');
  assert.equal(inboxQuery({ ...none, pageNo: 3 }), 'limit=50&offset=150', 'the fourth page of the work in hand starts at 150');
  assert.equal(inboxQuery({ ...none, view: 'overdue' }), 'view=overdue&limit=50&offset=0');
  assert.equal(inboxQuery({ ...none, view: 'pending', source: 'contact', category: 'billing', priority: 'urgent', owner: 'mine', search: 'مها' }),
    'view=pending&limit=50&offset=0&source=contact&category=billing&priority=urgent&assignee=mine&q=%D9%85%D9%87%D8%A7');
  assert.equal(inboxQuery({ ...none, archived: true }), 'archive=1&limit=50&offset=0');
  assert.equal(inboxQuery({ ...none, archived: true, view: 'overdue', pageNo: 2 }), 'archive=1&limit=50&offset=100', 'the archive has no tile');
  assert.equal(inboxQuery({ ...none, archived: true, pageNo: 1, search: 'مها', kind: 'client' }), 'origin=client&archive=1&limit=50&offset=50&q=%D9%85%D9%87%D8%A7');
});

test('reading the answer: every figure is the server\'s, a missing list is an empty one and a missing figure is zero', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const { readInbox, pageRange } = r.module;
  const answer = {
    tickets: [{ id: 1 }, { id: 2 }], contacts: [{ id: 'c' }], contactsTotal: '120', total: '2008', archiveCount: '41',
    originCounts: { client: { active: 2, archived: 40 }, staff: { active: 1, archived: 1 } },
    counts: { waiting: '2108', pending: 3, overdue: '17', oldestHours: 90 }, websiteMessages: { active: '100', archived: 30 },
    filterOptions: { owners: [{ id: 'a', name: 'سما' }, { id: 'b' }], categories: ['technical', 'billing'] },
  };
  const read = readInbox(answer);
  assert.equal(read.tickets.length, 2);
  assert.equal(read.total, 2008, 'the pager counts every ticket the filters match, not the page');
  assert.equal(read.contactsTotal, 120);
  assert.equal(read.archiveCount, 41);
  assert.deepEqual(read.counts, { waiting: 2108, pending: 3, overdue: 17, oldestHours: 90 }, 'the tiles are the database\'s counts, not the length of what was loaded');
  assert.deepEqual(read.websiteMessages, { active: 100, archived: 30 });
  assert.deepEqual(read.originCounts, answer.originCounts);
  assert.deepEqual(read.owners, [['a', 'سما'], ['b', 'موظف']]);
  assert.deepEqual(read.categories, ['technical', 'billing']);
  for (const nothing of [null, undefined, {}, { tickets: 'x', contacts: {}, counts: { waiting: 'x' } }]) {
    const empty = readInbox(nothing);
    assert.deepEqual([empty.tickets, empty.contacts, empty.total, empty.archiveCount, empty.originCounts, empty.counts.waiting, empty.owners, empty.categories],
      [[], [], 0, 0, null, 0, [], []], JSON.stringify(nothing));
  }
  assert.deepEqual(pageRange(0, 2008), { from: 1, to: 50, hasNext: true });
  assert.deepEqual(pageRange(40, 2008), { from: 2001, to: 2008, hasNext: false }, 'the last page ends at the total');
  assert.deepEqual(pageRange(0, 0), { from: 0, to: 0, hasNext: false });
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
  // No figure of the screen is computed from the rows it holds: the tiles, the tab badge and the pager read the server's counts.
  for (const computed of ['inboxCounts', 'filterInbox', 'activeCount', 'websiteMessages={kind === \'staff\' ? 0 : contacts.length}']) {
    assert.ok(!screen.includes(computed), `«${computed}»: the screen must not count or filter the page it holds`);
  }
  assert.match(screen, /setCounts\(read\.counts\)/);
  assert.match(screen, /setTotal\(read\.total\)/);
});
