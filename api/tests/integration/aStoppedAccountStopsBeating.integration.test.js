'use strict';
/**
 * 1 Dec 2026: POST /api/staff/presence answered 403 sixty-two times and 401 twenty-eight. What gives which, said in a word the panel can act on — and a database that did
 * not answer for a moment is never taken for a stopped account or a dead session. Real app and MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');
const T = 'tenant-stopped-beat-it';
let pool; let app; let sales; let admin;
const beat = (session, headers = {}) => app.call('POST', '/api/staff/presence', { session, headers, body: { screen: 'overview' } });

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  sales = await signInStaff(pool, app, { tenantId: T, id: 'st-beat', role: 'SALES' });
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-beat-admin', role: 'ADMIN' });
});
after(async () => { if (!ENABLED) return; if (app) await app.close(); await pool.end().catch(() => {}); });

async function failing(pattern, work) {
  const real = pool.query;
  pool.query = function query(sql, ...rest) { return pattern.test(String(sql)) ? Promise.reject(Object.assign(new Error('Too many connections'), { code: 'ER_CON_COUNT_ERROR' })) : real.call(this, sql, ...rest); };
  try { return await work(); } finally { pool.query = real; }
}

test('a preview\'s beat is refused as a write, which is what the panel no longer sends', { skip }, async () => {
  const answer = await beat(admin, { 'X-Preview-Staff': 'st-beat' });
  assert.deepEqual([answer.status, answer.body.code], [403, 'PREVIEW_READ_ONLY']);
});

test('a moment without the database is 503 whichever lookup it hit, and the next beat goes through', { skip }, async () => {
  const staff = await failing(/FROM staff\b/, () => beat(sales));
  assert.deepEqual([staff.status, staff.body.code], [503, 'STAFF_LOOKUP_FAILED']);
  const session = await failing(/FROM users\b/, () => beat(sales));
  assert.deepEqual([session.status, session.body.code], [503, 'AUTH_UNAVAILABLE']);
  assert.equal((await beat(sales)).status, 200);
});

test('a stopped employee whose session is alive is told so in a code; a dead login stays 401', { skip }, async () => {
  await pool.query("UPDATE staff SET is_active=0 WHERE id='st-beat'");
  const stopped = await beat(sales);
  assert.deepEqual([stopped.status, stopped.body.code], [403, 'STAFF_REQUIRED']);
  await pool.query("UPDATE users SET is_active=0 WHERE id='u-st-beat'");
  const dead = await beat(sales);
  assert.deepEqual([dead.status, dead.body.code], [401, 'ACCOUNT_UNAVAILABLE']);
  assert.equal((await app.call('POST', '/api/staff/presence', { headers: { Authorization: 'Bearer nonsense' }, body: {} })).status, 401);
});
