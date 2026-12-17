'use strict';
/**
 * 5 Dec 2026, the owner: «يتسجل اي حركه بتحصل علي العميل في سجل النشاط وتتسجل في حساب العميل ولو عميل الدقي يتسجل انه أتسكن في روند». A seat, a move between rounds, a
 * removal, a contact and an edit of the client are lines in the client's history (activity_logs under the client) with who did it; a refused request writes nothing.
 * Real MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-client-acts-it';
let pool; let app; let admin;
const lines = async () => (await pool.query("SELECT action, label, actor, actor_name FROM activity_logs WHERE tenant_id=? AND entity='subscriber' AND entity_id='sub-ca-1' ORDER BY at, label", [T]))[0];
const settle = () => new Promise(resolve => setTimeout(resolve, 400));

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('co-ca', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 1000)", [T]);
  for (const [id, code] of [['rd-ca-1', '7101'], ['rd-ca-2', '7102']]) {
    await pool.query("INSERT INTO daqqi_rounds (id, tenant_id, code, course_id, instructor_name, reception_name, day_of_week, start_date, time_slot, status, branch) VALUES (?, ?, ?, 'co-ca', '', '', 'السبت', '2026-10-10', 'EVENING', 'ACTIVE', 'DAQQI')", [id, T, code]);
  }
  await pool.query("INSERT INTO subscribers (id, tenant_id, client_code, name, phone, branch, branch_id, is_active) VALUES ('sub-ca-1', ?, 'CA1', 'منى علي', '01066677001', 'DAQQI', 'branch-daqqi', 1)", [T]);
  await pool.query("INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, amount_egp, currency, payment_type, payment_method, status, date, branch) VALUES ('p-ca-1', ?, 'sub-ca-1', 'co-ca', 500, 500, 'EGP', 'COURSE', 'كاش', 'paid', NOW(), 'DAQQI')", [T]);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-ca-admin', role: 'ADMIN', name: 'مديرة' });
});
after(async () => { if (!ENABLED) return; await app?.close(); await pool.end().catch(() => {}); });

test('seated, moved and taken off a round: each is a line with the rounds\' numbers and who did it', { skip }, async () => {
  assert.equal((await app.call('POST', '/api/admin/daqqi-rounds/rd-ca-1/attendees', { session: admin, body: { subscriberId: 'sub-ca-1' } })).status, 200);
  assert.equal((await app.call('POST', '/api/admin/daqqi-rounds/transfer-attendee', { session: admin, body: { subscriberId: 'sub-ca-1', fromRoundId: 'rd-ca-1', toRoundId: 'rd-ca-2' } })).status, 200);
  assert.equal((await app.call('DELETE', '/api/admin/daqqi-rounds/rd-ca-2/attendees/sub-ca-1', { session: admin })).status, 200);
  await settle();
  // The line keeps the account and the staff record's name (lib/activityIdentity.js, 17 Dec 2026).
  const got = (await lines()).map(row => [row.action, row.label, row.actor, row.actor_name]);
  // One second can hold all three: compared as a set.
  assert.deepEqual(got.map(row => row[0]).sort(), ['dokki_moved', 'dokki_seated', 'dokki_unseated']);
  assert.deepEqual(got.map(row => row[1]).sort(), ['اتسكّن في روند 7101', 'اتنقل من روند 7101 لروند 7102', 'اتشال من روند 7102'].sort());
  assert.ok(got.every(row => row[2] === 'st-ca-admin@example.test' && row[3] && !row[3].includes('@')), JSON.stringify(got));
});

test('a contact and an edit are lines; a refused request writes nothing', { skip }, async () => {
  await pool.query("DELETE FROM activity_logs WHERE tenant_id=?", [T]);
  assert.equal((await app.call('POST', '/api/staff/subscribers/sub-ca-1/communications', { session: admin, body: { type: 'call', notes: 'اتفقنا على الموعد', outcome: 'answered' } })).status, 200);
  const saved = await app.call('POST', '/api/admin/subscribers', { session: admin, body: { id: 'sub-ca-1', name: 'منى علي حسن', branch: 'DAQQI', changedFields: ['name'] } });
  assert.equal(saved.status, 200, saved.text);
  assert.equal((await app.call('POST', '/api/admin/daqqi-rounds/no-such-round/attendees', { session: admin, body: { subscriberId: 'sub-ca-1' } })).status >= 400, true);
  await settle();
  assert.deepEqual((await lines()).map(row => row.label).sort(), ['تواصل (مكالمة): اتفقنا على الموعد', 'حفظ بيانات العميل: الاسم'].sort());
});
