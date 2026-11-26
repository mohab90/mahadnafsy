'use strict';
/**
 * 25 Nov 2026, the owner chose review before publish for the AI autopilot (F6): a course's SEO text and a quiz wait as drafts; an admin edits, approves or rejects
 * them; approving applies them once and only to what is still empty. Real app and MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-default'; // the AI routes are the default institute's (middleware/legacyTenantContainment.js)
let pool; let app; let admin;
const one = async (sql, params) => (await pool.query(sql, params))[0][0];
const draft = (id, kind, payload) => pool.query(
  "INSERT INTO ai_content_drafts (id, tenant_id, kind, course_id, payload_json, status) VALUES (?,?,?, 'c-ai-1', ?, 'pending')", [id, T, kind, JSON.stringify(payload)]);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, is_published) VALUES ('c-ai-1', ?, 'كورس', 'وصف', 'وصف', 'م', '', 'GENERAL', 'RECORDED', 1)", [T]);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-aid-admin', role: 'ADMIN', name: 'المدير' });
});
after(async () => {
  if (!ENABLED) return;
  for (const table of ['ai_content_drafts', 'course_quizzes', 'courses']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  await app?.close?.(); await pool.end();
});
const call = (method, path, body) => app.call(method, `/api/admin/ai/autopilot${path}`, { session: admin, body });

test('a waiting SEO draft changes nothing until approved; the admin\'s edit is what is applied, once', { skip }, async () => {
  await draft('d-seo', 'seo', { title: 'عنوان مولد', description: 'وصف مولد', keywords: 'أ' });
  const listed = await call('GET', ''); assert.equal(listed.status, 200, listed.text); assert.equal(listed.body.drafts.length, 1);
  assert.ok(!(await one('SELECT seo_title FROM courses WHERE id=?', ['c-ai-1'])).seo_title, 'not on the course yet');
  assert.equal((await call('POST', '/drafts/d-seo/edit', { title: 'عنوان معدّل' })).status, 200);
  assert.equal((await call('POST', '/drafts/d-seo/approve', {})).status, 200);
  assert.equal((await one('SELECT seo_title, seo_description FROM courses WHERE id=?', ['c-ai-1'])).seo_title, 'عنوان معدّل');
  assert.equal((await call('POST', '/drafts/d-seo/approve', {})).status, 404, 'a second approval finds nothing waiting');
  assert.equal((await call('GET', '')).body.drafts.length, 0);
});

test('a quiz draft reaches the students only when approved; a rejected one never does', { skip }, async () => {
  const questions = [{ id: 'q1', question: 'س1', options: ['أ', 'ب', 'ج', 'د'], correctIndex: 1, explanation: 'ه' }];
  await draft('d-quiz', 'quiz', { title: 'اختبر نفسك', questions, source: 'م' });
  assert.equal((await one('SELECT COUNT(*) AS n FROM course_quizzes WHERE tenant_id=?', [T])).n, 0);
  assert.equal((await call('POST', '/drafts/d-quiz/reject', {})).status, 200);
  assert.equal((await one('SELECT COUNT(*) AS n FROM course_quizzes WHERE tenant_id=?', [T])).n, 0, 'rejected: nothing published');
  await draft('d-quiz2', 'quiz', { title: 'اختبر نفسك', questions, source: 'م' });
  assert.equal((await call('POST', '/drafts/d-quiz2/approve', {})).status, 200);
  assert.equal((await one('SELECT COUNT(*) AS n FROM course_quizzes WHERE tenant_id=? AND generated_by_ai=1', [T])).n, 1);
});

test('only an admin reviews', { skip }, async () => {
  const sales = await signInStaff(pool, app, { tenantId: T, id: 'st-aid-sales', role: 'SALES', name: 'مبيعات' });
  await draft('d-x', 'seo', { title: 'ت' });
  const refusal = await app.call('POST', '/api/admin/ai/autopilot/drafts/d-x/approve', { session: sales, body: {} });
  assert.ok([401, 403].includes(refusal.status));
});
