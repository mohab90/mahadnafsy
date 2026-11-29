'use strict';
/**
 * 29 Nov 2026, the owner: the rep adds the customer as a lead from inside the conversation, and a number the customer writes ties the conversation to whoever holds it.
 * Over HTTP with a real sign-in — a sales rep holding the inbox and nothing of «قاعدة العملاء» — and a real MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-inbox-work-it';
let pool; let app; let rep; let other; let messenger; let count = 0;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  messenger = require('../../lib/messenger');
  await ensureTenant(pool, T);
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp)
     VALUES ('co-iw', ?, 'ك', '', '', '', '', 'GENERAL', 'RECORDED', 1000)`, [T]);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, phone2, is_active, created_at) VALUES
       ('sub-iw-1', ?, 'هالة العميلة', '1017700001', NULL, 1, NOW()),
       ('sub-iw-2', ?, 'عميل', '1017700002', NULL, 1, NOW()),
       ('sub-iw-3', ?, 'صاحبه', '1017700003', '1017700002', 1, NOW())`, [T, T, T]);
  await pool.query(
    `INSERT INTO leads (id, tenant_id, name, phone, source, status, hidden, created_at)
     VALUES ('lead-iw', ?, 'ليد قديم', '01017700009', 'website', 'new', 0, NOW())`, [T]);
  app = await startApp(pool);
  const permissions = ['view_dashboard', 'view_leads', 'manage_leads', 'manage_payments', 'use_team_inbox'];
  rep = await signInStaff(pool, app, { tenantId: T, id: 'st-iw', role: 'SALES', name: 'سارة', permissions });
  other = await signInStaff(pool, app, { tenantId: T, id: 'st-iw-2', role: 'SALES', name: 'دنيا', permissions });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

async function says(psid, text) {
  count += 1;
  const [message] = messenger.extractMessengerMessages({
    object: 'page', entry: [{ id: 'P', messaging: [{ sender: { id: psid }, timestamp: Date.now(), message: { mid: `mid-iw-${count}`, text } }] }],
  });
  await messenger.recordInboundMessenger({ tenantId: T, ...message });
  const [[thread]] = await pool.query('SELECT * FROM inbox_threads WHERE tenant_id=? AND contact_key=?', [T, psid]);
  await pool.query("UPDATE inbox_threads SET assigned_staff_id='st-iw' WHERE id=?", [thread.id]);
  return thread;
}
const url = (thread, tail = '') => `/api/admin/team-inbox/threads/${thread.id}${tail}`;

test('a number the customer writes ties the conversation to the one client who holds it, and says so; untied by the rep, it stays untied', { skip }, async () => {
  const thread = await says('psid-iw-1', 'رقمي ٠١٠ ١٧٧٠ ٠٠٠١ كلموني');
  assert.equal(thread.subscriber_id, 'sub-iw-1');
  const opened = await app.call('GET', url(thread), { session: rep });
  assert.equal(opened.body.thread.unadded, false);
  assert.ok(opened.body.notes.some(note => note.body.includes('هالة العميلة')), 'the conversation says who');
  assert.equal((await app.call('POST', url(thread, '/unlink'), { session: rep, body: {} })).status, 200);
  assert.equal((await says('psid-iw-1', 'تاني 01017700001')).subscriber_id, null, 'not tied again behind her back');
});

test('a number two people share, or two numbers, tie nobody; a lead\'s number ties the lead, and the next message leaves it there', { skip }, async () => {
  assert.equal((await says('psid-iw-2', '01017700002')).subscriber_id, null);
  assert.equal((await says('psid-iw-6', '01017700001 او 01017700003')).subscriber_id, null);
  assert.equal((await says('psid-iw-3', 'رقمي +201017700009')).lead_id, 'lead-iw');
  const tied = await says('psid-iw-3', 'تمام');
  assert.equal(tied.lead_id, 'lead-iw');
  // Untied, it is back on the record the conversation began with — and one that was never tied has nothing to untie.
  assert.equal((await app.call('GET', url(tied), { session: rep })).body.thread.tied, true);
  assert.equal((await app.call('POST', url(tied, '/unlink'), { session: rep, body: {} })).status, 200);
  const back = await app.call('GET', url(tied), { session: rep });
  assert.deepEqual([back.body.thread.tied, back.body.thread.unadded], [false, true]);
  assert.equal((await app.call('POST', url(tied, '/unlink'), { session: rep, body: {} })).status, 409);
});

test('an old conversation with a number in it is tied when it is opened', { skip }, async () => {
  const thread = await says('psid-iw-7', 'سلام');
  await pool.query("UPDATE communications SET notes='كلموني 01017700001' WHERE thread_id=?", [thread.id]);
  const opened = await app.call('GET', url(thread), { session: rep });
  assert.equal(opened.body.thread.subscriber_id, 'sub-iw-1');
});

test('the rep adds the customer as a lead from the conversation, once, and logs a contact; a colleague who does not hold it cannot', { skip }, async () => {
  const thread = await says('psid-iw-4', 'عايزة تفاصيل');
  const body = { phone: '01017700044', name: 'منى سامي', courseId: 'co-iw' };
  assert.equal((await app.call('GET', url(thread), { session: rep })).body.thread.unadded, true);
  assert.equal((await app.call('POST', url(thread, '/lead'), { session: other, body })).status, 404);
  const added = await app.call('POST', url(thread, '/lead'), { session: rep, body });
  assert.equal(added.status, 200, added.text);
  const [[lead]] = await pool.query('SELECT name, hidden, client_type, assigned_sales_id FROM leads WHERE id=?', [added.body.leadId]);
  assert.deepEqual([lead.name, Number(lead.hidden), lead.client_type, lead.assigned_sales_id], ['منى سامي', 0, 'LEAD_LOCAL_NEW', 'st-iw']);
  assert.equal((await app.call('POST', url(thread, '/lead'), { session: rep, body: { ...body, phone: '01017700045' } })).status, 409);
  const logged = await app.call('POST', `/api/admin/crm/leads/${added.body.leadId}/interactions`, { session: rep, body: { type: 'call', notes: 'كلمتها' } });
  assert.ok(logged.status < 300, logged.text);
});

test('adding with a number that is already a client\'s ties the conversation to that client', { skip }, async () => {
  const thread = await says('psid-iw-5', 'سلام');
  const added = await app.call('POST', url(thread, '/lead'), { session: rep, body: { phone: '01017700001', name: 'هالة', courseId: 'co-iw' } });
  assert.equal(added.status, 200, added.text);
  assert.equal(added.body.linked, 'client');
  assert.equal((await pool.query('SELECT subscriber_id FROM inbox_threads WHERE id=?', [thread.id]))[0][0].subscriber_id, 'sub-iw-1');
});

test('a price, a date or an order number is not a phone', () => {
  const { phonesIn } = require('../../lib/inboxPhoneLink');
  assert.deepEqual(phonesIn('الكورس ب 3500 جنيه يوم 29/11/2026 الساعة 10:30 رقم الطلب 123456789012'), []);
  assert.equal(phonesIn('01017700001').length, 1);
});
