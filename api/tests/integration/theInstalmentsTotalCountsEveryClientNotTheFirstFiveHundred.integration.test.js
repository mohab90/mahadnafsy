'use strict';
/**
 * Code-quality report 17 Nov 2026 (worst page, «الأقساط»): «إجمالي المديونيات» and «متأخر السداد» were added up in the browser from the first 500 clients it held
 * (30,015 clients held plans on the lab; the screen saw 496). Now GET /api/admin/finance/installments counts them in the database: 620 clients with a plan here,
 * so a total that stopped at 500 would read 1,000 outstanding instead of 1,240. A branch narrows it, other tenants' plans never count, and the clients come a page at a time.
 * Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-instsum-it';
const OTHER = 'tenant-instsum-other';
const CLIENTS = 620;
const DAQQI_CLIENTS = 120;
let pool; let app; let admin;

async function plan(tenant, index, sid, branch) {
  const id = `plan-is-${tenant}-${index}`;
  await pool.query(
    `INSERT INTO installment_plans (id, subscriber_id, title, total_amount, currency, installments_count, paid_count, installment_amounts, due_dates, paid_dates, status, tenant_id)
     VALUES (?, ?, 'خطة', 2000, 'EGP', 2, 1, '[1000,1000]', '["2026-01-01","2099-01-01"]', '["2026-01-01",null]', 'active', ?)`, [id, sid, tenant]);
  // the first instalment is paid; the second (due in 2099) is not due yet; every 5th client also has an overdue one
  const rows = [[`${id}-0`, id, tenant, 0, '2026-01-01', 1000, 1, '2026-01-01', sid], [`${id}-1`, id, tenant, 1, '2099-01-01', 1000, 0, null, sid]];
  if (index % 5 === 0) rows.push([`${id}-2`, id, tenant, 2, '2026-02-01', 500, 0, null, sid]);
  await pool.query('INSERT INTO installment_entries (id, plan_id, tenant_id, seq, due_date, amount, paid, paid_at, subscriber_id) VALUES ?', [rows]);
  return branch;
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await ensureTenant(pool, OTHER);
  const subs = [];
  for (let i = 0; i < CLIENTS; i++) {
    const daqqi = i < DAQQI_CLIENTS;
    subs.push([`sub-is-${i}`, T, `عميل ${i}`, `0105${String(i).padStart(7, '0')}`, `is${i}@example.test`, daqqi ? 'DAQQI' : 'ONLINE_EGYPT', daqqi ? 'branch-daqqi' : 'branch-online-egypt']);
  }
  await pool.query('INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at) VALUES ?', [subs.map(row => [...row, 1, new Date()])]);
  await pool.query(`INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, is_active, created_at) VALUES ('sub-is-other', ?, 'غريب', '01099999999', 'isother@example.test', 'DAQQI', 1, UTC_TIMESTAMP())`, [OTHER]);
  for (let i = 0; i < CLIENTS; i++) await plan(T, i, `sub-is-${i}`);
  await plan(OTHER, 0, 'sub-is-other');
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-instsum-admin', role: 'ADMIN', name: 'المدير' });
});
after(async () => {
  if (!ENABLED) return;
  for (const tenant of [T, OTHER]) {
    for (const table of ['installment_entries', 'installment_plans', 'subscribers', 'staff', 'users']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [tenant]).catch(() => {});
  }
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('the totals count all 620 clients with a plan, not the first 500', { skip }, async () => {
  const res = await app.call('GET', '/api/admin/finance/installments?limit=25', { session: admin });
  assert.equal(res.status, 200, res.text);
  const egp = res.body.summary.byCurrency.find(row => row.currency === 'EGP');
  assert.equal(res.body.summary.clients, CLIENTS);
  assert.equal(res.body.summary.plans, CLIENTS);
  assert.equal(egp.outstanding, CLIENTS * 1000 + (CLIENTS / 5) * 500);   // not 500 × 1000
  assert.equal(egp.overdue, (CLIENTS / 5) * 500);
  assert.equal(egp.overdueEntries, CLIENTS / 5);
  assert.equal(res.body.total, CLIENTS);
});

test('the clients come a page at a time, every one of them reachable', { skip }, async () => {
  const seen = new Set();
  for (let offset = 0; offset < CLIENTS; offset += 100) {
    const page = await app.call('GET', `/api/admin/finance/installments?limit=100&offset=${offset}`, { session: admin });
    assert.equal(page.status, 200, page.text);
    assert.ok(page.body.rows.length <= 100);
    for (const row of page.body.rows) { seen.add(row.id); assert.ok(row.installmentPlans.length >= 1, 'each row carries its plan'); }
  }
  assert.equal(seen.size, CLIENTS);
  assert.ok(!seen.has('sub-is-other'), 'another tenant never appears');
});

test('a branch narrows the totals and the list to its own clients', { skip }, async () => {
  const res = await app.call('GET', '/api/admin/finance/installments?branch=DAQQI&limit=25', { session: admin });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.summary.clients, DAQQI_CLIENTS);
  assert.equal(res.body.total, DAQQI_CLIENTS);
  assert.equal(res.body.summary.byCurrency.find(row => row.currency === 'EGP').outstanding, DAQQI_CLIENTS * 1000 + (DAQQI_CLIENTS / 5) * 500);
});
