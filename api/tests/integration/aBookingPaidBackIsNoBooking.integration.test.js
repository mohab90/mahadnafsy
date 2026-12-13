'use strict';
/**
 * QA item 36: a refund is a row of its own, negative (lib/refunds.js), and the month's bookings read only the first positive payment, so a booking
 * paid back in full still counted towards the rep's bonus (9,000 paid on the 3rd, refunded on the 5th). A booking with nothing left on it by the end
 * of the month is no booking; a part refund, or a refund after the month has ended, leaves it as it was. Runs only with DB_* (or TEST_DB_*).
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
const T = 'tenant-bonus-refund-it';
let pool; let bonuses;

let seq = 0;
async function pay({ client, amount, date, refundOf = null }) {
  const id = `pay-br-${++seq}`;
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, currency, fx_rate_to_egp, amount_egp, payment_type, status, course_expected, date,
       payment_method, staff_id, is_installment, source, refund_of_payment_id)
     VALUES (?, ?, ?, 'c3', ?, 'EGP', 1, ?, 'COURSE', 'paid', 12000, ?, 'كاش', 'rep-r', 0, ?, ?)`,
    [id, T, client, amount, amount, date, refundOf ? 'refund' : null, refundOf]);
  return id;
}
const day = (month, d) => `2026-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')} 12:00:00`;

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
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'Bonus refund IT', 'active')", [T, T]);
  const seeded = fs.readFileSync(path.join(__dirname, '..', '..', 'migrations', '381_v26_bonus_plan.sql'), 'utf8').match(/'bonus_plan', '(\{.*\})', 0/)[1];
  await require('../../lib/tenantSettings').setTenantSetting('bonus_plan', JSON.parse(seeded), { tenantId: T });
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp)
     VALUES ('c3', ?, 'كورس c3', '', '', '', '', 'GENERAL', 'RECORDED', 12000)`, [T]);
  await pool.query(
    `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at, bonus_scheme, booking_first_target)
     VALUES ('rep-r', ?, 'سيلز', 'rep-r@br.test', '1018099001', 'SALES', 1, '2025-01-01', 'SALES_BOOKINGS', 10)`, [T]);
  for (const id of ['r1', 'r2', 'r3', 'r4']) {
    await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, assigned_sales_id) VALUES (?, ?, ?, ?, 'ONLINE_EGYPT', 'rep-r')",
      [id, T, `عميل ${id}`, `10190${String(++seq).padStart(5, '0')}`]);
  }
  // r1: 9,000 on the 3rd, all of it back on the 5th.
  await pay({ client: 'r1', amount: -9000, date: day(11, 5), refundOf: await pay({ client: 'r1', amount: 9000, date: day(11, 3) }) });
  // r2: 2,000, 1,000 of it back.
  await pay({ client: 'r2', amount: -1000, date: day(11, 12), refundOf: await pay({ client: 'r2', amount: 2000, date: day(11, 10) }) });
  // r3: 2,000 on the 20th, paid back on 2 December, after November ended.
  await pay({ client: 'r3', amount: -2000, date: day(12, 2), refundOf: await pay({ client: 'r3', amount: 2000, date: day(11, 20) }) });
  // r4: paid back in full, then paid again later in the month.
  await pay({ client: 'r4', amount: -2000, date: day(11, 16), refundOf: await pay({ client: 'r4', amount: 2000, date: day(11, 15) }) });
  await pay({ client: 'r4', amount: 2000, date: day(11, 25) });
});
after(async () => { if (!ENABLED) return; await clean(); await pool.end(); });

const repOf = result => result.employees.find(item => item.staffId === 'rep-r');

test('a booking paid back in full by the end of the month is not counted; a part refund or a later one is', { skip }, async () => {
  const november = repOf(await bonuses.computeMonthlyBonuses(pool, { tenantId: T, year: 2026, month: 11 }));
  assert.deepEqual(november.bookings.map(item => item.clientId).sort(), ['r2', 'r3', 'r4']);
});
