'use strict';
/**
 * 6 Dec 2026 review (L10): «أعلى الكورسات دخلاً» on the management page summed 28,000 of the period's 137,000 — a track's (diploma's) payment carries its bundle, not
 * a course, and was left out. Real MariaDB: a track paid more than a course is first on the list, under its own name. Runs only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-top-tracks-it';
let pool;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type) VALUES ('tt-c', ?, 'كورس قصير', '', '', '', '', 'GENERAL', 'RECORDED')", [T]);
  await pool.query("INSERT INTO bundles (id, tenant_id, title, description, price_egp) VALUES ('tt-b', ?, 'دبلومة الإرشاد', '', 9000)", [T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, is_active, created_at) VALUES ('tt-s', ?, 'عميل', '01066660001', 'ONLINE_EGYPT', 1, NOW())", [T]);
  await pool.query(`INSERT INTO payments (id, tenant_id, subscriber_id, amount, currency, amount_egp, payment_type, payment_method, status, date, course_id, bundle_id, branch) VALUES
    ('tt-p1', ?, 'tt-s', 1000, 'EGP', 1000, 'COURSE', 'cash', 'paid', NOW(), 'tt-c', NULL, 'ONLINE_EGYPT'),
    ('tt-p2', ?, 'tt-s', 3000, 'EGP', 3000, 'BUNDLE', 'cash', 'paid', NOW(), NULL, 'tt-b', 'ONLINE_EGYPT'),
    ('tt-p3', ?, 'tt-s', 2000, 'EGP', 2000, 'BUNDLE', 'cash', 'paid', NOW(), NULL, 'tt-b', 'ONLINE_EGYPT')`, [T, T, T]);
});
after(async () => {
  if (!ENABLED) return;
  for (const table of ['payments', 'subscribers', 'bundles', 'courses']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  await pool.end().catch(() => {});
});

test('the management page\'s best courses carry the tracks, each under its name', { skip }, async () => {
  const section = await require('../../lib/managementHub').buildSection('money', { tenantId: T, query: { range: 'month' } });
  assert.deepEqual(section.topCourses.map(row => [row.title, row.egp, row.bookings]), [['دبلومة الإرشاد', 5000, 2], ['كورس قصير', 1000, 1]]);
});
