'use strict';
/** Review of 15 Nov 2026, finding 6: bulk-stub wrote zero-amount payments as «pending»; no queue lists them and none can be confirmed, so they waited for ever. They are written closed. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');
const T = 'tenant-stub-it';
let pool; let app; let admin;
before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('co-stub', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 100)", [T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at) VALUES ('sub-stub', ?, 'عميلة', '01088800001', 'stub@example.test', 'DAQQI', 'branch-daqqi', 1, UTC_TIMESTAMP())", [T]);
  await pool.query("INSERT INTO enrollments (id, tenant_id, subscriber_id, course_id, status, branch_id, enrolled_at) VALUES (UUID(), ?, 'sub-stub', 'co-stub', 'active', 'branch-daqqi', NOW())", [T]);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-stub-admin', role: 'ADMIN', name: 'المدير' });
});
after(async () => { if (!ENABLED) return; if (app) await app.close(); await pool.end().catch(() => {}); });
test('a reconciliation stub is not left pending', { skip }, async () => {
  const done = await app.call('POST', '/api/admin/payments/bulk-stub', { session: admin, body: { dryRun: false } });
  assert.equal(done.status, 200, done.text);
  const [rows] = await pool.query("SELECT status FROM payments WHERE tenant_id=? AND source='reconciliation_stub'", [T]);
  assert.equal(rows.length, 1);
  assert.notEqual(rows[0].status, 'pending');
});
