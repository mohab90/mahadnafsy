'use strict';
/**
 * «تقارير وأداء التسويق» (25 Nov 2026; «نظرة عامة» of مركز التسويق before it, GET /api/admin/marketing/overview, 4 Nov 2026): lib/teamHubMarketing.js on a real
 * MariaDB — the sources ranked with their leads and conversions, the collected EGP money against the period before, a line per day, the leads nobody touched in
 * two days, and the marketing spend only for whoever reads the books. Runs only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-marketing-overview-it';
// The institute's day is Cairo's; the database session's CURDATE() is UTC's, which is still yesterday between 00:00 and 02:00 Cairo (the test failed in that window).
const { cairoToday, addDaysToDateOnly } = require('../../lib/dates');
let pool, hub;

async function clean() {
  for (const table of ['payments', 'leads', 'subscribers', 'expenses']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
}
before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  hub = require('../../lib/teamHub');
  await clean();
  await pool.query("INSERT INTO subscribers (id, tenant_id, client_code, name, phone, branch) VALUES ('mo-s1', ?, 'MO1', 'عميل', '1019300001', 'ONLINE_EGYPT')", [T]);
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, currency, fx_rate_to_egp, amount_egp, payment_type, status, date) VALUES
       ('mo-p1', ?, 'mo-s1', 1000, 'EGP', 1, 1000, 'COURSE', 'paid', ?),
       ('mo-p2', ?, 'mo-s1', 100, 'SAR', 14, 1400, 'COURSE', 'paid', ?),
       ('mo-p3', ?, 'mo-s1', 500, 'EGP', 1, 500, 'COURSE', 'pending', ?),
       -- a payment made at 14:30 today, as the online and instalment writers store them (NOW()): a date-only upper bound stopped at midnight and lost it
       ('mo-p4', ?, 'mo-s1', 250, 'EGP', 1, 250, 'COURSE', 'paid', ?)`,
    [T, cairoToday(), T, addDaysToDateOnly(cairoToday(), -10), T, cairoToday(), T, `${cairoToday()} 14:30:00`]);
  await pool.query(
    `INSERT INTO leads (id, tenant_id, name, phone, source, status, branch, hidden, created_at) VALUES
       ('mo-l1', ?, 'ليد ١', '1019400001', 'facebook', 'new', 'ONLINE_EGYPT', 0, NOW()),
       ('mo-l2', ?, 'ليد ٢', '1019400002', 'facebook', 'converted', 'ONLINE_EGYPT', 0, NOW()),
       ('mo-l3', ?, 'ليد ٣', '1019400003', 'instagram', 'new', 'ONLINE_EGYPT', 0, NOW() - INTERVAL 10 DAY),
       ('mo-l4', ?, 'مخفي', '1019400004', 'facebook', 'new', 'ONLINE_EGYPT', 1, NOW())`, [T, T, T, T]);
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

const week = () => ({ tenantId: T, from: addDaysToDateOnly(cairoToday(), -6), to: cairoToday(), today: cairoToday() });
const card = (page, key) => page.kpis.find(item => item.key === key);

test('7 days: the leads of this week by source and money against the week before, a line per day, and the leads nobody touched', { skip }, async () => {
  const page = await hub.buildTeamHub('marketing', week());
  assert.equal(page.rowLabel, 'المصدر');
  assert.equal(card(page, 'leads').value, 2, 'the two visible leads of this week; the hidden one and the one of ten days ago are outside');
  assert.equal(card(page, 'converted').value, 1);
  assert.equal(card(page, 'conversion').value, 50);
  assert.equal(card(page, 'revenue').value, 1250, 'the paid 1,000 of today and the 250 paid at 14:30; the pending 500 and the 10-day-old payment are outside');
  assert.equal(card(page, 'revenue').change, -11, '1,250 against the 1,400 of the week before');
  assert.equal(page.rows.length, 1, 'one source this week');
  assert.deepEqual([page.rows[0].leads, page.rows[0].converted, page.rows[0].conversion, page.rows[0].rank], [2, 1, 50, 1]);
  assert.equal(page.series.points.length, 7, 'one point per day of the range');
  assert.deepEqual([page.series.points.at(-1).value, page.series.points.at(-1).second], [2, 1]);
  assert.match(page.alerts.find(item => item.key === 'untouched').text, /^1 ليد/, 'the new lead of 10 days ago; the hidden one does not count');
});

test('the marketing spend and what a lead costs are for whoever reads the books', { skip }, async () => {
  assert.ok(card(await hub.buildTeamHub('marketing', week()), 'spend'), 'the owner sees it');
  const marketer = { tenantId: T, isSuperAdmin: false, staffRecord: { id: 'mk', role: 'support', permissions_json: JSON.stringify(['manage_channel_settings', 'view_leads']), data_scope: 'all' } };
  assert.equal(card(await hub.buildTeamHub('marketing', { ...week(), viewer: marketer }), 'spend'), undefined, 'a marketer without view_financial does not');
});

// 6 Dec 2026 (L8): «تكلفة الليد 1 ج» from 201 pounds of marketing expenses over 12,000 leads — the ads were not in the books.
test('a lead costing under five pounds says the ads are missing from the books, and an alert asks for them', { skip }, async () => {
  const spend = amount => pool.query("INSERT INTO expenses (id, tenant_id, description, amount, currency, amount_egp, category, date, box_method) VALUES (?, ?, 'إعلانات', ?, 'EGP', ?, 'MARKETING', NOW(), 'cash')", [`mo-e-${amount}`, T, amount, amount]);
  await spend(4);   // 2 pounds a lead
  const thin = await hub.buildTeamHub('marketing', week());
  assert.equal(card(thin, 'cpl').value, 2);
  assert.match(card(thin, 'cpl').sub, /ناقص/);
  assert.match(thin.alerts.find(item => item.key === 'spend-missing').text, /^مصروف التسويق المسجل في الفترة 4 ج بس لـ 2 ليد/);
  await spend(396); // 200 pounds a lead
  const real = await hub.buildTeamHub('marketing', week());
  assert.equal(card(real, 'cpl').value, 200);
  assert.equal(card(real, 'cpl').sub, null);
  assert.equal(real.alerts.find(item => item.key === 'spend-missing'), undefined);
});
