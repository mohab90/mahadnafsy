'use strict';
/**
 * 16 Nov 2026 report, suggestion 16: a client opens a ticket from «حسابي ← الدعم» with the kind of problem and a picture. The kind routes it (a payment problem
 * to collection); the picture is kept apart from the ticket row (migration 400), read by the client who sent it and by customer service, and by no other client.
 * A file that is not a picture is refused in words. Real MariaDB, over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, signInCustomer, ensureTenant } = require('./support/http');

const T = 'tenant-ticketpic-it';
// A 1×1 PNG.
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
let pool; let app; let admin; let client; let ticketId;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-tp-admin', role: 'ADMIN', name: 'المدير' });
  client = await signInCustomer(pool, app, { tenantId: T, id: 'sub-tp-1', name: 'عميلة الصورة', phone: '01077770001' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('a ticket with a payment problem and a picture goes to collection and keeps the picture apart', { skip }, async () => {
  const res = await app.call('POST', '/api/me/tickets', { session: client, body: { category: 'billing', subject: 'القسط مش ظاهر', body: 'دفعت ومش ظاهر', image: PNG } });
  assert.equal(res.status, 200, res.text);
  ticketId = res.body.id;
  const [[ticket]] = await pool.query('SELECT category, department FROM support_tickets WHERE tenant_id=? AND id=?', [T, ticketId]);
  assert.deepEqual([ticket.category, ticket.department], ['billing', 'collection']);
  const [[row]] = await pool.query('SELECT COUNT(*) AS n FROM ticket_attachments WHERE tenant_id=? AND ticket_id=?', [T, ticketId]);
  assert.equal(Number(row.n), 1);
});

test('the client and customer service open the picture; another client does not', { skip }, async () => {
  const mine = await app.call('GET', `/api/me/tickets/${ticketId}`, { session: client });
  assert.equal(mine.body.attachments.length, 1, mine.text);
  const attachmentId = mine.body.attachments[0].id;
  const own = await app.call('GET', `/api/me/tickets/${ticketId}/attachments/${attachmentId}`, { session: client });
  assert.equal(own.body.image, PNG);
  const staff = await app.call('GET', `/api/admin/tickets/${ticketId}`, { session: admin });
  assert.deepEqual(staff.body.attachments.map(a => a.id), [attachmentId]);
  const seen = await app.call('GET', `/api/admin/tickets/${ticketId}/attachments/${attachmentId}`, { session: admin });
  assert.equal(seen.body.image, PNG);
  const list = await app.call('GET', '/api/admin/tickets', { session: admin });
  assert.ok(!JSON.stringify(list.body).includes('base64'), 'the inbox list carries no pictures');
  const other = await signInCustomer(pool, app, { tenantId: T, id: 'sub-tp-2', name: 'عميل تاني', phone: '01077770002' });
  const theirs = await app.call('GET', `/api/me/tickets/${ticketId}/attachments/${attachmentId}`, { session: other });
  assert.equal(theirs.status, 404);
});

test('a file that is not a picture is refused in words, and no ticket is opened', { skip }, async () => {
  const res = await app.call('POST', '/api/me/tickets', { session: client, body: { category: 'technical', subject: 'ملف', body: 'ملف', image: 'data:application/pdf;base64,JVBERi0=' } });
  assert.equal(res.status, 400, res.text);
  assert.equal(res.body.code, 'TICKET_IMAGE_INVALID');
  const [[row]] = await pool.query("SELECT COUNT(*) AS n FROM support_tickets WHERE tenant_id=? AND subject='ملف'", [T]);
  assert.equal(Number(row.n), 0);
});
