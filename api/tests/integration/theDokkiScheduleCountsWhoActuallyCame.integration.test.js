'use strict';
// Seed rows stand for data already in the database: they go in as they are, with the table links unchecked (migration 492 keys new writes only).
/**
 * 14 Nov 2026, «عاوزين نخلي في عمود المسجلين على الدبلومة غير الحضور الفعلي … عداد لكل روند عدد الحضور الفعلي ودا بيتغير كل محاضرة»: the Dokki schedule shows how many are registered on a round;
 * next to it it must show how many actually came to each lecture. presentBySession answers that for a list of rounds in one query: per round, per lecture number, the clients marked present —
 * an absent or excused mark is not an attendance, and a round with no mark has no entry. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { ensureTenant } = require('./support/http');

const T = 'tenant-dokki-actual-it';
let pool; let presentBySession;

const mark = (round, subscriber, session, status = 'PRESENT') => pool.query(
  `SET STATEMENT foreign_key_checks=0 FOR INSERT INTO daqqi_attendance_events (id, tenant_id, round_id, subscriber_id, session_number, status) VALUES (UUID(), ?, ?, ?, ?, ?)`,
  [T, round, subscriber, session, status]);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  ({ presentBySession } = require('../../lib/daqqiAttendees'));
  await ensureTenant(pool, T);
  await pool.query('DELETE FROM daqqi_attendance_events WHERE tenant_id=?', [T]);
  for (const sub of ['s1', 's2', 's3', 's4']) await mark('rd-1', sub, 1);
  for (const sub of ['s1', 's2']) await mark('rd-1', sub, 2);
  await mark('rd-1', 's3', 2, 'ABSENT');
  await mark('rd-1', 's4', 2, 'EXCUSED');
  await mark('rd-2', 's1', 1);
});
after(async () => {
  if (!ENABLED) return;
  await pool.query('DELETE FROM daqqi_attendance_events WHERE tenant_id=?', [T]).catch(() => {});
  await pool.end().catch(() => {});
});

test('each round has its count for every lecture, only those marked present are counted, and a round nobody was marked on has nothing', { skip }, async () => {
  const map = await presentBySession(pool, T, ['rd-1', 'rd-2', 'rd-none']);
  assert.deepEqual(map['rd-1'], { 1: 4, 2: 2 }, 'lecture 1: four came; lecture 2: two came, one absent and one excused do not count');
  assert.deepEqual(map['rd-2'], { 1: 1 });
  assert.equal(map['rd-none'], undefined);
});

test('no round asked for, nothing asked of the database; another tenant sees none of it', { skip }, async () => {
  assert.deepEqual(await presentBySession(pool, T, []), {});
  assert.deepEqual(await presentBySession(pool, 'tenant-someone-else', ['rd-1']), {});
});
