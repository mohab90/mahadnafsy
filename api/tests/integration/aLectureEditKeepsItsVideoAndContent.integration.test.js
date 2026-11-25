'use strict';
/**
 * 24 Nov 2026, «بفتح تعديل أي محاضرة المحتوى والفيديوهات فاضية»: the lecture editor read the public
 * /api/lectures, which blanks the video of every lecture past the free preview and leaves drafts out,
 * and its save wrote the empty video, an empty description, zero drip days and no preview back.
 * Now the editor reads /api/admin/lectures (every video, drafts too), and a save keeps what it did
 * not send. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-lecture-edit-it';
let pool; let lmsAdmin;

async function call(router, method, path, { params = {}, body = {}, query = {} } = {}) {
  const layer = router.stack.find(item => item.route?.path === path && item.route.methods[method]);
  assert.ok(layer, `${method} ${path}`);
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; }, set() { return this; } };
  const req = { params, body, query, headers: {}, tenantId: T, user: { uid: 'u', email: 'owner@example.test' }, staffRecord: null, isSuperAdmin: true, ip: '127.0.0.1', get: () => undefined };
  for (const handle of layer.route.stack.map(entry => entry.handle).filter(fn => !['requireAuth', 'requireAdminOrStaff', 'requireAdmin'].includes(fn.name))) {
    let advanced = false;
    await handle(req, res, () => { advanced = true; });
    if (!advanced) break;
  }
  return res;
}

async function clean() {
  await pool.query("DELETE FROM course_lectures WHERE course_id='le-c1'").catch(() => {});
  await pool.query('DELETE FROM courses WHERE tenant_id=?', [T]).catch(() => {});
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  lmsAdmin = require('../../routes/lms-admin');
  await clean();
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp, is_published)
     VALUES ('le-c1', ?, 'دبلومة', '', '', '', '', 'GENERAL', 'RECORDED', 1000, 1)`, [T]);
  await pool.query(
    `INSERT INTO course_lectures (id, course_id, title, lecture_type, video_url, sort_order, is_published, is_preview, description, drip_unlock_days, thumbnail)
     VALUES ('le-1', 'le-c1', 'الأولى', 'RECORDED', 'enc:QUJD', 1, 1, 0, '', 0, NULL),
            ('le-2', 'le-c1', 'التانية', 'RECORDED', 'enc:REVGRw==', 2, 1, 1, 'شرح المحاضرة التانية', 7, 'https://x.test/t.png'),
            ('le-3', 'le-c1', 'مسودة', 'RECORDED', '', 3, 0, 0, '', 0, NULL)`);
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('the editor list carries every video and the drafts, with the content', { skip }, async () => {
  const res = await call(lmsAdmin, 'get', '/api/admin/lectures', { query: { limit: '50' } });
  assert.equal(res.statusCode, 200);
  const byId = Object.fromEntries(res.body.map(row => [row.id, row]));
  assert.deepEqual(Object.keys(byId).sort(), ['le-1', 'le-2', 'le-3']);
  assert.equal(byId['le-2'].videoUrl, 'enc:REVGRw==');
  assert.equal(byId['le-2'].description, 'شرح المحاضرة التانية');
  assert.equal(byId['le-2'].lectureType, 'recorded', 'the form\'s select reads lower case');
  assert.equal(byId['le-2'].thumbnail, 'https://x.test/t.png');
  assert.equal(byId['le-3'].isPublished, false);
});

test('a save of the form as the panel sends it keeps the video, content, preview and drip days', { skip }, async () => {
  // What LecturesPanel sends, with the video blank as the old public-fed form had it.
  const res = await call(lmsAdmin, 'post', '/api/admin/lectures', { body: {
    id: 'le-2', courseId: 'le-c1', title: 'التانية بعد التعديل', lectureType: 'recorded', videoUrl: '', duration: '10:00', order: 2,
  } });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const [[row]] = await pool.query("SELECT title, video_url, description, is_preview, drip_unlock_days, is_published, thumbnail FROM course_lectures WHERE id='le-2'");
  assert.equal(row.title, 'التانية بعد التعديل');
  assert.equal(row.video_url, 'enc:REVGRw==');
  assert.equal(row.description, 'شرح المحاضرة التانية');
  assert.equal(Number(row.is_preview), 1);
  assert.equal(Number(row.drip_unlock_days), 7);
  assert.equal(Number(row.is_published), 1);
  assert.equal(row.thumbnail, 'https://x.test/t.png');
});

test('a save after load writes what the editor changed: a new video and new content', { skip }, async () => {
  const listed = (await call(lmsAdmin, 'get', '/api/admin/lectures', {})).body.find(row => row.id === 'le-1');
  const res = await call(lmsAdmin, 'post', '/api/admin/lectures', { body: {
    ...listed, videoUrl: 'enc:WFla', description: 'محتوى جديد',
  } });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const [[row]] = await pool.query("SELECT video_url, description FROM course_lectures WHERE id='le-1'");
  assert.deepEqual([row.video_url, row.description], ['enc:WFla', 'محتوى جديد']);
});

test('a draft without a video stays a draft when saved again', { skip }, async () => {
  const res = await call(lmsAdmin, 'post', '/api/admin/lectures', { body: { id: 'le-3', courseId: 'le-c1', title: 'مسودة', lectureType: 'recorded', order: 3 } });
  assert.equal(res.statusCode, 200);
  const [[row]] = await pool.query("SELECT is_published FROM course_lectures WHERE id='le-3'");
  assert.equal(Number(row.is_published), 0);
});
