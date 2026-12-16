'use strict';
/**
 * QA 19: a sign-in refreshed every day still ends SESSION_MAX_DAYS (30) after it was made;
 * moving one course of a client to another branch asks the permission that changes a client's
 * file (manage_subscribers), not the one that only reads it. Over HTTP on a real MariaDB.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-session-age-it';
let pool; let app; let support;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  support = require('./support/http');
  await support.ensureTenant(pool, T);
  app = await support.startApp(pool);
});
after(async () => { if (ENABLED) { await app.close(); await pool.end(); } });

test('refresh works on a fresh sign-in and is refused once the sign-in is older than the cap', { skip }, async () => {
  const fresh = await support.signInStaff(pool, app, { tenantId: T, id: 'st-age-0', role: 'ADMIN' });
  const ok = await app.call('POST', '/api/auth/refresh', { session: fresh });
  assert.equal(ok.status, 200, ok.text);
  const session = await support.signInStaff(pool, app, { tenantId: T, id: 'st-age-1', role: 'ADMIN' });
  const [aged] = await pool.query("UPDATE user_sessions SET created_at = NOW() - INTERVAL 31 DAY WHERE tenant_id=? AND user_id='u-st-age-1'", [T]);
  assert.ok(aged.affectedRows >= 1, 'a staff sign-in has its session row');
  const old = await app.call('POST', '/api/auth/refresh', { session });
  assert.equal(old.status, 401, old.text);
  assert.equal(old.body?.code, 'SESSION_EXPIRED', old.text);
});

test('a read-only employee cannot move a client\'s course to another branch', { skip }, async () => {
  const reader = await support.signInStaff(pool, app, { tenantId: T, id: 'st-read-1', role: 'SALES', permissions: ['view_subscribers'] });
  const res = await app.call('PUT', '/api/admin/subscribers/sub-none/course-branch', { session: reader, body: { item: 'co-1', branch: 'DOKKI' } });
  assert.equal(res.status, 403, res.text);
});
