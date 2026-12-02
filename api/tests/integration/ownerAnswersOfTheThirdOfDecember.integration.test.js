'use strict';
/**
 * The owner's answers of 3 Dec 2026, on a real MariaDB: new online clients wait for the collection manager instead of the «تحصيل جديد» account, and the two
 * owner-run tools (tools/new-clients-wait.cjs, tools/staff-rights-3dec.cjs) do what they report and put it all back.
 * Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-owner3dec-it';
let pool;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query(
    `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at, permissions_json) VALUES
       ('o3-hold', ?, 'تحصيل جديد', 'o3-hold@example.test', '1012340001', 'collection', 1, NOW(), NULL),
       ('o3-col', ?, 'أحمد', 'o3-col@example.test', '1012340002', 'collection', 1, NOW(), NULL),
       ('o3-sales', ?, 'البايعة', 'o3-sales@example.test', '1012340003', 'sales', 1, NOW(), NULL),
       ('o3-fatma', ?, 'Fatma Afara', 'o3-fatma@example.test', '1012340004', 'support', 0, NOW(), '["view_dashboard","view_subscribers"]'),
       ('o3-hr', ?, 'الموارد البشرية', 'o3-hr@example.test', '1012340005', 'hr', 1, NOW(), '["view_dashboard","view_hr","manage_hr","export_subscribers","manage_payments"]'),
       ('o3-mkt', ?, 'مدير التسويق', 'o3-mkt@example.test', '1012340006', 'marketing_manager', 1, NOW(), '["view_dashboard","export_leads","manage_financial"]'),
       ('o3-hazem', ?, 'حازم', 'o3-hazem@example.test', '1012340007', 'marketing_manager', 1, NOW(), '["view_dashboard","export_leads"]')`,
    [T, T, T, T, T, T, T]);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id, is_active, assigned_sales_id, assigned_sales_name, assigned_cs_id, assigned_cs_name, assigned_cs_at, created_at)
     VALUES ('o3-sub', ?, 'عميلة جديدة', '1055500301', 'ONLINE_EGYPT', 'branch-online-egypt', 1, 'o3-sales', 'البايعة', 'o3-hold', 'تحصيل جديد', UTC_TIMESTAMP(), UTC_TIMESTAMP())`, [T]);
});
after(async () => {
  if (!ENABLED) return;
  for (const table of ['subscribers', 'staff', 'tenant_settings']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  await pool.end().catch(() => {});
});

test('«تحصيل جديد» is emptied: new clients wait for the manager, its clients wait with no officer and keep their seller, and undo puts it back', { skip }, async () => {
  const { setTenantSetting } = require('../../lib/tenantSettings');
  const { pickCollectionOfficer, HOLD_NEW_CLIENTS } = require('../../lib/collectionDistribution');
  await setTenantSetting('collection_distribution', { members: [], sheets: [], newClientOfficerId: 'o3-hold' }, { tenantId: T });
  assert.equal((await pickCollectionOfficer(pool, T, { market: 'local', branch: 'ONLINE_EGYPT' })).id, 'o3-hold');

  const tool = require('../../tools/new-clients-wait.cjs');
  const plan = await tool.planNewClientsWait(pool, T);
  assert.deepEqual([plan.account?.id, plan.clients], ['o3-hold', 1]);
  const backup = await tool.backupOf(pool, T, plan);
  await tool.applyNewClientsWait(pool, T, plan);

  assert.equal(await pickCollectionOfficer(pool, T, { market: 'local', branch: 'ONLINE_EGYPT' }), null, 'a new client waits, not the rotation');
  const [[client]] = await pool.query("SELECT assigned_cs_id, assigned_sales_id FROM subscribers WHERE id='o3-sub'");
  assert.deepEqual([client.assigned_cs_id, client.assigned_sales_id], [null, 'o3-sales'], 'under «بدون مسئول تحصيل», and the seller stays');
  const [[account]] = await pool.query("SELECT is_active FROM staff WHERE id='o3-hold'");
  assert.equal(Number(account.is_active), 0);
  const [[setting]] = await pool.query("SELECT config_json FROM tenant_settings WHERE tenant_id=? AND section='collection_distribution'", [T]);
  const saved = typeof setting.config_json === 'string' ? JSON.parse(setting.config_json) : setting.config_json;
  assert.equal(saved.newClientOfficerId, HOLD_NEW_CLIENTS);

  await tool.undoNewClientsWait(pool, T, backup);
  const [[back]] = await pool.query("SELECT s.is_active, c.assigned_cs_id FROM staff s, subscribers c WHERE s.id='o3-hold' AND c.id='o3-sub'");
  assert.deepEqual([Number(back.is_active), back.assigned_cs_id], [1, 'o3-hold']);
  assert.equal((await pickCollectionOfficer(pool, T, { market: 'local', branch: 'ONLINE_EGYPT' })).id, 'o3-hold');
});

test('Fatma Afara becomes the accountant with more accounting rights; HR and marketing lose what was ticked beyond their job; Hazem is left; undo puts it back', { skip }, async () => {
  const tool = require('../../tools/staff-rights-3dec.cjs');
  const { resolvePermissions } = require('../../constants/permissions');
  const plan = tool.planStaffRights(await tool.loadStaff(pool, T));
  assert.equal(plan.accountant?.id, 'o3-fatma');
  for (const key of ['manage_financial', 'manage_payments', 'approve_refunds', 'confirm_transfers']) assert.ok(plan.accountant.grid.includes(key), key);
  assert.ok(plan.accountant.grid.includes('view_subscribers'), 'nothing she holds is taken away');
  const trims = Object.fromEntries(plan.trims.map(row => [row.id, row.remove.sort()]));
  assert.deepEqual(trims['o3-hr'], ['export_subscribers', 'manage_payments']);
  assert.ok(trims['o3-mkt']?.includes('manage_financial'));
  assert.equal(trims['o3-hazem'], undefined);
  assert.deepEqual(plan.kept, ['حازم']);

  const backup = await tool.backupOf(pool, T, plan);
  await tool.applyStaffRights(pool, T, plan);
  const [rows] = await pool.query("SELECT id, role, is_active, permissions_json FROM staff WHERE tenant_id=? AND id IN ('o3-fatma','o3-hr','o3-hazem')", [T]);
  const by = Object.fromEntries(rows.map(row => [row.id, row]));
  assert.deepEqual([String(by['o3-fatma'].role).toLowerCase(), Number(by['o3-fatma'].is_active)], ['accountant', 1]);
  const hr = resolvePermissions(by['o3-hr']);
  assert.ok(!hr.includes('manage_payments') && !hr.includes('export_subscribers') && hr.includes('manage_hr'), 'the job\'s own rights stay');
  assert.ok(resolvePermissions(by['o3-hazem']).includes('export_leads'));

  // Accounting tickets now reach her (lib/ticketRouting.js routes them to the accountant's job).
  const { pickAssignee } = require('../../lib/ticketRouting');
  assert.equal((await pickAssignee(pool, T, 'accounting'))?.id, 'o3-fatma');

  await tool.undoStaffRights(pool, T, backup);
  const [[fatma]] = await pool.query("SELECT role, is_active FROM staff WHERE id='o3-fatma'");
  assert.deepEqual([String(fatma.role).toLowerCase(), Number(fatma.is_active)], ['support', 0]);
});
