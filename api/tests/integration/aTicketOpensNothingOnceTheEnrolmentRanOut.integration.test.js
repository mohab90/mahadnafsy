'use strict';
/**
 * 25 Nov 2026 (comparison report, F12): a lecture's media ticket lasts up to four hours, and redeeming it (GET /api/media/lectures/:id) asked only whether the
 * enrolment was active — not whether its expiry had passed or it was activated. Against a real MariaDB over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const { startApp, ensureTenant } = require('./support/http');

const T = 'tenant-ticket-expiry-it';
let pool; let app; let createMediaTicket;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  ({ createMediaTicket } = require('../../lib/mediaAccess'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp, is_published)
     VALUES ('tk-c1', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 1000, 1)`, [T]);
  await pool.query(
    `INSERT INTO course_lectures (id, course_id, title, lecture_type, video_url, sort_order, is_published, duration_seconds)
     VALUES ('tk-l1', 'tk-c1', 'محاضرة', 'RECORDED', 'https://youtu.be/abcdefghijk', 1, 1, 600)`);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, firebase_uid) VALUES ('tk-s1', ?, 'منى', '1019000001', 'uid-tk-s1'), ('tk-s2', ?, 'سارة', '1019000002', 'uid-tk-s2'), ('tk-s3', ?, 'هدى', '1019000003', 'uid-tk-s3')`, [T, T, T]);
  await pool.query(
    `INSERT INTO enrollments (id, tenant_id, subscriber_id, course_id, status, access_type, enrolled_at, expiry_date) VALUES
       ('tk-e1', ?, 'tk-s1', 'tk-c1', 'active', 'full', NOW(), DATE_ADD(UTC_TIMESTAMP(), INTERVAL 30 DAY)),
       ('tk-e2', ?, 'tk-s2', 'tk-c1', 'active', 'full', NOW(), DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 HOUR)),
       ('tk-e3', ?, 'tk-s3', 'tk-c1', 'active', 'preview', NOW(), NULL)`, [T, T, T]);
});
after(async () => {
  if (!ENABLED) return;
  await pool.query("DELETE FROM course_lectures WHERE id='tk-l1'").catch(() => {});
  for (const table of ['enrollments', 'subscribers', 'courses']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  await app?.close?.(); await pool.end();
});

const open = subscriberId => {
  const ticket = createMediaTicket({ tenantId: T, subscriberId, lectureId: 'tk-l1', ttlSeconds: 1800, kind: 'embed' });
  return fetch(`${app.base}/api/media/lectures/tk-l1?ticket=${encodeURIComponent(ticket)}`, { redirect: 'manual', headers: { 'X-Tenant-Id': T } });
};

test('a live enrolment opens the lecture', { skip }, async () => assert.equal((await open('tk-s1')).status, 302));
test('an enrolment whose expiry has passed opens nothing, ticket or not', { skip }, async () => assert.equal((await open('tk-s2')).status, 404));
test('an enrolment that is not activated opens nothing', { skip }, async () => assert.equal((await open('tk-s3')).status, 404));
