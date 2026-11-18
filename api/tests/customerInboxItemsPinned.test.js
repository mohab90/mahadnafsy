'use strict';
/**
 * The customer inbox screen turned the server's rows into items, counted its tabs and filtered its list inside the component (833 lines). Those rules are functions now
 * (admin/pages/dashboard/tabs/inbox/inboxItems.ts) and are pinned: the phone read out of an enquiry's text, waiting-first ordering, the owner filter, the archive keeping the server's order.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { renderAdmin } = require('./_renderAdmin');

const load = () => renderAdmin('admin/pages/dashboard/tabs/inbox/inboxItems.ts');
const hoursAgo = h => new Date(Date.now() - h * 3600000).toISOString();

test('a ticket becomes an item with its client, its owner and the phone found in the enquiry\'s own text', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const [item] = r.module.inboxItemsOf([{ id: 7, subject: 'مشكلة دخول', subscriber_name: 'منى', body: 'مش قادرة أدخل. رقم الهاتف: 01012345678', status: 'open', priority: 'high', assigned_to: 'st1', assignee_name: 'سما', escalated_at: '2026-11-01', created_at: hoursAgo(5), channel: 'web' }], []);
  assert.equal(item.id, '7');
  assert.equal(item.source, 'ticket');
  assert.equal(item.title, 'مشكلة دخول');
  assert.equal(item.person, 'منى');
  assert.equal(item.phone, '01012345678');
  assert.equal(item.escalated, true);
  assert.equal(item.fromWebsite, true);
  assert.equal(item.assigneeName, 'سما');
  const bare = r.module.inboxItemsOf([{ id: 1, status: 'open', created_at: hoursAgo(1) }], [])[0];
  assert.equal(bare.title, 'تذكرة');
  assert.equal(bare.person, 'عميل');
  assert.equal(bare.priority, 'medium');
});

test('a website message becomes an item from a visitor, never escalated', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const [item] = r.module.inboxItemsOf([], [{ id: 'c1', subject: 'technical', preview: 'الموقع بطيء', status: 'new', created_at: hoursAgo(2) }]);
  assert.equal(item.source, 'contact');
  assert.equal(item.person, 'زائر');
  assert.equal(item.fromWebsite, true);
  assert.equal(item.escalated, false);
  assert.equal(item.detail, 'الموقع بطيء');
});

test('the counts split the list by status and say how long the longest wait is', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const items = r.module.inboxItemsOf([
    { id: 1, status: 'open', created_at: hoursAgo(30) }, { id: 2, status: 'open', created_at: hoursAgo(3) },
    { id: 3, status: 'resolved', created_at: hoursAgo(1) }, { id: 4, status: 'closed', created_at: hoursAgo(1) },
  ], []);
  const counts = r.module.inboxCounts(items);
  assert.equal(counts.all, 4);
  assert.equal(counts.closed, 1);
  assert.equal(counts.done, 1);
  assert.equal(counts.waiting, counts.open + counts.pending, 'what is waiting is what is open or pending');
  assert.ok(counts.oldestHours >= 29, 'the longest wait');
  assert.equal(r.module.inboxCounts([]).oldestHours, 0);
});

test('the list shows what waits, the longest-waiting first, and the archive keeps the server\'s order', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const items = r.module.inboxItemsOf([
    { id: 'new', status: 'open', created_at: hoursAgo(2), assigned_to: 'st1', category: 'billing' },
    { id: 'old', status: 'open', created_at: hoursAgo(50), assigned_to: '', category: 'access' },
    { id: 'done', status: 'resolved', created_at: hoursAgo(80), assigned_to: 'st2', category: 'billing' },
  ], []);
  const base = { view: 'waiting', archived: false, sourceFilter: 'all', categoryFilter: '', priorityFilter: '', ownerFilter: '', query: '', mineId: 'st1' };
  assert.deepEqual(r.module.filterInbox(items, base).map(i => i.id), ['old', 'new']);
  assert.deepEqual(r.module.filterInbox(items, { ...base, view: 'all' }).map(i => i.id).sort(), ['done', 'new', 'old']);
  assert.deepEqual(r.module.filterInbox(items, { ...base, ownerFilter: 'mine' }).map(i => i.id), ['new']);
  assert.deepEqual(r.module.filterInbox(items, { ...base, ownerFilter: 'none' }).map(i => i.id), ['old']);
  assert.deepEqual(r.module.filterInbox(items, { ...base, view: 'all', categoryFilter: 'billing' }).map(i => i.id).sort(), ['done', 'new']);
  assert.deepEqual(r.module.filterInbox(items, { ...base, query: 'OLD' }).map(i => i.id), [], 'the words typed search the title, person, phone, email, code and text');
  assert.deepEqual(r.module.filterInbox(items, { ...base, archived: true }).map(i => i.id), ['new', 'old', 'done'], 'the archive is not filtered by tab or reordered');
});

test('the owners and the categories are the ones the list holds', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const items = r.module.inboxItemsOf([
    { id: 1, status: 'open', created_at: hoursAgo(1), assigned_to: 'b', assignee_name: 'ياسمين', category: 'x' },
    { id: 2, status: 'open', created_at: hoursAgo(1), assigned_to: 'a', assignee_name: 'أحمد', category: 'x' },
    { id: 3, status: 'open', created_at: hoursAgo(1), assigned_to: 'c', category: 'y' },
  ], []);
  assert.deepEqual(r.module.ownersOf(items).map(([id]) => id), ['a', 'c', 'b'].sort((p, q) => ({ a: 'أحمد', c: 'موظف', b: 'ياسمين' }[p]).localeCompare({ a: 'أحمد', c: 'موظف', b: 'ياسمين' }[q], 'ar')));
  assert.deepEqual(r.module.categoriesOf(items), ['x', 'y']);
});

test('a ticket says whose it is: the client\'s own, or an internal case an employee raised; a website message is the client\'s', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const [client, staff, unknown] = r.module.inboxItemsOf([
    { id: 1, status: 'open', origin: 'client', created_at: hoursAgo(1) },
    { id: 2, status: 'open', origin: 'staff', raised_by_name: 'سارة', created_at: hoursAgo(1) },
    { id: 3, status: 'open', created_at: hoursAgo(1) },
  ], []);
  assert.equal(client.origin, 'client');
  assert.equal(staff.origin, 'staff');
  assert.equal(staff.raisedBy, 'سارة');
  assert.equal(unknown.origin, 'client');
  assert.equal(r.module.inboxItemsOf([], [{ id: 'c', status: 'new', created_at: hoursAgo(1) }])[0].origin, 'client');
});
