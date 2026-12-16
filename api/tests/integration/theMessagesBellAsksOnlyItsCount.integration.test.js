'use strict';
// Seed rows stand for data already in the database: they go in as they are, with the table links unchecked (migration 492 keys new writes only).
/**
 * 6 Dec 2026 review (P15): the management's messages bell asked every 15 s for the 60 latest staff messages to read one number. ?countOnly=1 answers the count
 * alone; the box, when opened, still gets the messages. Real MariaDB; runs only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-messages-bell-it';
let pool;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await pool.query('DELETE FROM staff_messages WHERE tenant_id=?', [T]);
  await pool.query(
    "SET STATEMENT foreign_key_checks=0 FOR INSERT INTO staff_messages (id, tenant_id, staff_id, direction, author_name, body, created_at) VALUES ('sm-b1', ?, 'st-x', 'from_staff', 'موظف', 'سؤال', NOW()), ('sm-b2', ?, 'st-x', 'from_staff', 'موظف', 'سؤال تاني', NOW())",
    [T, T]);
});
after(async () => { if (ENABLED) { await pool.query('DELETE FROM staff_messages WHERE tenant_id=?', [T]); await pool.end(); } });

test('the bell gets the unread count alone; the opened box gets the messages', { skip }, async () => {
  const router = require('../../routes/hr/staffprofile');
  const handle = router.stack.find(l => l.route?.path === '/api/admin/hr/staff-messages/inbox' && l.route.methods.get).route.stack.at(-1).handle;
  const call = async query => { const res = { body: null, json(b) { this.body = b; return this; }, status() { return this; } }; await handle({ tenantId: T, query }, res); return res.body; };
  assert.deepEqual(await call({ countOnly: '1' }), { unread: 2 });
  const box = await call({});
  assert.equal(box.unread, 2);
  assert.equal(box.messages.length, 2);
});
