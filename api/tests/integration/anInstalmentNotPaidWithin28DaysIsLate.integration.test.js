'use strict';
/**
 * 17 Nov 2026, the owner: a client with an instalment plan pays every 28 days; an instalment not paid within 28 days of the previous payment (or of the plan's start) is
 * «متأخر» — listed on the management page with its amount, days late, last payment and owner, and told to the responsible employee and to management.
 * lib/installmentLate.js and lib/installmentLateAlert.js on a real MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-late28-it';
const TODAY = '2026-11-16';
let pool; let late; let alert;

async function clean() {
  for (const table of ['notifications', 'installment_entries', 'installment_plans', 'subscribers', 'staff']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
}
const sub = (id, extra = {}) => pool.query(
  'INSERT INTO subscribers (id, tenant_id, name, branch, branch_id, assigned_cs_id, assigned_cs_name, assigned_sales_id, assigned_sales_name, is_active, created_at) VALUES (?,?,?,?,?,?,?,?,?,1, NOW())',
  [id, T, `عميل ${id}`, extra.branch || 'ONLINE_EGYPT', 'branch-online-egypt', extra.cs || null, extra.cs ? 'تحصيل' : null, extra.sales || null, extra.sales ? 'سيلز' : null]);
// created = the plan's start; paid = the days (or null) on which entries 1.. were paid; the entry after them is the unpaid one.
async function plan(id, subId, { created, paid = [], total = 3, status = 'active' }) {
  await pool.query(
    "INSERT INTO installment_plans (id, tenant_id, subscriber_id, title, total_amount, currency, installments_count, status, created_at) VALUES (?,?,?,?,3000,'EGP',?,?,?)",
    [id, T, subId, 'دبلومة', total, status, `${created} 10:00:00`]);
  for (let seq = 1; seq <= total; seq += 1) {
    const day = paid[seq - 1] || null;
    await pool.query(
      'INSERT INTO installment_entries (id, plan_id, tenant_id, seq, due_date, amount, paid, paid_at, subscriber_id) VALUES (?,?,?,?,?,?,?,?,?)',
      [`${id}-${seq}`, id, T, seq, '2026-12-30', 1000 + seq, day ? 1 : 0, day, subId]);
  }
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  late = require('../../lib/installmentLate');
  alert = require('../../lib/installmentLateAlert');
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query("INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at) VALUES ('l28-cs', ?, 'تحصيل', 'cs@x.test', '0100', 'COLLECTION', 1, '2025-01-01')", [T]);
  for (const id of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) await sub(`l28-${id}`, id === 'c' ? { cs: 'l28-cs' } : {});
  await plan('p-a', 'l28-a', { created: '2026-09-01' });                                       // nothing paid: from the plan's start, 48 days late
  await plan('p-b', 'l28-b', { created: '2026-08-01', paid: ['2026-10-25'] });                  // paid 22 days ago: not late
  await plan('p-c', 'l28-c', { created: '2026-08-01', paid: ['2026-09-20', '2026-10-10'] });    // last paid 10-10: due 11-07, late from 11-08 — 9 days on 11-16
  await plan('p-d', 'l28-d', { created: '2026-08-01', paid: ['2026-09-01', '2026-10-01', '2026-11-01'] }); // all paid
  await plan('p-e', 'l28-e', { created: '2026-08-01', status: 'cancelled' });                   // cancelled
  await plan('p-f', 'l28-f', { created: '2026-08-01', paid: ['2026-10-19'] });                  // exactly 28 days: not yet late
  await plan('p-g', 'l28-g', { created: '2026-08-01', paid: ['2026-10-18'] });                  // 29 days: late by one day
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('a plan is late from the 29th day after its last payment (or its start), and only then', { skip }, async () => {
  const plans = await late.lateInstalmentPlans(pool, { tenantId: T, today: TODAY });
  const byId = Object.fromEntries(plans.map(row => [row.planId, row]));
  assert.deepEqual(Object.keys(byId).sort(), ['p-a', 'p-c', 'p-g']);
  assert.equal(byId['p-a'].daysLate, 48);
  assert.equal(byId['p-a'].lastPaymentDate, null, 'nothing paid yet');
  assert.equal(byId['p-a'].amount, 1001, 'it asks for the first unpaid instalment');
  assert.equal(byId['p-c'].daysLate, 9);
  assert.equal(byId['p-c'].lastPaymentDate, '2026-10-10');
  assert.equal(byId['p-c'].amount, 1003);
  assert.deepEqual([byId['p-c'].ownerId, byId['p-c'].ownerName], ['l28-cs', 'تحصيل']);
  assert.equal(byId['p-g'].daysLate, 1);
  assert.equal(plans[0].planId, 'p-a', 'the most days late first');
});

test('the responsible employee and management are told once a day, with the count refreshed rather than repeated', { skip }, async () => {
  assert.equal(await alert.alertLateInstalments(pool, { tenantId: T, today: TODAY }), 3);
  await alert.alertLateInstalments(pool, { tenantId: T, today: TODAY });
  const [rows] = await pool.query('SELECT recipient_staff_id, message FROM notifications WHERE tenant_id=? AND type=? ORDER BY recipient_staff_id', [T, alert.TYPE]);
  assert.equal(rows.length, 2, 'one for the officer, one for management — not one per run');
  const officer = rows.find(row => row.recipient_staff_id === 'l28-cs');
  const management = rows.find(row => row.recipient_staff_id === null);
  assert.match(officer.message, /1 عميل/);
  assert.match(management.message, /3 قسط متأخر/);
  assert.match(management.message, /2 منهم من غير مسؤول/);
});

test('the management page has the real late-payments list: amount, days late, last payment, owner — most days late first', { skip }, async () => {
  const hub = require('../../lib/managementHub');
  const section = await hub.buildSection('late', { tenantId: T, query: { range: 'month' } });
  assert.equal(section.count, section.rows.length >= 3 ? section.count : -1);
  const row = section.rows.find(item => item.planId === 'p-c');
  assert.deepEqual([row.daysLate, row.lastPaymentDate, row.ownerName, row.amount, row.currency], [row.daysLate, '2026-10-10', 'تحصيل', 1003, 'EGP']);
  assert.ok(row.daysLate >= 9, 'counted from the real today');
  assert.deepEqual(section.rows.map(item => item.daysLate), section.rows.map(item => item.daysLate).sort((a, b) => b - a));
  assert.equal(section.rows.find(item => item.planId === 'p-a').branchLabel, 'أونلاين محلي (مصر)');
  assert.ok(section.byCurrency.EGP >= 1001 + 1003 + 1002);
});

test('the one-pass figures are the summary and the list the two separate reads give, whole and under a branch filter', { skip }, async () => {
  for (const branches of [null, ['ONLINE_EGYPT'], ['DAQQI']]) {
    const [summary, rows, both] = await Promise.all([
      late.lateInstalmentSummary(pool, { tenantId: T, today: TODAY, branches }),
      late.lateInstalmentPlans(pool, { tenantId: T, today: TODAY, branches, limit: 100 }),
      late.lateInstalmentFigures(pool, { tenantId: T, today: TODAY, branches, limit: 100 }),
    ]);
    const byOwner = items => items.slice().sort((a, b) => String(a.ownerId).localeCompare(String(b.ownerId)));
    assert.deepEqual({ ...both.summary, owners: byOwner(both.summary.owners) }, { ...summary, owners: byOwner(summary.owners) });
    assert.deepEqual(both.rows.map(row => row.planId).sort(), rows.map(row => row.planId).sort());
    assert.deepEqual(both.rows.find(row => row.planId === 'p-c') || null, rows.find(row => row.planId === 'p-c') || null);
  }
  const limited = await late.lateInstalmentFigures(pool, { tenantId: T, today: TODAY, limit: 1 });
  assert.deepEqual(limited.rows.map(row => row.planId), ['p-a'], 'the oldest first, and only as many as asked');
  assert.equal(limited.summary.count, 3, 'the counts cover every late plan, not the listed ones');
});
