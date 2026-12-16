'use strict';
/**
 * QA 56, the small public gaps: a draft course's lectures and chapters were listed by /api/lectures and /api/chapters, and the link a
 * visitor gets for an enquiry worked for ever. Now only a course the site shows lists its lectures, and the link stops working 30 days
 * after the enquiry is closed (while it is open it always works). Over HTTP on a real MariaDB.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-public-gaps-it';
let pool; let app; let support;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  support = require('./support/http');
  await support.ensureTenant(pool, T);
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp, is_published)
     VALUES ('pg-live', ?, 'منشور', '', '', '', '', 'GENERAL', 'RECORDED', 1000, 1), ('pg-draft', ?, 'مسودة', '', '', '', '', 'GENERAL', 'RECORDED', 1000, 0)`, [T, T]);
  await pool.query(
    `INSERT INTO course_lectures (id, course_id, title, lecture_type, video_url, sort_order, is_published)
     VALUES ('pg-l1', 'pg-live', 'محاضرة منشورة', 'RECORDED', 'https://youtu.be/abcdefghijk', 1, 1),
            ('pg-l2', 'pg-draft', 'محاضرة مسودة', 'RECORDED', 'https://youtu.be/abcdefghijl', 1, 1)`);
  app = await support.startApp(pool);
});
after(async () => { if (ENABLED) { await app.close(); await pool.end(); } });

test('/api/lectures lists only the lectures of a course the site shows', { skip }, async () => {
  const res = await app.call('GET', '/api/lectures', { tenantId: T });
  assert.equal(res.status, 200, res.text);
  const courses = new Set((res.body || []).map(lecture => lecture.courseId || lecture.course_id));
  assert.ok(courses.has('pg-live'), res.text);
  assert.equal(courses.has('pg-draft'), false, 'a draft course\'s lectures are not public');
});

test('an enquiry link works while the enquiry is open and ends 30 days after it is closed', { skip }, async () => {
  const sent = await app.call('POST', '/api/public/enquiry', {
    tenantId: T, headers: { 'x-forwarded-for': '203.0.113.91' },
    body: { name: 'زائر', phone: '01099990000', email: '', message: 'سؤال', department: 'support' },
  });
  assert.equal(sent.status, 200, sent.text);
  const path = `/api/public/enquiry/${encodeURIComponent(sent.body.token)}`;
  assert.equal((await app.call('GET', path, { tenantId: T })).status, 200);

  await pool.query("UPDATE support_tickets SET status='closed', resolved_at=NOW() - INTERVAL 5 DAY WHERE id=? AND tenant_id=?", [sent.body.ticketId, T]);
  assert.equal((await app.call('GET', path, { tenantId: T })).status, 200, 'a few days after closing it still opens');

  await pool.query("UPDATE support_tickets SET resolved_at=NOW() - INTERVAL 31 DAY WHERE id=? AND tenant_id=?", [sent.body.ticketId, T]);
  assert.equal((await app.call('GET', path, { tenantId: T })).status, 404, 'a month after closing the link has ended');
  const reply = await app.call('POST', `${path}/reply`, { tenantId: T, headers: { 'x-forwarded-for': '203.0.113.92' }, body: { body: 'أهلا' } });
  assert.equal(reply.status, 404, 'and cannot add to the conversation');
});
