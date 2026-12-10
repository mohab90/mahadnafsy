'use strict';
/**
 * 10 Dec 2026, the owner: «الكورسات الغير معروضه علي الموقع لازم تظهر في قايمه الكورسات لفريق العمل زي الاداره» — an employee without the courses screen
 * lists every course (GET /api/staff/courses), the ones not shown on the site too; the site's list (/api/courses) still shows only the published.
 * Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-default';
let pool; let app; let sales;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  const { startApp, signInStaff, ensureTenant } = require('./support/http');
  if (ensureTenant) await ensureTenant(pool, T);
  app = await startApp(pool);
  sales = await signInStaff(pool, app, { tenantId: T, id: 'st-hc-sales', role: 'SALES', name: 'سيلز' });
  for (const [id, published] of [['co-hc-shown', 1], ['co-hc-hidden', 0]]) {
    await pool.query(
      `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp, is_published)
       VALUES (?, ?, ?, '', '', '', '', 'GENERAL', 'RECORDED', 3000, ?)`, [id, T, id, published]);
  }
});
after(async () => {
  if (!ENABLED) return;
  await pool.query("DELETE FROM courses WHERE id IN ('co-hc-shown', 'co-hc-hidden')").catch(() => {});
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('a sales employee lists the course hidden from the site beside the shown one; the site lists the shown one only', { skip }, async () => {
  const staffList = await app.call('GET', '/api/staff/courses', { session: sales });
  assert.equal(staffList.status, 200, staffList.text);
  const ids = staffList.body.map(course => course.id);
  assert.ok(ids.includes('co-hc-hidden'), 'the hidden course is on the staff list');
  assert.ok(ids.includes('co-hc-shown'));
  const site = await app.call('GET', '/api/courses?limit=500');
  assert.ok(!(site.body || []).some(course => course.id === 'co-hc-hidden'), 'the site still hides it');
});

test('no session, no list', { skip }, async () => {
  assert.equal((await app.call('GET', '/api/staff/courses')).status, 401);
});
