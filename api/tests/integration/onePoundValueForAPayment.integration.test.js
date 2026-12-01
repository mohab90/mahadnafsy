'use strict';
/**
 * 1 Dec 2026, the owner: one conversion to pounds in the whole system — the pounds frozen on the payment, else a pound payment's own amount, else the tenant's rate; a foreign
 * amount with no rate is never pounds and is counted as not converted. Dokki's roster read 100 riyals as 100 pounds. Real MariaDB. Runs only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-egp-it'; const BARE = 'tenant-egp-norate';
let pool;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  const { ensureTenant } = require('./support/http');
  for (const tenant of [T, BARE]) await ensureTenant(pool, tenant);
  await require('../../lib/tenantSettings').setTenantSetting('content', { 'exchange.sar_to_egp': '13.5', 'exchange.usd_to_egp': '50' }, { tenantId: T, actorId: 'it' });
  let no = 899000;
  for (const tenant of [T, BARE]) {
    await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES (?, ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 5000)", [`co-${tenant}`, tenant]);
    await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id, is_active, created_at) VALUES (?, ?, 'عميل', ?, 'DAQQI', 'branch-daqqi', 1, NOW())", [`sub-${tenant}`, tenant, `010666${no}`]);
    for (const [id, amount, currency, frozen] of [['frozen', 100, 'SAR', 1300], ['pound', 200, 'EGP', null], ['rate', 10, 'SAR', null]]) {
      await pool.query(
        `INSERT INTO payments (id, tenant_id, subscriber_id, course_id, date, payment_no, amount, currency, amount_egp, payment_type, payment_method, status, branch, branch_id)
         VALUES (?, ?, ?, ?, NOW(), ?, ?, ?, ?, 'COURSE', 'خزنة', 'paid', 'DAQQI', 'branch-daqqi')`, [`${id}-${tenant}`, tenant, `sub-${tenant}`, `co-${tenant}`, no++, amount, currency, frozen]);
    }
    await pool.query("INSERT INTO daqqi_rounds (id, tenant_id, course_id, code, status, start_date, instructor_name, reception_name, day_of_week, time_slot, branch, room) VALUES (?, ?, ?, ?, 'ACTIVE', '2026-12-10', 'د', 'ر', 'SATURDAY', 'EVENING', 'DAQQI', '1')", [`rd-${tenant}`, tenant, `co-${tenant}`, `R-${tenant}`]);
    await pool.query("INSERT INTO daqqi_attendees (round_id, tenant_id, subscriber_id, name, phone, booked_at) VALUES (?, ?, ?, 'عميل', '', NOW())", [`rd-${tenant}`, tenant, `sub-${tenant}`]);
  }
});
after(async () => { if (ENABLED) await pool.end().catch(() => {}); });

for (const [tenant, egp, unconverted] of [[T, 1635, 0], [BARE, 1500, 1]]) {
  test(`${tenant}: every reading of the same payments is ${egp} pounds, ${unconverted} not converted`, { skip }, async () => {
    const { paymentEgpSql, unconvertedSql } = require('../../lib/paymentEgp');
    const [[row]] = await pool.query(`SELECT SUM(${paymentEgpSql('p')}) AS egp, SUM(${unconvertedSql('p')}) AS n FROM payments p WHERE p.tenant_id = ?`, [tenant]);
    assert.deepEqual([Number(row.egp), Number(row.n)], [egp, unconverted]);
    const { getDaqqiAttendees } = require('../../lib/daqqiAttendees');
    const [seat] = await getDaqqiAttendees(pool, tenant, [`rd-${tenant}`]);
    assert.equal(Number(seat.amount_paid), egp, 'the Dokki roster');
    const { weeklyMoney } = require('../../lib/weeklySummary');
    const today = require('../../lib/dates').cairoToday();
    const week = await weeklyMoney(pool, { tenantId: tenant, today: require('../../lib/dates').addDaysToDateOnly(today, 1) });
    assert.deepEqual([week.totalEgp, week.unconverted], [egp, unconverted], 'the weekly e-mail');
    const month = await require('../../lib/branchBooks').branchMonthSummary(tenant, 'DAQQI');
    assert.equal(month.received.total, egp, 'the branch books');
    const board = await require('../../lib/overviewBoard').buildOverviewBoard(tenant, { today, canSeeMonitor: false, canSeePresence: false });
    assert.equal(board.periods.today.courseMoney, egp, 'the overview board');
    const { loadMoneyCatalogue } = require('../../lib/clientMoneyItems');
    const { clientFacts } = require('../../lib/staffClientsView');
    const catalogue = await loadMoneyCatalogue(pool, tenant);
    const { loadPayments } = require('../../lib/clientView');
    const history = (await loadPayments(tenant, [`sub-${tenant}`], { staffName: 'none' }))[`sub-${tenant}`];
    const facts = clientFacts({ id: 'x', branch: 'DAQQI', paymentHistory: history, enrolledCourseIds: [], enrolledBundleIds: [] }, catalogue);
    assert.equal(facts.collected.reduce((sum, [, value]) => sum + value, 0), egp, 'the client list');
  });
}
