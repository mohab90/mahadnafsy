'use strict';
/**
 * 18 Dec 2026, the owner: «تاب للسلفة اجمالى السلفة و المبلغ الى اندفع منها و المتبقى منها دا مهم جدا في الحسابات وضروي لما تكون سلفه طويله او قرض».
 * The advances list answers, over every advance and not the page shown: what was paid out, what came back, what is still owed, by currency, and what each
 * employee still owes. An advance not paid out yet (waiting, approved, refused) is not money owed. HR and the accounts read the same figures.
 * Real MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-advance-totals-it';
let pool; let app; let admin;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-at-admin', role: 'ADMIN', name: 'مديرة' });
  await pool.query(
    `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at) VALUES
       ('st-at-1', ?, 'سارة', 'at1@example.test', '1019700001', 'SUPPORT', 1, '2024-01-01'),
       ('st-at-2', ?, 'كريم', 'at2@example.test', '1019700002', 'SUPPORT', 1, '2024-01-01')`, [T, T]);
  await pool.query(
    `INSERT INTO salary_advances (id, tenant_id, staff_id, amount, recovered_amount, installments, currency, status, deduct_month, deduct_year) VALUES
       ('adv-at-loan', ?, 'st-at-1', 12000, 3000, 12, 'EGP', 'DISBURSED', 10, 2026),
       ('adv-at-done', ?, 'st-at-1', 1000, 1000, 1, 'EGP', 'DEDUCTED', 9, 2026),
       ('adv-at-2', ?, 'st-at-2', 2000, 500, 2, 'EGP', 'DISBURSED', 11, 2026),
       ('adv-at-wait', ?, 'st-at-2', 5000, 0, 1, 'EGP', 'PENDING', NULL, NULL),
       ('adv-at-sar', ?, 'st-at-2', 300, 0, 1, 'SAR', 'DISBURSED', 12, 2026)`, [T, T, T, T, T]);
});
after(async () => { if (!ENABLED) return; await app?.close(); await pool.end().catch(() => {}); });

test('the advances list totals paid out, paid back and still owed, and what each employee still owes', { skip }, async () => {
  for (const path of ['/api/admin/hr/advances?paged=1&limit=1', '/api/admin/finance/salary-advances?paged=1&limit=1']) {
    const res = await app.call('GET', path, { session: admin });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.rows.length, 1, 'one row on the page; the totals are over all of them');
    const egp = res.body.summary.find(row => row.currency === 'EGP');
    assert.deepEqual([egp.count, egp.amount, egp.paid, egp.remaining], [3, 15000, 4500, 10500], path);
    const sar = res.body.summary.find(row => row.currency === 'SAR');
    assert.equal(sar.remaining, 300);
    const owed = res.body.owedByStaff.map(row => [row.staffName, row.currency, row.amount, row.paid, row.remaining]);
    assert.deepEqual(owed, [['سارة', 'EGP', 13000, 4000, 9000], ['كريم', 'EGP', 2000, 500, 1500], ['كريم', 'SAR', 300, 0, 300]], path);
  }
});
