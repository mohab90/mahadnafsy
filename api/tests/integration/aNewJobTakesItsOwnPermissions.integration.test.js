'use strict';
/**
 * A staff member moved to another job with no permissions chosen for it takes the new job's own permissions. The old job's saved list stayed on the
 * account, so a sales rep moved to reception still recorded and approved payments. A grid sent with the change is kept as sent.
 * Real MariaDB, the real app, over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-default';
let pool; let app; let admin;
const stored = async id => (await pool.query('SELECT role, permissions_json FROM staff WHERE tenant_id=? AND id=?', [T, id]))[0][0];

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-nj-admin', role: 'ADMIN', name: 'المدير' });
  await signInStaff(pool, app, { tenantId: T, id: 'st-nj-rep', role: 'SALES', name: 'مندوب', permissions: ['manage_payments', 'approve_payments', 'view_financial'] });
  await signInStaff(pool, app, { tenantId: T, id: 'st-nj-two', role: 'SALES', name: 'مندوب تاني', permissions: ['manage_payments'] });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('a rep moved to reception with no grid takes reception\'s own permissions, not the rep\'s saved list', { skip }, async () => {
  const moved = await app.call('PUT', '/api/admin/hr/employees/st-nj-rep', { session: admin, body: { role: 'reception_daqqi' } });
  assert.equal(moved.status, 200, moved.text);
  const row = await stored('st-nj-rep');
  assert.equal(String(row.role).toLowerCase(), 'reception_daqqi');
  assert.equal(row.permissions_json, null, 'the saved list of the old job is gone');
});

test('a grid sent with the move is kept as sent', { skip }, async () => {
  const moved = await app.call('PUT', '/api/admin/hr/employees/st-nj-two', { session: admin, body: { role: 'reception_daqqi', permissions: ['view_courses'] } });
  assert.equal(moved.status, 200, moved.text);
  assert.deepEqual(JSON.parse((await stored('st-nj-two')).permissions_json), ['view_courses']);
});
