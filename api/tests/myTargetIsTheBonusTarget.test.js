'use strict';

// «بيظهر مفيش تارجيت ازاي واحنا محددين تارجيت روند كل ١٥ للسيلز وتارجيت شهري للتحصيل؟» and «هدف الشهر … هيتاخد من نفس المصدر بتاع
// «إحصائياتي» عشان الرقمين يبقوا واحد في الصفحتين» (owner, 8 Dec 2026). The target is the one the bonus is paid on, and both pages read it from one place.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const bonuses = require('../lib/monthlyBonuses');
const plan = { bookingLadder: [{ bookings: 20, amount: 1000 }, { bookings: 25, amount: 1500 }, { bookings: 30, amount: 2500 }], extraPerBooking: [] };
const months = {
  '2026-12': {
    plan, from: '2026-12-01', to: '2026-12-31',
    employees: [
      { staffId: 'st-sales', scheme: 'SALES_BOOKINGS', ladder: { firstTarget: 20, bookings: 14, rounds: [
        { round: 1, label: '1–15', from: '2026-12-01', to: '2026-12-15', bookings: 12, amount: 0 },
        { round: 2, label: '16–31', from: '2026-12-16', to: '2026-12-31', bookings: 2, amount: 0 },
      ] } },
      { staffId: 'st-coll', scheme: 'COLLECTION', collection: { collected: 91000, amount: 0, levels: [
        { from: 130000, kind: 'fixed', value: 1000 }, { from: 160000, kind: 'fixed', value: 2000 },
      ] } },
      { staffId: 'st-none', scheme: 'NONE' },
    ],
  },
  '2026-11': {
    plan, from: '2026-11-01', to: '2026-11-30',
    employees: [{ staffId: 'st-sales', scheme: 'SALES_BOOKINGS', ladder: { firstTarget: 20, bookings: 45, rounds: [
      { round: 1, label: '1–15', from: '2026-11-01', to: '2026-11-15', bookings: 21, amount: 1000 },
      { round: 2, label: '16–30', from: '2026-11-16', to: '2026-11-30', bookings: 24, amount: 1000 },
    ] } }],
  },
};
bonuses.computeMonthlyBonuses = async (_db, { year, month }) => months[`${year}-${String(month).padStart(2, '0')}`];
const { myTargetOf, periodOf } = require('../lib/myTarget');
const noWaiting = { query: async () => [[{ waiting: 0, waiting_egp: 0, refused: 0 }]] };

test('a period says what is done, what is left, what a day needs, and the milestone reached', () => {
  const period = periodOf({ label: 'روند 1', from: '2026-12-01', to: '2026-12-15', target: 20, achieved: 12, bonus: 0, bonusAtTarget: 1000, today: '2026-12-09' });
  assert.equal(period.state, 'current');
  assert.equal(period.pct, 60);
  assert.equal(period.milestone, 50);
  assert.equal(period.remaining, 8);
  assert.equal(period.daysLeft, 7, 'the 9th to the 15th, today included');
  assert.equal(period.perDay, 1.14);
  assert.equal(periodOf({ label: 'x', from: '2026-12-01', to: '2026-12-15', target: 20, achieved: 16, bonus: 0, bonusAtTarget: 0, today: '2026-12-09' }).milestone, 80);
  assert.equal(periodOf({ label: 'x', from: '2026-12-01', to: '2026-12-15', target: 20, achieved: 21, bonus: 0, bonusAtTarget: 0, today: '2026-12-20' }).state, 'done');
});

test('a sales rep is measured by round against their first target, with last month\'s rounds beside it', async () => {
  const target = await myTargetOf({ tenantId: 't', staffId: 'st-sales', today: '2026-12-09' }, noWaiting);
  assert.equal(target.hasTarget, true);
  assert.equal(target.unit, 'bookings');
  assert.deepEqual(target.periods.map(period => [period.from, period.target, period.achieved, period.state]), [
    ['2026-12-01', 20, 12, 'current'], ['2026-12-16', 20, 2, 'upcoming'],
  ]);
  assert.equal(target.current.from, '2026-12-01');
  assert.equal(target.current.bonusAtTarget, 1000, 'what reaching the target pays');
  assert.deepEqual(target.previous.map(period => [period.achieved, period.pct, period.bonus]), [[21, 105, 1000], [24, 120, 1000]]);
  assert.deepEqual(target.next, { at: 20, left: 8, bonus: 1000 });
});

test('a collector is measured by the month against their first level, in pounds', async () => {
  const target = await myTargetOf({ tenantId: 't', staffId: 'st-coll', today: '2026-12-09' }, noWaiting);
  assert.equal(target.unit, 'egp');
  assert.equal(target.current.target, 130000);
  assert.equal(target.current.achieved, 91000);
  assert.equal(target.current.pct, 70);
  assert.equal(target.current.milestone, 50);
  assert.deepEqual(target.next, { at: 130000, left: 39000, bonus: 1000 });
});

test('an employee on no bonus scheme has no target', async () => {
  assert.deepEqual(await myTargetOf({ tenantId: 't', staffId: 'st-none', today: '2026-12-09' }, {}), { hasTarget: false });
});

test('«إحصائياتي» and «أدائي» show the one card, and neither reads sales_targets', () => {
  const read = file => fs.readFileSync(path.join(__dirname, '../../admin', file), 'utf8');
  assert.match(read('pages/dashboard/my-profile/MyTargetCard.tsx'), /getMyTarget\(\)/);
  assert.match(read('pages/dashboard/tabs/staff-performance/MySalesPulse.tsx'), /<MyTargetCard \/>/);
  assert.match(read('pages/dashboard/my-profile/MyPerformanceSection.tsx'), /<MyTargetCard \/>/);
  assert.match(read('pages/dashboard/tabs/StaffPerformanceHubTab.tsx'), /<MyTargetCard \/>/);
  assert.doesNotMatch(read('pages/dashboard/my-profile/MyPerformanceSection.tsx'), /monthlyLeadsTarget/);
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '../lib/salesPulse.js'), 'utf8'), /sales_targets/);
});

// 9 Dec 2026, the staff: «عملاء بنسجلها مش بتتحسب في التارجيت» — a booking counts once its payment is confirmed; the card says what is still with the accounts desk.
test('the card says what is recorded and not counted yet: still with the accounts desk, or sent back', async () => {
  const asked = [];
  const db = { query: async (sql, params) => { asked.push({ sql, params }); return [[{ waiting: '3', waiting_egp: '4500.5', refused: '1' }]]; } };
  const rep = await myTargetOf({ tenantId: 't', staffId: 'st-sales', today: '2026-12-09' }, db);
  assert.deepEqual(rep.notCounted, { waiting: 3, waitingEgp: 4500.5, refused: 1 });
  // 10 Dec 2026, the owner's second ruling (lib/sellerPayments.js): a new booking is the client's rep's even when the Dokki desk typed it.
  assert.match(asked[0].sql, /AND \(p\.staff_id = \? OR s\.assigned_sales_id = \?\)/, 'a rep\'s booking: his own or his client\'s');
  assert.match(asked[0].sql, /NOT EXISTS \(SELECT 1 FROM payments q/, 'only a first payment on the item is a booking');
  assert.equal(asked[0].params.at(-1), 'st-sales');
  await myTargetOf({ tenantId: 't', staffId: 'st-coll', today: '2026-12-09' }, db);
  assert.match(asked[1].sql, /\(p\.staff_id = \? OR s\.assigned_cs_id = \?\)/, 'a collector\'s: what she recorded and her clients\' payments');
  assert.doesNotMatch(asked[1].sql, /assigned_sales_id/);
});
