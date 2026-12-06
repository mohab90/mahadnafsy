'use strict';
/**
 * 6 Dec 2026 review (L13): the management page said «في الشحن 0» while the certificates page's «الشحن» tab said 3, and customer service «448 مستنية» while the page's
 * «طلبات جديدة» said 193 — each counted its own statuses, and the warehouse sheet's certificates only on the page. Real MariaDB: the management card and customer service's
 * «مستنية» are the page's own tabs (lib/certificateTabs.js), the sheet's certificates in them. Runs only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-cert-tabs-it';
let pool;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type) VALUES ('ct-c1', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED'), ('ct-c2', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED'), ('ct-c3', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED'), ('ct-c4', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED'), ('ct-c5', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED')", [T, T, T, T, T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, is_active, created_at) VALUES ('ct-s', ?, 'عميل', '01066670001', 'ONLINE_EGYPT', 1, NOW())", [T]);
  const request = (id, status, at) => pool.query(
    "INSERT INTO certificate_requests (id, certificate_code, subscriber_id, course_id, type, status, price, paid_amount, currency, tenant_id, requested_at) VALUES (?, ?, 'ct-s', ?, 'EXTERNAL', ?, 100, 100, 'EGP', ?, ?)",
    [id, id.toUpperCase(), `ct-c${id.slice(-1)}`, status, T, at]);  // a course each: one open request per client, course and kind
  await request('ct-r1', 'PAID', '2026-11-20 10:00:00');       // new
  await request('ct-r2', 'PENDING', '2026-11-21 10:00:00');    // new
  await request('ct-r3', 'PAID', '2026-08-01 10:00:00');       // the old system's: «شهادات قديمة», not new
  await request('ct-r4', 'SHIPPED', '2026-11-22 10:00:00');    // shipping
  await request('ct-r5', 'ISSUED', '2026-11-23 10:00:00');     // a retired stage: the warehouse tab
  await pool.query(`INSERT INTO warehouse_sheet_certificates (id, tenant_id, sheet, sheet_row, client_name, status, match_status) VALUES
    ('ct-w1', ?, 'LOCAL', 1, 'عميل', 'SHIPPED', 'UNMATCHED'), ('ct-w2', ?, 'LOCAL', 2, 'عميل', 'SHIPPED', 'UNMATCHED')`, [T, T]);
});
after(async () => {
  if (!ENABLED) return;
  for (const table of ['certificate_requests', 'warehouse_sheet_certificates', 'subscribers', 'courses']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  await pool.end().catch(() => {});
});

test('the management card and customer service read the certificates page\'s own tabs, the sheet\'s certificates in them', { skip }, async () => {
  const { certificateTabCounts } = require('../../lib/certificateTabs');
  const tabs = await certificateTabCounts(pool, T);
  assert.deepEqual([tabs.total.new, tabs.total.warehouse, tabs.total.shipping, tabs.total.old], [2, 1, 3, 1]);
  const section = await require('../../lib/managementHub').buildSection('certificates', { tenantId: T, query: { range: 'month' } });
  assert.deepEqual(section.pipeline.map(stage => [stage.label, stage.count]), [['طلبات جديدة', 2], ['شهادات المخزن', 1], ['الشحن', 3], ['شهادات مُسلّمة', 0]]);
  const { buildSupportTeamReport } = require('../../lib/teamReports');
  const support = await buildSupportTeamReport({ tenantId: T, from: '2026-11-01', to: '2026-11-30', today: '2026-11-30' });
  assert.equal(support.totals.certificatesWaiting, 2, 'the new requests, not the old system\'s');
});
