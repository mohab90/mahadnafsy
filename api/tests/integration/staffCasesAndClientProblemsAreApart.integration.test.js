'use strict';
/**
 * 19 Nov 2026: a problem an employee raised looked like a chat with the client. The inbox now tells the two apart — `origin`
 * on every ticket, a filter, and each kind's figure counted by the database — and an internal case is worked in notes that
 * the client never sees and is never sent. Real MariaDB, over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, signInCustomer, ensureTenant } = require('./support/http');

const T = 'tenant-origin-it';
let pool; let app; let admin; let client; let staffTicket;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-origin-admin', role: 'ADMIN', name: 'مدير الخدمة' });
  client = await signInCustomer(pool, app, { tenantId: T, id: 'sub-origin-1', name: 'عميلة الأصل', phone: '01077770001' });
  // The client writes from their dashboard; an employee raises a case about them.
  const mine = await app.call('POST', '/api/me/tickets', { session: client, body: { subject: 'الفيديو مش شغال', body: 'مش قادرة أفتح المحاضرة', category: 'technical' } });
  assert.equal(mine.status, 200, mine.text);
  const raised = await app.call('POST', '/api/admin/cs/tickets', { session: admin, body: {
    subscriber_id: 'sub-origin-1', subject: 'العميلة اتأخرت في القسط', body: 'محتاجين حد يتابع معاها', channel: 'internal', priority: 'high', category: 'general',
  } });
  assert.equal(raised.status, 200, raised.text);
  staffTicket = raised.body.id;
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('every ticket says whose it is, and each kind is counted by the database', { skip }, async () => {
  const all = await app.call('GET', '/api/admin/cs/inbox?department=all', { session: admin });
  assert.equal(all.status, 200, all.text);
  const origins = Object.fromEntries(all.body.tickets.map(row => [row.subject, row.origin]));
  assert.equal(origins['الفيديو مش شغال'], 'client');
  assert.equal(origins['العميلة اتأخرت في القسط'], 'staff');
  assert.deepEqual(all.body.originCounts, { client: { active: 1, archived: 0 }, staff: { active: 1, archived: 0 } });
});

test('the switch asks for one kind only, and keeps both figures', { skip }, async () => {
  const staff = await app.call('GET', '/api/admin/cs/inbox?department=all&origin=staff', { session: admin });
  assert.deepEqual(staff.body.tickets.map(row => row.subject), ['العميلة اتأخرت في القسط']);
  assert.deepEqual(staff.body.contacts, [], 'the site\'s messages are the clients\'');
  assert.equal(staff.body.originCounts.client.active, 1);
  const clients = await app.call('GET', '/api/admin/cs/inbox?department=all&origin=client', { session: admin });
  assert.deepEqual(clients.body.tickets.map(row => row.subject), ['الفيديو مش شغال']);
});

test('an internal note is kept for the staff, and the client neither sees it nor is sent anything', { skip }, async () => {
  const [[before]] = await pool.query('SELECT COUNT(*) AS n FROM message_outbox WHERE tenant_id=?', [T]);
  const note = await app.call('POST', `/api/admin/tickets/${staffTicket}/reply`, { session: admin, body: { body: 'كلمتها وهتدفع الخميس', internal: true } });
  assert.equal(note.status, 200, note.text);
  const [[afterNote]] = await pool.query('SELECT COUNT(*) AS n FROM message_outbox WHERE tenant_id=?', [T]);
  assert.equal(Number(afterNote.n), Number(before.n), 'nothing queued to the client');
  const [[notice]] = await pool.query("SELECT COUNT(*) AS n FROM notifications WHERE tenant_id=? AND type='client_ticket_reply'", [T]);
  assert.equal(Number(notice.n), 0);
  const detail = await app.call('GET', `/api/admin/tickets/${staffTicket}`, { session: admin });
  assert.equal(detail.body.origin, 'staff');
  assert.equal(detail.body.replies.length, 1);
  assert.equal(Number(detail.body.replies[0].is_internal), 1);
  // A case the staff raised is not the client's to see at all (owner, 22 Nov 2026), its notes even less.
  const thread = await app.call('GET', `/api/me/tickets/${staffTicket}`, { session: client });
  assert.equal(thread.status, 404, thread.text);
  assert.doesNotMatch(JSON.stringify(thread.body), /كلمتها وهتدفع الخميس/);
});

test('a reply in the client\'s own conversation still reaches them', { skip }, async () => {
  const [[ticket]] = await pool.query("SELECT id FROM support_tickets WHERE tenant_id=? AND subject='الفيديو مش شغال'", [T]);
  const reply = await app.call('POST', `/api/admin/tickets/${ticket.id}/reply`, { session: admin, body: { body: 'جربي تاني دلوقتي' } });
  assert.equal(reply.status, 200, reply.text);
  const thread = await app.call('GET', `/api/me/tickets/${ticket.id}`, { session: client });
  assert.equal(thread.body.replies.length, 1);
});
