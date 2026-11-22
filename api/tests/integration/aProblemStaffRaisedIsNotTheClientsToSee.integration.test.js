'use strict';
/**
 * 22 Nov 2026, owner: a problem an employee raises about a client is not visible to the client in «حسابي ← الدعم» — not in the list, not by id, and nobody tells the client
 * about it. A problem the client opened stays as it was. Real MariaDB, over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, signInCustomer, ensureTenant } = require('./support/http');

const T = 'tenant-staffraised-it';
let pool; let app; let support; let client; let ownId; let staffId;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  support = await signInStaff(pool, app, { tenantId: T, id: 'st-sr-support', role: 'SUPPORT', name: 'خدمة العملاء' });
  client = await signInCustomer(pool, app, { tenantId: T, id: 'sub-sr-1', name: 'عميل المشاكل', phone: '01066660001' });
  const own = await app.call('POST', '/api/me/tickets', { session: client, body: { subject: 'مشكلتي أنا', body: 'مش قادر أدخل الكورس', category: 'technical' } });
  assert.equal(own.status, 200, own.text);
  ownId = own.body.id;
  const raised = await app.call('POST', '/api/admin/cs/tickets', { session: support, body: { subscriber_id: 'sub-sr-1', subject: 'موظف فتحها عن العميل', body: 'العميل اتأخر في السداد', category: 'billing', channel: 'phone' } });
  assert.equal(raised.status, 200, raised.text);
  staffId = raised.body.id;
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('a ticket is marked staff-raised only when an employee raised it', { skip }, async () => {
  const [rows] = await pool.query('SELECT id, raised_by_staff FROM support_tickets WHERE tenant_id=?', [T]);
  assert.equal(Number(rows.find(row => row.id === ownId).raised_by_staff), 0);
  assert.equal(Number(rows.find(row => row.id === staffId).raised_by_staff), 1);
});

test('the client lists only the problems he opened', { skip }, async () => {
  const list = await app.call('GET', '/api/me/tickets', { session: client });
  assert.equal(list.status, 200, list.text);
  assert.deepEqual(list.body.map(row => row.id), [ownId]);
});

test('the client gets 404 for a staff-raised problem by id, and cannot reply to it', { skip }, async () => {
  const detail = await app.call('GET', `/api/me/tickets/${staffId}`, { session: client });
  assert.equal(detail.status, 404, detail.text);
  const reply = await app.call('POST', `/api/me/tickets/${staffId}/reply`, { session: client, body: { body: 'أنا شايف التذكرة' } });
  assert.equal(reply.status, 404, reply.text);
  const own = await app.call('GET', `/api/me/tickets/${ownId}`, { session: client });
  assert.equal(own.status, 200, own.text);
});

test('the client\'s timeline does not carry it', { skip }, async () => {
  const timeline = await app.call('GET', '/api/me/timeline', { session: client });
  assert.equal(timeline.status, 200, timeline.text);
  const support = timeline.body.filter(row => row.category === 'support').map(row => row.entity_id || row.entityId);
  assert.ok(!support.includes(staffId), JSON.stringify(support));
});

test('a staff reply on it tells the client nothing, and the support agent still sees both kinds', { skip }, async () => {
  const reply = await app.call('POST', `/api/admin/tickets/${staffId}/reply`, { session: support, body: { body: 'تم التواصل مع العميل' } });
  assert.equal(reply.status, 200, reply.text);
  const [[told]] = await pool.query("SELECT COUNT(*) AS n FROM notifications WHERE tenant_id=? AND subscriber_id='sub-sr-1' AND type='client_ticket_reply'", [T]);
  assert.equal(Number(told.n), 0);
  const [[mail]] = await pool.query("SELECT COUNT(*) AS n FROM outbox WHERE tenant_id=? AND ref_id=?", [T, staffId]).catch(() => [[{ n: 0 }]]);
  assert.equal(Number(mail.n), 0);
  const ownReply = await app.call('POST', `/api/admin/tickets/${ownId}/reply`, { session: support, body: { body: 'جرب تاني' } });
  assert.equal(ownReply.status, 200, ownReply.text);
  const [[toldOwn]] = await pool.query("SELECT COUNT(*) AS n FROM notifications WHERE tenant_id=? AND subscriber_id='sub-sr-1' AND type='client_ticket_reply'", [T]);
  assert.equal(Number(toldOwn.n), 1, 'the client is still told about his own problem');
  const a = await app.call('GET', `/api/admin/tickets/${staffId}`, { session: support });
  const b = await app.call('GET', `/api/admin/tickets/${ownId}`, { session: support });
  assert.equal(a.status, 200, a.text);
  assert.equal(b.status, 200, b.text);
});
