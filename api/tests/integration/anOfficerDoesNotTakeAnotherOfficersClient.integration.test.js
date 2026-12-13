'use strict';
/**
 * Moving a client to a collection officer is for the people who run collection (plan item 1.15, QA 12 Dec 2026).
 *
 * PUT /api/admin/subscribers/:id/assign-collection asked only for manage_subscribers, which a collection officer
 * holds. So an officer whose own scope is «my clients» could take any client of the institute, another officer's
 * included, and put them under his own name. The screens offer the choice only to the administration and the
 * online manager; the server now asks the same (requireCollectionLead, as the bulk hand-out already did) and the
 * client has to be inside the caller's own scope. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-assign-cs-it';
let pool; let app; let officer; let lead;
const holder = async id => (await pool.query('SELECT assigned_cs_id FROM subscribers WHERE id=?', [id]))[0][0].assigned_cs_id;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  officer = await signInStaff(pool, app, { tenantId: T, id: 'st-acs-col', role: 'COLLECTION', name: 'كريم', dataScope: 'assigned_cs' });
  await signInStaff(pool, app, { tenantId: T, id: 'st-acs-other', role: 'COLLECTION', name: 'منى', dataScope: 'assigned_cs' });
  lead = await signInStaff(pool, app, { tenantId: T, id: 'st-acs-lead', role: 'ONLINE_MANAGER', name: 'مدير الأونلاين' });
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, branch, assigned_cs_id, assigned_cs_name)
     VALUES ('sub-acs-mona', ?, 'عميلة منى', '01000004411', 'ONLINE_EGYPT', 'st-acs-other', 'منى')`, [T]);
});

after(async () => {
  if (!ENABLED) return;
  await app.close();
  await pool.end();
});

test('a collection officer cannot take another officer\'s client for himself', { skip }, async () => {
  const r = await app.call('PUT', '/api/admin/subscribers/sub-acs-mona/assign-collection', { session: officer, body: { collectionId: 'st-acs-col' } });
  assert.equal(r.status, 403, r.text);
  assert.equal(await holder('sub-acs-mona'), 'st-acs-other', 'the client stays with her officer');
});

test('the online manager still moves a client between officers', { skip }, async () => {
  const r = await app.call('PUT', '/api/admin/subscribers/sub-acs-mona/assign-collection', { session: lead, body: { collectionId: 'st-acs-col' } });
  assert.equal(r.status, 200, r.text);
  assert.equal(await holder('sub-acs-mona'), 'st-acs-col');
});
