'use strict';
/**
 * 14 Nov 2026, QA of the merged code: a collection officer opened «لوحة KPI — المدير» (the page opens for view_financial, the desk too) and its per-employee section asked
 * GET /api/admin/kpi/performance, which only answers to the whole institute's financial reach — a 403 and a console error on every visit. The summary now says whether the board
 * is for the caller (`performance`), and the page asks for it only then. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-kpi-board-it';
let pool; let app; let admin; let collection;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-kb-admin', role: 'ADMIN', name: 'مدير' });
  collection = await signInStaff(pool, app, { tenantId: T, id: 'st-kb-col', role: 'COLLECTION', name: 'تحصيل' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('the manager is told the board is his, the collection desk that it is not — and the board agrees', { skip }, async () => {
  const manager = await app.call('GET', '/api/admin/kpi/summary', { session: admin });
  assert.equal(manager.status, 200, manager.text);
  assert.equal(manager.body.performance, true);
  assert.equal((await app.call('GET', '/api/admin/kpi/performance?range=month', { session: admin })).status, 200);

  const desk = await app.call('GET', '/api/admin/kpi/summary', { session: collection });
  assert.equal(desk.status, 200, desk.text);
  assert.equal(desk.body.performance, false, 'the page must not ask for a board it will be refused');
  assert.equal((await app.call('GET', '/api/admin/kpi/performance?range=month', { session: collection })).status, 403, 'and the board does refuse it');
});
