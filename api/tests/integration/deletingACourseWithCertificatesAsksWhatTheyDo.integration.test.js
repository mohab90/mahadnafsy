'use strict';
/**
 * 22 Nov 2026, owner: deleting a course or a track that has certificates stays allowed but asks. Without a choice the server refuses (409 with the count); with «keep»
 * the certificates keep the deleted item's name; with «move» they follow the course or track the admin picked. The choice and the delete are one transaction.
 * Real MariaDB, over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, signInCustomer, ensureTenant } = require('./support/http');

const T = 'tenant-certdelete-it';
process.env.DEFAULT_TENANT_ID = T; // the catalogue routes are served to the default tenant
process.env.ADMIN_EMAILS = 'owner@certdelete-it.test'; // deleting is the owner's
let pool; let app; let admin; let client;

const addCourse = (id, title, titleEn) => pool.query(
  `INSERT INTO courses (id, tenant_id, title, title_en, description, short_description, instructor, thumbnail, category, type, price_egp)
   VALUES (?, ?, ?, ?, '', '', '', '', 'GENERAL', 'RECORDED', 1000)`, [id, T, title, titleEn]);
const addCompletion = (id, course, code) => pool.query(
  "INSERT INTO course_completions (id, tenant_id, subscriber_id, course_id, certificate_code, status) VALUES (?, ?, 'sub-cd-1', ?, ?, 'active')", [id, T, course, code]);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-cd-admin', role: 'ADMIN', name: 'مدير الكورسات', email: 'owner@certdelete-it.test' });
  client = await signInCustomer(pool, app, { tenantId: T, id: 'sub-cd-1', name: 'عميلة الشهادات', phone: '01077770001' });
  await addCourse('co-cd-target', 'كورس الوجهة', 'Target Course');
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

const verify = code => app.call('GET', `/api/certificates/verify/${code}`, {});

test('a course with no certificates is deleted at once', { skip }, async () => {
  await addCourse('co-cd-none', 'كورس فاضي', 'Empty');
  const impact = await app.call('GET', '/api/admin/courses/co-cd-none/certificate-impact', { session: admin });
  assert.equal(impact.body.total, 0, impact.text);
  const res = await app.call('DELETE', '/api/admin/courses/co-cd-none', { session: admin });
  assert.equal(res.status, 200, res.text);
});

test('a delete with certificates and no choice is refused with the count, and nothing is deleted', { skip }, async () => {
  await addCourse('co-cd-refuse', 'كورس عليه شهادة', 'Has A Certificate');
  await addCompletion('cc-cd-refuse', 'co-cd-refuse', 'MAHADCDREFUSE1');
  const res = await app.call('DELETE', '/api/admin/courses/co-cd-refuse', { session: admin });
  assert.equal(res.status, 409, res.text);
  assert.equal(res.body.code, 'CERTIFICATES_NEED_CHOICE');
  assert.equal(res.body.certificates.issued, 1);
  assert.match(res.body.error, /1 شهادة/);
  const [[row]] = await pool.query("SELECT COUNT(*) AS n FROM courses WHERE id='co-cd-refuse'");
  assert.equal(Number(row.n), 1);
});

test('keep: the certificate keeps the deleted course name on the verify page, the client page and the desk', { skip }, async () => {
  await addCourse('co-cd-keep', 'كورس هيتحذف', 'Doomed Course');
  await addCompletion('cc-cd-keep', 'co-cd-keep', 'MAHADCDKEEP01');
  await pool.query("INSERT INTO certificate_requests (id, tenant_id, subscriber_id, course_id, type, status, certificate_code) VALUES ('cr-cd-keep', ?, 'sub-cd-1', 'co-cd-keep', 'AIN_SHAMS', 'PAID', 'MAHADCDKEEPR1')", [T]);
  const res = await app.call('DELETE', '/api/admin/courses/co-cd-keep?certificates=keep', { session: admin });
  assert.equal(res.status, 200, res.text);
  const [[gone]] = await pool.query("SELECT COUNT(*) AS n FROM courses WHERE id='co-cd-keep'");
  assert.equal(Number(gone.n), 0);
  const checked = await verify('MAHADCDKEEP01');
  assert.equal(checked.status, 200, checked.text);
  assert.equal(checked.body.subjectAr, 'كورس هيتحذف');
  assert.equal(checked.body.subjectEn, 'Doomed Course');
  const external = await verify('MAHADCDKEEPR1');
  assert.equal(external.body.subjectAr, 'كورس هيتحذف');
  const mine = await app.call('GET', '/api/me/completions', { session: client });
  assert.equal(mine.body.find(row => row.certificate_code === 'MAHADCDKEEP01').course_title, 'كورس هيتحذف');
  const desk = await app.call('GET', '/api/admin/institute-certificates', { session: admin });
  assert.equal(desk.status, 200, desk.text);
  assert.ok(JSON.stringify(desk.body).includes('كورس هيتحذف'), 'the desk shows the kept title');
  const [[audit]] = await pool.query("SELECT COUNT(*) AS n FROM audit_logs WHERE tenant_id=? AND action='catalog.course.deleted' AND entity_id='co-cd-keep'", [T]);
  assert.equal(Number(audit.n), 1);
});

test('move: the certificates follow the chosen course and show its title', { skip }, async () => {
  await addCourse('co-cd-move', 'كورس منقول', 'Moved Course');
  await addCompletion('cc-cd-move', 'co-cd-move', 'MAHADCDMOVE01');
  await pool.query("INSERT INTO certificate_requests (id, tenant_id, subscriber_id, course_id, type, status, certificate_code) VALUES ('cr-cd-move', ?, 'sub-cd-1', 'co-cd-move', 'AIN_SHAMS', 'PAID', 'MAHADCDMOVER1')", [T]);
  const noTarget = await app.call('DELETE', '/api/admin/courses/co-cd-move?certificates=move', { session: admin });
  assert.equal(noTarget.status, 400, noTarget.text);
  const res = await app.call('DELETE', '/api/admin/courses/co-cd-move?certificates=move&moveTo=co-cd-target', { session: admin });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.moved.completions, 1);
  const [[cc]] = await pool.query("SELECT course_id, item_title FROM course_completions WHERE id='cc-cd-move'");
  assert.equal(cc.course_id, 'co-cd-target');
  assert.equal(cc.item_title, null);
  const checked = await verify('MAHADCDMOVE01');
  assert.equal(checked.body.subjectAr, 'كورس الوجهة');
  const external = await verify('MAHADCDMOVER1');
  assert.equal(external.body.subjectAr, 'كورس الوجهة');
});

test('a track with certificates asks too, and keeps its name', { skip }, async () => {
  await pool.query("INSERT INTO bundles (id, tenant_id, title, description) VALUES ('tr-cd-1', ?, 'مسار هيتحذف', 'x')", [T]);
  await addCompletion('cc-cd-track', 'tr-cd-1', 'MAHADCDTRACK1');
  const refused = await app.call('DELETE', '/api/admin/bundles/tr-cd-1', { session: admin });
  assert.equal(refused.status, 409, refused.text);
  const kept = await app.call('DELETE', '/api/admin/bundles/tr-cd-1?certificates=keep', { session: admin });
  assert.equal(kept.status, 200, kept.text);
  const checked = await verify('MAHADCDTRACK1');
  assert.equal(checked.body.subjectAr, 'مسار هيتحذف');
  assert.equal(checked.body.title, 'شهادة إتمام مسار');
});

test('a failure after the choice leaves nothing half done', { skip }, async () => {
  const { deleteCatalogItem } = require('../../lib/catalogItemDelete');
  await addCourse('co-cd-fail', 'كورس بيفشل', 'Failing');
  await addCompletion('cc-cd-fail', 'co-cd-fail', 'MAHADCDFAIL01');
  await assert.rejects(deleteCatalogItem(pool, {
    tenantId: T, kind: 'course', id: 'co-cd-fail', choice: 'keep', req: null,
    afterDelete: async () => { throw new Error('boom'); },
  }), /boom/);
  const [[course]] = await pool.query("SELECT COUNT(*) AS n FROM courses WHERE id='co-cd-fail'");
  assert.equal(Number(course.n), 1, 'the course is still there');
  const [[cc]] = await pool.query("SELECT item_title FROM course_completions WHERE id='cc-cd-fail'");
  assert.equal(cc.item_title, null, 'the snapshot was rolled back');
  const [[audit]] = await pool.query("SELECT COUNT(*) AS n FROM audit_logs WHERE tenant_id=? AND entity_id='co-cd-fail'", [T]);
  assert.equal(Number(audit.n), 0);
});
