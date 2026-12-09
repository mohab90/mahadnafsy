'use strict';
/**
 * 9 Dec 2026: an existing instructor's years of experience and rating were never written by an edit, and the page had no search title or
 * description of its own. Real MariaDB, over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-default';
let pool; let app; let admin;
const save = body => app.call('POST', '/api/admin/therapists', { session: admin, body: { id: 'th-it-1', name: 'د. تجربة', ...body } });
const row = async () => (await pool.query('SELECT experience, rating, seo_title, seo_description FROM therapists WHERE id=? AND tenant_id=?', ['th-it-1', T]))[0][0];

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-it-admin', role: 'ADMIN', name: 'المدير' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('an edit of an existing instructor writes the experience and the search fields', { skip }, async () => {
  const created = await save({ experience: 5, rating: 4.5 });
  assert.equal(created.status, 200, created.text);
  const edited = await save({ experience: 15, rating: 4.9, seoTitle: 'د. تجربة — معالج', seoDescription: 'وصف قصير' });
  assert.equal(edited.status, 200, edited.text);
  const now = await row();
  assert.equal(Number(now.experience), 15);
  assert.equal(now.seo_title, 'د. تجربة — معالج');
  assert.equal(now.seo_description, 'وصف قصير');
});

test('a save that does not carry them keeps them', { skip }, async () => {
  const res = await save({ title: 'استشاري' });
  assert.equal(res.status, 200, res.text);
  const now = await row();
  assert.equal(Number(now.experience), 15);
  assert.equal(now.seo_title, 'د. تجربة — معالج');
});
