'use strict';
/**
 * The owner, 13 Dec 2026: «مينفعش يفتح كورسات بدون دفع دا كان زمان متاح عشان كنا بننقل العملاء من السيستم القديم الي الجديد - اقفله علي كل الناس الا الادمن».
 * «إنشاء حساب» with courses and no first payment opened those courses for free. Now only the owner or an administrator may; an online manager is told to
 * record the first payment with the course, and nothing is created. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-free-course-it';
let pool; let app; let admin; let onlineManager;
const one = async (sql, params) => (await pool.query(sql, params))[0][0];
const make = (session, email, phone) => app.call('POST', '/api/admin/create-account', {
  session, body: { email, name: 'عميلة', phone, password: 'Lab-Only-Pass-9!', courses: [{ courseId: 'co-free-1' }] },
});

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp)
     VALUES ('co-free-1', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 1000)`, [T]);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-free-admin', role: 'ADMIN', name: 'الإدارة' });
  onlineManager = await signInStaff(pool, app, { tenantId: T, id: 'st-free-online', role: 'ONLINE_MANAGER', name: 'أونلاين' });
});

after(async () => {
  if (!ENABLED) return;
  await app.close();
  await pool.end();
});

test('an online manager cannot open a course with no payment, and nothing is created', { skip }, async () => {
  const res = await make(onlineManager, 'free-om@example.test', '01055500101');
  assert.equal(res.status, 403, res.text);
  assert.equal(res.body.code, 'COURSES_NEED_PAYMENT');
  assert.equal(await one('SELECT id FROM users WHERE tenant_id=? AND email=?', [T, 'free-om@example.test']), undefined);
});

test('an administrator still can', { skip }, async () => {
  const res = await make(admin, 'free-admin@example.test', '01055500102');
  assert.equal(res.status, 200, res.text);
  const row = await one(
    `SELECT e.id FROM enrollments e JOIN subscribers s ON s.id = e.subscriber_id
      WHERE s.tenant_id=? AND s.email=? AND e.course_id='co-free-1'`, [T, 'free-admin@example.test']);
  assert.ok(row, 'the course is open');
});
