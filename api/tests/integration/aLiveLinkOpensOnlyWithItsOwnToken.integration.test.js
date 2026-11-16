'use strict';
/**
 * Code-quality report 17 Nov 2026 (liveStreams.js): GET /api/live/:id/join sent anyone holding a live's id to its stream link, the token only decided whether attendance was counted.
 * The link in the WhatsApp message carries the client's own token (s, t); without a valid one nothing is opened. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, ensureTenant } = require('./support/http');

const T = 'tenant-live-it';
let pool; let app; let live;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  live = require('../../lib/liveStreams');
  await ensureTenant(pool, T);
  await pool.query(`INSERT INTO subscribers (id, tenant_id, name, phone, email, is_active, created_at) VALUES ('sub-live-1', ?, 'عميل اللايف', '01066600001', 'live1@example.test', 1, UTC_TIMESTAMP())`, [T]);
  await pool.query(`INSERT INTO live_streams (id, title, instructor_name, stream_url, scheduled_at, tenant_id) VALUES ('live-it-1', 'لايف', 'محاضر', 'https://meet.example.test/room', UTC_TIMESTAMP(), ?)`, [T]);
  app = await startApp(pool);
});
after(async () => {
  if (!ENABLED) return;
  for (const table of ['live_stream_attendance', 'live_streams', 'subscribers']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  if (app) await app.close();
  await pool.end().catch(() => {});
});

const open = path => fetch(`${app.base}${path}`, { redirect: 'manual' });

test('the id alone opens nothing; the client\'s own link opens the stream and counts them in', { skip }, async () => {
  const bare = await open('/api/live/live-it-1/join');
  assert.notEqual(bare.status, 302, 'the id alone must not redirect to the stream');
  const forged = await open('/api/live/live-it-1/join?s=sub-live-1&t=wrong');
  assert.notEqual(forged.status, 302);
  const [none] = await pool.query('SELECT 1 FROM live_stream_attendance WHERE tenant_id=? AND stream_id=?', [T, 'live-it-1']);
  assert.equal(none.length, 0);

  const good = await open(`/api/live/live-it-1/join?s=sub-live-1&t=${live.joinToken('live-it-1', 'sub-live-1')}`);
  assert.equal(good.status, 302);
  assert.equal(good.headers.get('location'), 'https://meet.example.test/room');
  const [counted] = await pool.query('SELECT 1 FROM live_stream_attendance WHERE tenant_id=? AND stream_id=?', [T, 'live-it-1']);
  assert.equal(counted.length, 1);
});
