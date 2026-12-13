'use strict';
/**
 * 13 Dec 2026, the owner: «صح تتخصم الشهر اللي بعده». A booking that earned a bonus in a month whose bonus was approved, and is handed back afterwards, takes
 * what it added back out of the next bonus (lib/bonusClawbacks.js):
 *
 *   rep A      first target 10. September: c3 × 3 + c2 = 11 bookings → 1,000, approved. On 5 October a1's c3 (3 bookings) is refunded whole: without it September
 *              is 8, under the first target, so it added the whole 1,000. October: c3 × 5 = 15 → 1,500, less 1,000 → 500.
 *   once       October approved, November does not take it again.
 *   desk C     a rotation with the course page's 150 in September, approved, refunded in October: October takes 150 off what it has, and what it cannot cover
 *              waits for November.
 *   a part     a booking refunded in part keeps its bonus.
 *
 * Real MariaDB, the real calculation. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-bonus-clawback-it';
let pool; let bonuses;

let seq = 0;
async function pay({ client, course, amount, staff, date, expected, refundOf = null }) {
  const id = `pay-cb-${++seq}`;
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, currency, fx_rate_to_egp, amount_egp, payment_type, status, course_expected, date,
       payment_method, staff_id, refund_of_payment_id)
     VALUES (?, ?, ?, ?, ?, 'EGP', 1, ?, 'COURSE', 'paid', ?, ?, 'كاش', ?, ?)`,
    [id, T, client, course, amount, amount, expected ?? null, date, staff || null, refundOf]);
  return id;
}
const client = (id, rep, collector = null) => pool.query(
  "INSERT INTO subscribers (id, tenant_id, name, phone, branch, assigned_sales_id, assigned_cs_id) VALUES (?, ?, ?, ?, 'ONLINE_EGYPT', ?, ?)",
  [id, T, `عميل ${id}`, `10170${String(++seq).padStart(5, '0')}`, rep, collector]);
const staff = (id, role, scheme, extra = {}) => pool.query(
  `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at, bonus_scheme, booking_first_target, collection_levels_json)
   VALUES (?, ?, ?, ?, ?, ?, 1, '2025-01-01', ?, ?, ?)`,
  [id, T, `موظف ${id}`, `${id}@cb.test`, `10160${String(++seq).padStart(5, '0')}`, role, scheme, extra.firstTarget ?? null, extra.levels ? JSON.stringify(extra.levels) : null]);
const approve = (year, month) => pool.query("UPDATE employee_bonuses SET status='APPROVED' WHERE tenant_id=? AND for_year=? AND for_month=?", [T, year, month]);
const employee = (result, id) => result.employees.find(row => row.staffId === id);

async function clean() {
  for (const table of ['employee_bonuses', 'payments', 'client_item_money', 'subscribers', 'courses', 'staff', 'tenant_settings']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  }
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  bonuses = require('../../lib/monthlyBonuses');
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'Clawback IT', 'active')", [T, T]);
  const seeded = fs.readFileSync(path.join(__dirname, '..', '..', 'migrations', '381_v26_bonus_plan.sql'), 'utf8').match(/'bonus_plan', '(\{.*\})', 0/)[1];
  // One ladder for the month (the rounds are another test's), so the figures are the month's.
  await require('../../lib/tenantSettings').setTenantSetting('bonus_plan', { ...JSON.parse(seeded), salesPeriod: 'MONTH' }, { tenantId: T });
  for (const [id, price, bonusesJson] of [['c1', 3000, null], ['c2', 7000, JSON.stringify({ service: { type: 'fixed', value: 150 } })], ['c3', 12000, null]]) {
    await pool.query(
      `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp, booking_bonuses_json)
       VALUES (?, ?, ?, '', '', '', '', 'GENERAL', 'RECORDED', ?, ?)`, [id, T, `كورس ${id}`, price, bonusesJson]);
  }
  await staff('rep-a', 'SALES', 'SALES_BOOKINGS', { firstTarget: 10 });
  await staff('desk-c', 'RECEPTION_DAQQI', 'COLLECTION_BOOKINGS', { levels: [{ from: 0, kind: 'percent', value: 1 }] });

  // September: rep A's 11 bookings; a5 (c2) will be refunded in part.
  for (const [id, course] of [['a1', 'c3'], ['a2', 'c3'], ['a3', 'c3'], ['a5', 'c2']]) {
    await client(id, 'rep-a');
    await pay({ client: id, course, amount: 1000, staff: 'rep-a', expected: { c2: 7000, c3: 12000 }[course], date: '2026-09-10 12:00:00' });
  }
  // The desk's rotation: c-1 booked c1 in August, the desk records her c2 in September (150 on the course page).
  await client('c-1', 'rep-a');
  await pay({ client: 'c-1', course: 'c1', amount: 3000, staff: 'rep-a', expected: 3000, date: '2026-08-15 12:00:00' });
  await pay({ client: 'c-1', course: 'c2', amount: 1000, staff: 'desk-c', expected: 7000, date: '2026-09-12 12:00:00' });
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('September is worked out and approved as before: rep A 11 bookings → 1,000; the desk 150 + 1% of 1,000', { skip }, async () => {
  const september = await bonuses.saveMonthlyBonuses(pool, { tenantId: T, year: 2026, month: 9 });
  assert.equal(employee(september, 'rep-a').ladder.bookings, 11);
  assert.equal(employee(september, 'rep-a').total, 1000);
  assert.equal(employee(september, 'desk-c').total, 160);
  assert.deepEqual(employee(september, 'rep-a').clawbacks, []);
  await approve(2026, 9);
});

test('a booking handed back in October takes what it added to September out of October\'s bonus', { skip }, async () => {
  const [[a1]] = await pool.query("SELECT id FROM payments WHERE tenant_id=? AND subscriber_id='a1'", [T]);
  await pay({ client: 'a1', course: 'c3', amount: -1000, staff: 'rep-a', date: '2026-10-05 12:00:00', refundOf: a1.id });
  // a5's c2 is refunded in part: something is left on it, so its bonus stays.
  const [[a5]] = await pool.query("SELECT id FROM payments WHERE tenant_id=? AND subscriber_id='a5'", [T]);
  await pay({ client: 'a5', course: 'c2', amount: -400, staff: 'rep-a', date: '2026-10-06 12:00:00', refundOf: a5.id });
  for (const id of ['o1', 'o2', 'o3', 'o4', 'o5']) {
    await client(id, 'rep-a');
    await pay({ client: id, course: 'c3', amount: 1000, staff: 'rep-a', expected: 12000, date: '2026-10-15 12:00:00' });
  }
  const october = await bonuses.saveMonthlyBonuses(pool, { tenantId: T, year: 2026, month: 10 });
  const rep = employee(october, 'rep-a');
  assert.equal(rep.computedTotal, 1500, 'October\'s own 15 bookings');
  assert.deepEqual(rep.clawbacks.map(item => [item.paymentId, item.fromMonth, item.amount, item.taken]), [[a1.id, 9, 1000, 1000]], 'only a1, handed back whole');
  assert.equal(rep.total, 500);
  assert.match(rep.summary, /خصم حجز اتسترد/);
  const [[saved]] = await pool.query("SELECT amount, calc_json FROM employee_bonuses WHERE tenant_id=? AND staff_id='rep-a' AND for_year=2026 AND for_month=10", [T]);
  assert.equal(Number(saved.amount), 500);
  assert.equal(JSON.parse(saved.calc_json).clawbacks[0].taken, 1000, 'what was taken is on record');
  // Worked out again before approval, it replaces itself and takes the same once.
  const again = await bonuses.saveMonthlyBonuses(pool, { tenantId: T, year: 2026, month: 10 });
  assert.equal(employee(again, 'rep-a').total, 500);
});

test('the desk\'s course-page bonus is taken back, and what October cannot cover waits for November', { skip }, async () => {
  const [[rotation]] = await pool.query("SELECT id FROM payments WHERE tenant_id=? AND subscriber_id='c-1' AND course_id='c2'", [T]);
  await pay({ client: 'c-1', course: 'c2', amount: -1000, staff: 'desk-c', date: '2026-10-20 12:00:00', refundOf: rotation.id });
  // October: the desk collected 2,000 of instalments (1% → 20) and handed 1,000 back (−10): 10 to take 150 from.
  await pay({ client: 'c-1', course: 'c1', amount: 2000, staff: 'desk-c', expected: 3000, date: '2026-10-21 12:00:00' });
  const october = await bonuses.saveMonthlyBonuses(pool, { tenantId: T, year: 2026, month: 10 });
  const desk = employee(october, 'desk-c');
  assert.equal(desk.computedTotal, 10);
  assert.deepEqual(desk.clawbacks.map(item => [item.amount, item.taken]), [[150, 10]]);
  assert.equal(desk.total, 0);
  assert.match(desk.summary, /فاضل 140 على الشهر الجاي/);
  await approve(2026, 10);

  // November: rep A has nothing more to give back; the desk owes the 140 left.
  await pay({ client: 'c-1', course: 'c1', amount: 50000, staff: 'desk-c', expected: 3000, date: '2026-11-03 12:00:00' });
  const november = await bonuses.computeMonthlyBonuses(pool, { tenantId: T, year: 2026, month: 11 });
  assert.deepEqual(employee(november, 'rep-a').clawbacks, [], 'September\'s booking was taken back once, in October');
  const deskNov = employee(november, 'desk-c');
  assert.deepEqual(deskNov.clawbacks.map(item => [item.amount, item.taken]), [[140, 140]]);
  assert.equal(deskNov.total, money(deskNov.computedTotal - 140));
});

function money(value) { return Math.round(value * 100) / 100; }
