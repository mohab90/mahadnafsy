'use strict';
/**
 * 9 Dec 2026, the owner (مدفوعاتي for sales and sales+collection): the page shows where the round starts and ends, filters on a round, puts beside each client how many bookings
 * the client counts as, and ends with the period's bookings and collected money — only what was accepted. Real MariaDB, over HTTP. Runs only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-salesround-it';
let pool; let app; let sales; let desk; let admin; let today;
const addDays = (day, by) => new Date(Date.parse(`${day}T00:00:00Z`) + by * 86400000).toISOString().slice(0, 10);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  const { cairoToday } = require('../../lib/dates');
  const { setTenantSetting } = require('../../lib/tenantSettings');
  today = cairoToday();
  await ensureTenant(pool, T);
  app = await startApp(pool);
  sales = await signInStaff(pool, app, { tenantId: T, id: 'st-sr-sales', role: 'SALES', name: 'سيلز الروند' });
  desk = await signInStaff(pool, app, { tenantId: T, id: 'st-sr-desk', role: 'SALES_COLLECTION', name: 'سيلز وتحصيل' });
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-sr-admin', role: 'ADMIN', name: 'المدير' });
  await setTenantSetting('bonus_plan', { salesPeriod: 'HALF_MONTH', bookingWeights: [{ min: 6000, minIncluded: true, weight: 2 }], fullPaymentExtra: [], bookingLadder: [{ bookings: 1, amount: 100 }] }, { tenantId: T });
  for (const [id, price] of [['co-sr-small', 3000], ['co-sr-big', 7000]]) {
    await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES (?, ?, ?, '', '', '', '', 'GENERAL', 'RECORDED', ?)", [id, T, id, price]);
  }
  const client = (id, seller) => pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, assigned_sales_id, created_at)
     VALUES (?, ?, ?, ?, ?, 'ONLINE_EGYPT', 'branch-online-egypt', 1, ?, UTC_TIMESTAMP())`, [id, T, `عميل ${id}`, `0105550${id.slice(-4)}`, `${id}@example.test`, seller]);
  await client('sub-sr-1001', 'st-sr-sales'); await client('sub-sr-1002', 'st-sr-sales'); await client('sub-sr-1003', 'st-sr-sales'); await client('sub-sr-1004', 'st-sr-desk');
  // Each payment recorded by the client's seller: a seller's page is what he recorded himself (10 Dec 2026, lib/sellerPayments.js).
  const pay = (id, sub, course, amount, status, expected) => pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, amount_egp, currency, payment_type, payment_method, status, course_expected, \`date\`, created_at, staff_id)
     VALUES (?, ?, ?, ?, ?, ?, 'EGP', 'COURSE', 'cash', ?, ?, UTC_TIMESTAMP(), UTC_TIMESTAMP(), ?)`, [id, T, sub, course, amount, amount, status, expected, sub === 'sub-sr-1004' ? 'st-sr-desk' : 'st-sr-sales']);
  await pool.query("INSERT INTO enrollments (id, tenant_id, subscriber_id, course_id, status, enrolled_at) VALUES ('en-sr-1', ?, 'sub-sr-1001', 'co-sr-small', 'active', UTC_TIMESTAMP()), ('en-sr-2', ?, 'sub-sr-1002', 'co-sr-big', 'active', UTC_TIMESTAMP())", [T, T]).catch(() => {});
  await pay('pay-sr-1', 'sub-sr-1001', 'co-sr-small', 3000, 'paid', 3000);
  await pay('pay-sr-2', 'sub-sr-1002', 'co-sr-big', 4000, 'paid', 7000);
  await pay('pay-sr-3', 'sub-sr-1002', 'co-sr-big', 1000, 'paid', 7000);
  await pay('pay-sr-4', 'sub-sr-1003', 'co-sr-small', 3000, 'pending', 3000);
  await pay('pay-sr-5', 'sub-sr-1004', 'co-sr-small', 1500, 'paid', 3000);
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

const week = () => `from=${addDays(today, -1)}&to=${addDays(today, 1)}`;

test('the page says where the round starts and ends, and offers the rounds and months around it', { skip }, async () => {
  const answer = await app.call('GET', '/api/staff/payments?rounds=1&limit=1', { session: sales });
  assert.equal(answer.status, 200, answer.text);
  const { rounds } = answer.body;
  assert.equal(rounds.halfMonth, true);
  assert.equal(rounds.splitDay, 16);
  const presets = rounds.presets;
  assert.ok(presets.round.from <= today && today <= presets.round.to, 'today is inside this round');
  assert.ok(presets.round.from.endsWith('-01') || presets.round.from.endsWith('-16'), presets.round.from);
  assert.ok(presets.round.to.endsWith('-15') || /-(28|29|30|31)$/.test(presets.round.to), presets.round.to);
  assert.ok(presets.prevRound.to < presets.round.from && presets.nextRound.from > presets.round.to, 'the round before ends before, the one after starts after');
  assert.ok(presets.prevMonth.to < presets.month.from && presets.nextMonth.from > presets.month.to);
  assert.equal(presets.today.from, today);
  assert.equal(presets.yesterday.from, addDays(today, -1));
});

test('beside each client the bookings it counts as; the second payment on a course is no new booking; a payment not accepted is not counted', { skip }, async () => {
  const answer = await app.call('GET', `/api/staff/payments?${week()}&weights=1&limit=100`, { session: sales });
  assert.equal(answer.status, 200, answer.text);
  const byId = new Map(answer.body.rows.map(row => [row.id, row]));
  assert.equal(byId.get('pay-sr-1').bookingWeight, 1, 'a 3,000 course counts as one booking');
  assert.equal(byId.get('pay-sr-2').bookingWeight, 2, 'a 7,000 course counts as two');
  // 10 Dec 2026, the owner: «أي قسط للعملاء ميظهرش للسيلز» — the second payment on a course is an instalment: not on a seller's page even when he typed it.
  assert.ok(!byId.has('pay-sr-3'), 'the instalment after the first payment is not on the seller\'s page');
  assert.equal(byId.get('pay-sr-4').bookingWeight ?? null, null, 'a payment still waiting is not a booking');
  assert.equal(answer.body.totals.bookings, 3);
  assert.equal(answer.body.totals.collectedEgp, 7000, 'collected: only the accepted bookings (3000 + 4000), never the instalment or the waiting 3000');
});

test('another seller\'s clients are not on this seller\'s page or in its totals; a sales+collection desk sees its own', { skip }, async () => {
  const mine = await app.call('GET', `/api/staff/payments?${week()}&weights=1&limit=100`, { session: sales });
  assert.ok(!mine.body.rows.some(row => row.id === 'pay-sr-5'));
  const theirs = await app.call('GET', `/api/staff/payments?${week()}&weights=1&limit=100`, { session: desk });
  assert.equal(theirs.status, 200, theirs.text);
  assert.deepEqual(theirs.body.rows.map(row => row.id), ['pay-sr-5']);
  assert.equal(theirs.body.totals.bookings, 1);
  assert.equal(theirs.body.totals.collectedEgp, 1500);
});

test('every period is a filter: a day nobody paid on has no bookings and no money; «all» gives the money and no bookings figure', { skip }, async () => {
  const empty = await app.call('GET', `/api/staff/payments?from=${addDays(today, -40)}&to=${addDays(today, -30)}&weights=1&limit=100`, { session: sales });
  assert.deepEqual(empty.body.rows, []);
  assert.equal(empty.body.totals.bookings, 0);
  assert.equal(empty.body.totals.collectedEgp, 0);
  const all = await app.call('GET', '/api/staff/payments?weights=1&limit=100', { session: sales });
  assert.equal(all.body.totals.bookings, null);
  assert.equal(all.body.totals.collectedEgp, 7000);
});

test('the owner changing one booking\'s weight is the weight the page shows (one rule with the bonus screen)', { skip }, async () => {
  await pool.query(
    "INSERT INTO bonus_adjustments (id, tenant_id, for_year, for_month, kind, payment_id, weight, reason, created_by) VALUES ('adj-sr-1', ?, ?, ?, 'WEIGHT_BOOKING', 'pay-sr-1', 1.5, 'نص حجز', 'المدير')", [T, Number(today.slice(0, 4)), Number(today.slice(5, 7))])
    .catch(error => { throw new Error(`adjustment insert: ${error.message}`); });
  const answer = await app.call('GET', `/api/staff/payments?${week()}&weights=1&limit=100`, { session: sales });
  assert.equal(new Map(answer.body.rows.map(row => [row.id, row])).get('pay-sr-1').bookingWeight, 1.5);
  assert.equal(answer.body.totals.bookings, 3.5);
});

// 10 Dec 2026, the owner: «ليه قسط العميل بيظهر في تارجيت السيلز ؟؟؟ السيلز بيظهر الدفعات اللى هو رفعها فقط فقط». Live, 7 Dec: a 1,000 instalment the collection desk
// recorded on a seller's client — the client's first payment in the system — was on the seller's page and counted as his booking.
test('an instalment the collection desk recorded on the seller\'s client is not on his page, in his money or in his bookings', { skip }, async () => {
  const collector = await signInStaff(pool, app, { tenantId: T, id: 'st-sr-coll', role: 'COLLECTION', name: 'تحصيل' });
  await pool.query(`INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, assigned_sales_id, assigned_cs_id, created_at)
     VALUES ('sub-sr-1005', ?, 'عميل قديم', '01055501005', 'sub-sr-1005@example.test', 'ONLINE_EGYPT', 'branch-online-egypt', 1, 'st-sr-sales', 'st-sr-coll', UTC_TIMESTAMP())`, [T]);
  // The client booked two months ago: today's payment is an instalment.
  await pool.query(`INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, amount_egp, currency, payment_type, payment_method, status, \`date\`, created_at, staff_id)
     VALUES ('pay-sr-6a', ?, 'sub-sr-1005', 'co-sr-small', 2000, 2000, 'EGP', 'COURSE', 'cash', 'paid', UTC_TIMESTAMP() - INTERVAL 60 DAY, UTC_TIMESTAMP() - INTERVAL 60 DAY, 'st-sr-sales')`, [T]);
  await pool.query(`INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, amount_egp, currency, payment_type, payment_method, status, is_installment, \`date\`, created_at, staff_id)
     VALUES ('pay-sr-6', ?, 'sub-sr-1005', 'co-sr-small', 1000, 1000, 'EGP', 'COURSE', 'cash', 'paid', 1, UTC_TIMESTAMP(), UTC_TIMESTAMP(), 'st-sr-coll')`, [T]);
  const answer = await app.call('GET', `/api/staff/payments?${week()}&weights=1&summary=1&limit=100`, { session: sales });
  assert.equal(answer.status, 200, answer.text);
  assert.ok(!answer.body.rows.some(row => row.id === 'pay-sr-6'), 'not on the seller\'s list');
  assert.equal(answer.body.totals.collectedEgp, 7000, 'not in his collected money');
  assert.equal(answer.body.totals.bookings, 3.5, 'not one of his bookings');
  assert.equal(answer.body.summary.month, 7000, 'not in the month card');
  await pool.query("UPDATE staff SET bonus_scheme='SALES_BOOKINGS' WHERE tenant_id=? AND id='st-sr-sales'", [T]);
  const target = await app.call('GET', '/api/staff/my-target', { session: sales });
  assert.equal(target.status, 200, target.text);
  const counted = (target.body.periods || []).reduce((sum, period) => sum + Number(period.achieved || 0), 0);
  assert.equal(counted, 3.5, 'the target card counts his own bookings only');
  const theirs = await app.call('GET', `/api/staff/payments?${week()}&weights=1&limit=100`, { session: collector });
  assert.ok(theirs.body.rows.some(row => row.id === 'pay-sr-6'), 'it is the collection desk\'s');
});

// «الفلاتر اللي عملناها مش شغاله ولا بتغير حاجة»: every filter changes the rows and the figures of the period.
test('the status filter and the search change the list and the totals, not the list alone', { skip }, async () => {
  const pending = await app.call('GET', `/api/staff/payments?${week()}&weights=1&status=pending&limit=100`, { session: sales });
  assert.deepEqual(pending.body.rows.map(row => row.id), ['pay-sr-4']);
  assert.equal(pending.body.totals.listed, 1);
  assert.equal(pending.body.totals.pendingEgp, 3000);
  assert.equal(pending.body.totals.collectedEgp, 0, 'the waiting payment is not collected');
  assert.equal(pending.body.totals.bookings, null, 'no bookings under the waiting filter');
  const searched = await app.call('GET', `/api/staff/payments?${week()}&weights=1&q=sub-sr-1001&limit=100`, { session: sales });
  const named = await app.call('GET', `/api/staff/payments?${week()}&weights=1&q=${encodeURIComponent('عميل sub-sr-1001')}&limit=100`, { session: sales });
  assert.deepEqual(named.body.rows.map(row => row.id), ['pay-sr-1']);
  assert.equal(named.body.totals.collectedEgp, 3000);
  assert.equal(searched.status, 200);
  const all = await app.call('GET', `/api/staff/payments?${week()}&weights=1&limit=100`, { session: sales });
  assert.equal(all.body.totals.listed, 3, 'his three bookings, never the instalment');
  assert.equal(all.body.totals.pending, 1);
});

// 10 Dec 2026, the owner: «لازم يبقي في تقفيله لكل روند او الشهر للتحصيل ... يحسب كل روند كام حجز وفلوس كام ... ويبقي في الفلتر الروند قبل السابقه».
test('the closing of this round and the two before says the money and the bookings by kind, and the kind filters the list', { skip }, async () => {
  const answer = await app.call('GET', '/api/staff/payments?closings=1&limit=1', { session: sales });
  assert.equal(answer.status, 200, answer.text);
  const { closings, rounds } = answer.body;
  assert.deepEqual(closings.map(c => c.key), ['current', 'prev', 'prevPrev']);
  assert.ok(rounds.presets.prevPrevRound.to < rounds.presets.prevRound.from, 'the round before the previous one ends before it');
  const now = closings[0];
  assert.equal(now.unit, 'round');
  assert.equal(now.totalEgp, 7000, 'the paid bookings of the round: 3000 + 4000 (the instalment of 1000 goes to collection)');
  assert.equal(now.byKind.new.n, 2);
  assert.equal(now.bookings, 3.5, 'bookings as the bonus counts them: 1 + 2 (the big course) + 0.5 (paid in full)');
  assert.equal(closings[1].totalEgp, 0);
  const listed = await app.call('GET', `/api/staff/payments?${week()}&kind=new&limit=100`, { session: sales });
  assert.equal(listed.status, 200, listed.text);
  assert.ok(listed.body.rows.length >= 2 && listed.body.rows.every(p => p.kind === 'new'), JSON.stringify(listed.body.rows.map(p => p.kind)));
  const none = await app.call('GET', `/api/staff/payments?${week()}&kind=card&limit=100`, { session: sales });
  assert.equal(none.body.rows.length, 0);
});
