'use strict';
/** 1 Dec 2026: the cockpit parsed the plans' arrays a second time, failed on each, and its «overdue instalments» was always 0. Real MariaDB. Only with DB_* (or TEST_DB_*). */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');
const T = 'tenant-cockpit-it';
let pool; let app; let admin;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-ck', role: 'ADMIN' });
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id, is_active, created_at) VALUES ('sub-ck', ?, 'عميل', '01066690001', 'ONLINE_EGYPT', 'branch-online-egypt', 1, NOW())", [T]);
  const plan = async (id, dues, paid, status = 'active') => {
    await pool.query(`INSERT INTO installment_plans (id, tenant_id, subscriber_id, title, total_amount, currency, installments_count, installment_amounts, due_dates, paid_dates, paid_amounts, payment_ids, paid_count, status)
      VALUES (?, ?, 'sub-ck', 'خطة', 200, 'EGP', 2, '[100,100]', ?, ?, '[null,null]', '[null,null]', 0, ?)`, [id, T, JSON.stringify(dues), JSON.stringify(paid), status]);
    await require('../../lib/installmentEntries').syncPlanEntries(pool, T, id);
  };
  await plan('ck-late', ['2026-01-01', '2026-02-01'], [null, null]);
  await plan('ck-first-unpaid', ['2026-01-01', '2036-02-01'], [null, '2026-01-02']);
  await plan('ck-fine', ['2026-01-01', '2036-02-01'], ['2026-01-01', null]);
  await plan('ck-closed', ['2026-01-01', '2026-02-01'], [null, null], 'cancelled');
});
after(async () => { if (!ENABLED) return; if (app) await app.close(); await pool.end().catch(() => {}); });

test('a plan with any unpaid instalment whose date passed is counted once; a closed one is not', { skip }, async () => {
  const res = await app.call('GET', '/api/admin/finance/cockpit', { session: admin });
  assert.equal(res.status, 200, res.text);
  assert.equal(Number(res.body.alerts.overdueInstallments), 2);
  assert.ok(res.body.healthScore >= 0 && res.body.healthScore <= 100);
});
