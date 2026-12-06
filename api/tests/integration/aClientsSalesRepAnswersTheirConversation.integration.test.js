'use strict';
/**
 * 6 Dec 2026 review (B10): in «صندوق الرسائل» a client's conversation was the customer-service owner's alone — the client's sales rep saw it through the
 * lead and was refused the reply. Real MariaDB, the real app over HTTP: the client's rep and the client's CS (both seeing only their own) each see it and get past the
 * ownership check to the send (here refused only because no WhatsApp channel is connected); another rep sees nothing and is told so. Runs only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-inbox-owner-it';
let pool; let app; let rep; let cs; let stranger;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  rep = await signInStaff(pool, app, { tenantId: T, id: 'st-io-rep', role: 'SALES', name: 'مندوبة العميل' });
  cs = await signInStaff(pool, app, { tenantId: T, id: 'st-io-cs', role: 'SALES', name: 'خدمة العملاء' });
  stranger = await signInStaff(pool, app, { tenantId: T, id: 'st-io-other', role: 'SALES', name: 'مندوبة تانية' });
  await pool.query(
    "INSERT INTO subscribers (id, tenant_id, name, phone, branch, is_active, assigned_sales_id, assigned_cs_id, created_at) VALUES ('sub-io', ?, 'عميلة', '01055550001', 'ONLINE_EGYPT', 1, 'st-io-rep', 'st-io-cs', NOW())",
    [T]);
  await pool.query(
    "INSERT INTO communications (id, tenant_id, subscriber_id, type, direction, date, notes, created_at) VALUES ('cm-io-1', ?, 'sub-io', 'WHATSAPP', 'IN', NOW(), 'عايزة أعرف ميعاد المحاضرة', NOW())",
    [T]);
});
after(async () => {
  if (!ENABLED) return;
  for (const table of ['communications', 'subscribers']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  await app?.close(); await pool.end().catch(() => {});
});

const list = session => app.call('GET', '/api/admin/messaging/inbox', { session });
const answer = session => app.call('POST', '/api/admin/messaging/inbox/reply', { session, body: { subscriberId: 'sub-io', message: 'المحاضرة السبت الساعة 7' } });

test('the client\'s sales rep and CS see the conversation and may answer it; another rep sees nothing', { skip }, async () => {
  for (const session of [rep, cs]) {
    const seen = await list(session);
    assert.equal(seen.status, 200, seen.text);
    assert.deepEqual(seen.body.map(row => row.subscriber_id), ['sub-io'], session.name);
    const sent = await answer(session);
    assert.notEqual(sent.status, 404, `${session.name}: ${sent.text}`);
    assert.notEqual(sent.status, 403, `${session.name}: ${sent.text}`);
  }
  const hidden = await list(stranger);
  assert.equal(hidden.status, 200, hidden.text);
  assert.deepEqual(hidden.body, []);
  assert.equal((await answer(stranger)).status, 404);
});

// P6 (6 Dec 2026): the list groups the conversations of the last 90 days unless asked for more, not every message ever logged.
test('a conversation silent for half a year is not in the default list, and is with ?days=365', { skip }, async () => {
  await pool.query(
    "INSERT INTO subscribers (id, tenant_id, name, phone, branch, is_active, assigned_sales_id, created_at) VALUES ('sub-io-old', ?, 'عميلة قديمة', '01055550002', 'ONLINE_EGYPT', 1, 'st-io-rep', NOW())", [T]);
  await pool.query(
    "INSERT INTO communications (id, tenant_id, subscriber_id, type, direction, date, notes, created_at) VALUES ('cm-io-old', ?, 'sub-io-old', 'WHATSAPP', 'IN', NOW() - INTERVAL 200 DAY, 'سؤال قديم', NOW())", [T]);
  const recent = await list(rep);
  assert.ok(!recent.body.some(row => row.subscriber_id === 'sub-io-old'));
  const year = await app.call('GET', '/api/admin/messaging/inbox?days=365', { session: rep });
  assert.ok(year.body.some(row => row.subscriber_id === 'sub-io-old'), year.text);
});
