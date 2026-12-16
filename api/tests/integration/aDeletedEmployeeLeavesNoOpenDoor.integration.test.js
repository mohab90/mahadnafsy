'use strict';
/**
 * Deleting an employee closes what offboarding closes (journeys review, 13 Dec 2026, E3).
 *
 * The delete route only marked the staff row. A therapist deleted that way stayed on the site and open for
 * consultations, and the sign-in kept its sessions and stayed able to sign in. Now the sign-in is closed and its
 * sessions end (unless the same person is a client with a course of their own), and the therapist page is hidden.
 * Restoring the employee opens the sign-in again. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-staff-gone-it';
let pool; let app; let admin; let leaver;
const one = async (sql, params) => (await pool.query(sql, params))[0][0];

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-gone-admin', role: 'ADMIN', name: 'المديرة' });
  leaver = await signInStaff(pool, app, { tenantId: T, id: 'st-gone-doc', role: 'SUPPORT', name: 'د. سارة' });
  await pool.query(
    `INSERT INTO therapists (id, tenant_id, staff_id, name, specialty, image, is_active, is_consultation_enabled, price_egp)
     VALUES ('th-gone-doc', ?, 'st-gone-doc', 'د. سارة', 'نفسي', '', 1, 1, 400)`, [T]);
});

after(async () => {
  if (!ENABLED) return;
  await app.close();
  await pool.end();
});

test('a deleted employee cannot sign in, their sessions end, and their therapist page is hidden', { skip }, async () => {
  const before = await one('SELECT is_active, session_version FROM users WHERE id=?', ['u-st-gone-doc']);
  assert.equal(Number(before.is_active), 1);
  const removed = await app.call('DELETE', '/api/admin/staff/st-gone-doc', { session: admin });
  assert.equal(removed.status, 200, removed.text);

  const login = await one('SELECT is_active, session_version FROM users WHERE id=?', ['u-st-gone-doc']);
  assert.equal(Number(login.is_active), 0, 'the sign-in is closed');
  assert.ok(Number(login.session_version) > Number(before.session_version), 'open sessions end');
  const still = await app.call('GET', '/api/auth/me', { session: leaver });
  assert.equal(still.status, 401, still.text);

  const page = await one('SELECT is_active, is_consultation_enabled FROM therapists WHERE id=?', ['th-gone-doc']);
  assert.equal(Number(page.is_active), 0, 'the therapist page is off the site');
  assert.equal(Number(page.is_consultation_enabled), 0, 'no consultation can be booked with them');
});

test('restoring the employee opens the sign-in again', { skip }, async () => {
  const restored = await app.call('PUT', '/api/admin/staff/st-gone-doc/restore', { session: admin });
  assert.equal(restored.status, 200, restored.text);
  const login = await one('SELECT is_active FROM users WHERE id=?', ['u-st-gone-doc']);
  assert.equal(Number(login.is_active), 1);
});
