'use strict';
/**
 * QA items 10 and 62 («بضيف اسم العميل بالإنجليزي مش بيظهر عند الشهادات وبيطلب الاسم تاني، وبدخل اسم الكورس وبردو مش بيسمع»): the desk's edit on one
 * institute certificate kept the English name and the English course name on that certificate only. The client's file stayed empty, so every other
 * certificate of the client asked for the name again, and every other student of the course for the course's name. Typed where the file or the course
 * has none yet, they are now the client's and the course's. Where one is there already, the edit stays this certificate's (instituteCertificatePage).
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
const TENANT = 'tenant-certname-it';
let pool; let deskRouter;

const run = async (method, route, { params = {}, query = {}, body = {} } = {}) => {
  const layer = deskRouter.stack.find(item => item.route?.path === route && item.route.methods[method]);
  assert.ok(layer, `${method} ${route} exists`);
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; }, send() { return this; }, set() { return this; } };
  const req = { params, query, body, headers: {}, tenantId: TENANT, user: { uid: 'u', email: 'desk@example.test' },
    staffRecord: { id: 'st-cn', name: 'التحصيل', role: 'collection' }, isSuperAdmin: false, ip: '1', get: () => undefined };
  const handlers = layer.route.stack.map(entry => entry.handle);
  await handlers[handlers.length - 1](req, res, () => {});
  return res;
};

async function clean() {
  for (const table of ['client_history', 'certificate_requests', 'course_completions', 'subscribers', 'courses']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [TENANT]).catch(() => {});
  }
}
const course = (id, title, titleEn) => pool.query(
  `INSERT INTO courses (id, tenant_id, title, title_en, title_ar, description, short_description, instructor, thumbnail, category, type,
                        price_egp, price_sar, price_usd, orig_price_egp, orig_price_sar, orig_price_usd, rating, students, duration, level, hours, sort_order)
   VALUES (?, ?, ?, ?, ?, 'd', 's', 'x', 't', 'GENERAL', 'RECORDED', 0, 0, 0, 0, 0, 0, 0, 0, '', '', 40, 0)`, [id, TENANT, title, titleEn, title]);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  deskRouter = require('../../routes/instituteCertificates');
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [TENANT, TENANT]);
  await course('c-cn-ar', 'دبلومة العلاج المعرفي', null);
  await course('c-cn-en', 'Play Therapy', 'Play Therapy');
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, client_code) VALUES ('s-cn-1', ?, 'منى أحمد', '1018000881', 'C-CN-1'), ('s-cn-2', ?, 'Omar Khaled', '1018000882', 'C-CN-2')", [TENANT, TENANT]);
  await pool.query("UPDATE subscribers SET name_en='Omar Khaled' WHERE id='s-cn-2'");
  await pool.query(`INSERT INTO course_completions (id, tenant_id, subscriber_id, course_id, certificate_code, status) VALUES
    ('cc-cn-1', ?, 's-cn-1', 'c-cn-ar', 'CERT-CN-1', 'active'),
    ('cc-cn-2', ?, 's-cn-1', 'c-cn-en', 'CERT-CN-2', 'active'),
    ('cc-cn-3', ?, 's-cn-2', 'c-cn-ar', 'CERT-CN-3', 'active')`, [TENANT, TENANT, TENANT]);
});
after(async () => { if (!ENABLED) return; await clean(); await pool.end(); });

const listed = async code => (await run('get', '/api/admin/institute-certificates')).body.rows.find(row => row.code === code);

test("a name and a course name typed on one certificate, where the file and the course have none, are the client's and the course's", { skip }, async () => {
  assert.deepEqual((await listed('CERT-CN-3')).missing, ['اسم الكورس بالإنجليزي'], "before: the other student's certificate asks for the course");

  const saved = await run('put', '/api/admin/institute-certificates/:id/edit', { params: { id: 'cc-cn-1' }, body: { nameEn: 'Mona Ahmed Hassan', courseEn: 'Cognitive Therapy Diploma' } });
  assert.equal(saved.statusCode, 200, JSON.stringify(saved.body));

  const [[client]] = await pool.query("SELECT name_en, name_en_source FROM subscribers WHERE id='s-cn-1'");
  assert.deepEqual([client.name_en, client.name_en_source], ['Mona Ahmed Hassan', 'staff'], "the client's file has it, over the name the system guessed from the Arabic");
  const [[item]] = await pool.query("SELECT title_en FROM courses WHERE id='c-cn-ar'");
  assert.equal(item.title_en, 'Cognitive Therapy Diploma', 'the course has it');
  const other = await listed('CERT-CN-2');
  assert.deepEqual(other.missing, [], 'her other certificate no longer asks');
  assert.equal(other.printed.name, 'MONA AHMED HASSAN');
  const classmate = await listed('CERT-CN-3');
  assert.deepEqual(classmate.missing, [], "the other student's certificate no longer asks");
  assert.equal(classmate.printed.course, 'Cognitive Therapy Diploma');
  assert.equal((await listed('CERT-CN-1')).printed.name, 'MONA AHMED HASSAN');
});
