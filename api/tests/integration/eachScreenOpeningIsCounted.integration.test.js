'use strict';
/**
 * «اكتشف ايه اكتر الصفحات الغير مستخدمه نهائيا … نتخلص منها» (the owner, 18 Nov 2026). Over HTTP on the real app and a real MariaDB: each opening of a panel
 * screen, sent by the panel's presence beat, adds one to page_views for that day, screen and person; the minute beats that open nothing add nothing; a screen
 * name that is not a screen key is ignored; and the report gives each screen its openings, people and roles, per tenant. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-pageviews-it';
let pool; let app; let admin; let sales; let pageViews;
const beat = (session, body) => app.call('POST', '/api/staff/presence', { session, body });
const opensOf = async (page, staffKey) => Number((await pool.query('SELECT COALESCE(SUM(opens),0) n FROM page_views WHERE tenant_id=? AND page=? AND staff_key=?', [T, page, staffKey]))[0][0].n);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  pageViews = require('../../lib/pageViews');
  await ensureTenant(pool, T);
  await pool.query('DELETE FROM page_views WHERE tenant_id=?', [T]);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-pv-admin', role: 'ADMIN', name: 'المدير' });
  sales = await signInStaff(pool, app, { tenantId: T, id: 'st-pv-sales', role: 'SALES', name: 'رنا' });
});
after(async () => {
  if (!ENABLED) return;
  await pool.query('DELETE FROM page_views WHERE tenant_id=?', [T]).catch(() => {});
  await app?.close?.();
  await pool.end();
});

test('an opening counts once per beat that says «opened»; the minute beats and a bad screen name count nothing', { skip }, async () => {
  assert.equal((await beat(sales, { screen: 'leads', opened: true })).status, 200);
  await beat(sales, { screen: 'leads', opened: false });
  await beat(sales, { screen: 'leads', opened: true });
  await beat(sales, { screen: 'leads; DROP TABLE x', opened: true });
  await beat(admin, { screen: 'management_hub', opened: true });
  assert.equal(await opensOf('leads', 'st-pv-sales'), 2);
  assert.equal(await opensOf('management_hub', 'st-pv-admin'), 1);
  const [[{ n }]] = await pool.query('SELECT COUNT(*) n FROM page_views WHERE tenant_id=? AND page NOT IN (?, ?)', [T, 'leads', 'management_hub']);
  assert.equal(Number(n), 0, 'nothing else was written');
});

test('the report gives each screen its openings, people and roles, and only for its tenant', { skip }, async () => {
  await beat(admin, { screen: 'leads', opened: true });
  const report = await pageViews.pageUsage(pool, { tenantId: T, days: 30 });
  const leads = report.pages.find(p => p.page === 'leads');
  assert.deepEqual([leads.opens, leads.people], [3, 2]);
  assert.deepEqual(leads.roles.sort(), ['ADMIN', 'SALES']);
  assert.equal(report.pages[0].page, 'leads', 'most opened first');
  assert.ok(report.coveredDays >= 1);
  const other = await pageViews.pageUsage(pool, { tenantId: 'tenant-nobody-it', days: 30 });
  assert.equal(other.pages.length, 0);
});
