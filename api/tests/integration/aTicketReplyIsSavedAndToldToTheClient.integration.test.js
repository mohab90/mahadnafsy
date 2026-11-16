'use strict';
/**
 * 16 Nov 2026 full test: customer service could answer a ticket only while the client had the conversation open («الشات مقفول — العميل مش فاتح المحادثة»), though the reply is kept and
 * the client reads it on the next visit. Now the reply is always saved; the client is told — in the site's own notifications, and by e-mail / WhatsApp as before — and the client's
 * ticket shows it. Real MariaDB, over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, signInCustomer, ensureTenant } = require('./support/http');

const T = 'tenant-ticketreply-it';
let pool; let app; let support; let client;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  support = await signInStaff(pool, app, { tenantId: T, id: 'st-tr-support', role: 'SUPPORT', name: 'خدمة العملاء' });
  client = await signInCustomer(pool, app, { tenantId: T, id: 'sub-tr-1', name: 'عميلة التذاكر', phone: '01088880001' });
  await pool.query(
    `INSERT INTO support_tickets (id, tenant_id, ticket_code, subject, status, department, subscriber_id, subscriber_email, subscriber_name)
     VALUES ('tk-tr-1', ?, 'TK-TR-1', 'سؤال عن الكورس', 'open', 'support', 'sub-tr-1', ?, 'عميلة التذاكر')`, [T, client.email]);
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('a reply is saved although the client is not on the page', { skip }, async () => {
  const res = await app.call('POST', '/api/admin/tickets/tk-tr-1/reply', { session: support, body: { body: 'أهلاً، الكورس بيفتح من حسابك.' } });
  assert.equal(res.status, 200, res.text);
  const [[row]] = await pool.query("SELECT COUNT(*) AS n FROM ticket_replies WHERE tenant_id=? AND ticket_id='tk-tr-1' AND author_type='STAFF'", [T]);
  assert.equal(Number(row.n), 1);
});

test('the client is told in the site\'s notifications, and reads it as read once opened', { skip }, async () => {
  const list = await app.call('GET', '/api/notifications/broadcasts', { session: client });
  assert.equal(list.status, 200, list.text);
  const mine = list.body.notifications.filter(item => /تذكرتك/.test(item.title || item.message || ''));
  assert.equal(mine.length, 1, JSON.stringify(list.body));
  assert.equal(list.body.readIds.includes(mine[0].id), false);
  const read = await app.call('PATCH', `/api/notifications/broadcasts/${encodeURIComponent(mine[0].id)}/read`, { session: client, body: {} });
  assert.equal(read.status, 200, read.text);
  const again = await app.call('GET', '/api/notifications/broadcasts', { session: client });
  assert.equal(again.body.readIds.includes(mine[0].id), true);
});

test('another client never sees it', { skip }, async () => {
  const other = await signInCustomer(pool, app, { tenantId: T, id: 'sub-tr-2', name: 'عميل تاني', phone: '01088880002' });
  const list = await app.call('GET', '/api/notifications/broadcasts', { session: other });
  assert.equal(list.body.notifications.filter(item => /تذكرتك/.test(item.title || item.message || '')).length, 0);
});

test('the client\'s ticket shows the reply', { skip }, async () => {
  const thread = await app.call('GET', '/api/me/tickets/tk-tr-1', { session: client });
  assert.equal(thread.status, 200, thread.text);
  assert.equal(thread.body.replies.length, 1);
});
