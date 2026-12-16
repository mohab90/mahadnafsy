'use strict';
/**
 * QA 52: a website enquiry whose phone matches a client was tied to that client's file on its own, so anyone who typed a client's number
 * opened a conversation on it. The match is now a suggestion: the ticket has no client until an employee links it from the inbox, or
 * says it is someone else. Over HTTP on a real MariaDB.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-enquiry-suggest-it';
let pool; let app; let support;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  support = require('./support/http');
  await support.ensureTenant(pool, T);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at) VALUES ('sub-es-1', ?, 'منى العميلة', '01011112222', 'mona@example.test', 'DAQQI', 'branch-daqqi', 1, UTC_TIMESTAMP())", [T]);
  app = await support.startApp(pool);
});
after(async () => { if (ENABLED) { await app.close(); await pool.end(); } });

const enquire = (phone, ip) => app.call('POST', '/api/public/enquiry', {
  tenantId: T, headers: { 'x-forwarded-for': ip },
  body: { name: 'زائر', phone, email: '', message: 'عايز أعرف مواعيد الكورس', department: 'support' },
});

test('an enquiry with a client\'s phone is not on the client\'s file; the employee links it after checking', { skip }, async () => {
  const sent = await enquire('01011112222', '203.0.113.81');
  assert.equal(sent.status, 200, sent.text);
  const [[ticket]] = await pool.query('SELECT subscriber_id, suggested_subscriber_id FROM support_tickets WHERE id=? AND tenant_id=?', [sent.body.ticketId, T]);
  assert.equal(ticket.subscriber_id, null, 'typing a number does not open a conversation on that client\'s file');
  assert.equal(ticket.suggested_subscriber_id, 'sub-es-1', 'the match is kept for the employee');

  const reader = await support.signInStaff(pool, app, { tenantId: T, id: 'st-es-0', role: 'SALES', permissions: ['view_subscribers'] });
  const refused = await app.call('PUT', `/api/admin/tickets/${sent.body.ticketId}/link-client`, { session: reader, body: { action: 'link' } });
  assert.equal(refused.status, 403, 'linking is the inbox\'s work');

  const admin = await support.signInStaff(pool, app, { tenantId: T, id: 'st-es-1', role: 'ADMIN' });
  const inbox = await app.call('GET', '/api/admin/cs/inbox', { session: admin });
  assert.equal(inbox.status, 200, inbox.text);
  const row = (inbox.body.tickets || inbox.body.items || []).find(item => item.id === sent.body.ticketId);
  assert.ok(row, 'the enquiry is in the inbox');
  assert.equal(row.suggested_subscriber_id, 'sub-es-1');
  assert.match(String(row.suggested_client), /منى العميلة/);

  const linked = await app.call('PUT', `/api/admin/tickets/${sent.body.ticketId}/link-client`, { session: admin, body: { action: 'link' } });
  assert.equal(linked.status, 200, linked.text);
  const [[after]] = await pool.query('SELECT subscriber_id, suggested_subscriber_id, branch FROM support_tickets WHERE id=? AND tenant_id=?', [sent.body.ticketId, T]);
  assert.equal(after.subscriber_id, 'sub-es-1');
  assert.equal(after.suggested_subscriber_id, null);
  const again = await app.call('PUT', `/api/admin/tickets/${sent.body.ticketId}/link-client`, { session: admin, body: { action: 'link' } });
  assert.equal(again.status, 409, 'nothing left to link');
  const [[event]] = await pool.query("SELECT actor_name FROM ticket_events WHERE ticket_id=? AND tenant_id=? AND event_type='client_linked'", [sent.body.ticketId, T]);
  assert.ok(event, 'the link is in the ticket\'s history');
});

test('"not them" clears the suggestion and leaves the ticket without a client', { skip }, async () => {
  const sent = await enquire('01011112222', '203.0.113.82');
  const admin = await support.signInStaff(pool, app, { tenantId: T, id: 'st-es-2', role: 'ADMIN' });
  const dismissed = await app.call('PUT', `/api/admin/tickets/${sent.body.ticketId}/link-client`, { session: admin, body: { action: 'dismiss' } });
  assert.equal(dismissed.status, 200, dismissed.text);
  const [[ticket]] = await pool.query('SELECT subscriber_id, suggested_subscriber_id FROM support_tickets WHERE id=? AND tenant_id=?', [sent.body.ticketId, T]);
  assert.equal(ticket.subscriber_id, null);
  assert.equal(ticket.suggested_subscriber_id, null);
  const bad = await app.call('PUT', `/api/admin/tickets/${sent.body.ticketId}/link-client`, { session: admin, body: { action: 'sub-es-1' } });
  assert.equal(bad.status, 400, 'a client cannot be named in the request');
});
