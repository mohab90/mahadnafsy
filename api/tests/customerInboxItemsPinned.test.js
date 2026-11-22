'use strict';
/**
 * The customer inbox screen turned the server's rows into items inside the component. That rule is a function now (admin/pages/dashboard/tabs/inbox/inboxItems.ts) and is pinned: the phone
 * read out of an enquiry's text, who raised a ticket, a website message as a visitor's. The counting, the filtering and the lists of owners and types are the server's
 * (tests/integration/ticketListsAreCountedAndPagedByTheServer.integration.test.js).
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
