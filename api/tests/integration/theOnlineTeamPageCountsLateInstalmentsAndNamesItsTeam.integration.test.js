'use strict';
/**
 * 18 Nov 2026 (stage-2 report, suggestion 11): the online / collection team page showed zero late instalments and no team. The late instalments are read from the instalments themselves
 * (installment_entries), per collection officer, and the teams come named from the server. Real handler on a real MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-online-team-it';
let pool; let router;

async function clean() {
  for (const table of ['installment_entries', 'installment_plans', 'subscribers', 'staff']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  router = require('../../routes/admin/stafflists');
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query("INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at) VALUES ('ot-cs', ?, 'دعاء', 'ot-cs@x.test', '0100', 'COLLECTION', 1, '2025-01-01'), ('ot-sup', ?, 'منى', 'ot-sup@x.test', '0100', 'SUPPORT', 1, '2025-01-01')", [T, T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, branch, branch_id, assigned_cs_id, is_active, created_at) VALUES ('ot-s', ?, 'عميل', 'ONLINE_EGYPT', 'branch-online-egypt', 'ot-cs', 1, NOW())", [T]);
  await pool.query("INSERT INTO installment_plans (id, tenant_id, subscriber_id, title, total_amount, currency, installments_count, status, created_at) VALUES ('ot-p', ?, 'ot-s', 'خطة', 2000, 'EGP', 3, 'active', '2026-08-01 10:00:00')", [T]);
  // two overdue and unpaid, one paid, one not yet due — the plan's own JSON arrays are empty, as on the plans made through the newer screens
  await pool.query(
    `INSERT INTO installment_entries (id, plan_id, tenant_id, seq, due_date, amount, paid, paid_at, subscriber_id) VALUES
       ('ot-e1','ot-p',?,1,'2026-09-01',1000,0,NULL,'ot-s'), ('ot-e2','ot-p',?,2,'2026-10-01',500,0,NULL,'ot-s'),
       ('ot-e3','ot-p',?,3,'2026-08-15',300,1,'2026-08-15','ot-s'), ('ot-e4','ot-p',?,4,'2099-01-01',700,0,NULL,'ot-s')`, [T, T, T, T]);
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('late instalments come from the instalments, per collection officer, and the teams are named', { skip }, async () => {
  const handler = router.stack.find(layer => layer.route?.path === '/api/admin/online-team-summary' && layer.route.methods.get).route.stack.at(-1).handle;
  const res = { body: null, json(value) { this.body = value; return this; }, status() { return this; } };
  await handler({ tenantId: T, query: { range: 'month' } }, res);
  assert.deepEqual([res.body.overdue.count, res.body.overdue.byCurrency.EGP], [2, 1500]);
  assert.deepEqual([res.body.staff['ot-cs'].overdueCount, res.body.staff['ot-cs'].overdueByCurrency.EGP], [2, 1500]);
  assert.deepEqual(res.body.team.collection, [{ id: 'ot-cs', name: 'دعاء' }]);
  assert.deepEqual(res.body.team.online, [{ id: 'ot-sup', name: 'منى' }]);
});
