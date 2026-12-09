'use strict';
/**
 * 9 Dec 2026, the owner: «اي عميل مطالب بدفعه شهريه قيمتها ١٠٠٠ جنيه قسم كل المتبقي علي انه يدفع كل شهر ١٠٠٠ واي كورس قيمته اكتر من ٨٠٠٠ جنيه يبقي الشهر بتاعه ١٣٠٠».
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { autoSchedule, monthlyAmountFor, monthAfter, settingsOf, DEFAULTS } = require('../lib/installmentAuto');

test('1,000 a month, the last month takes the rest, from one month after the booking', () => {
  const plan = autoSchedule({ remaining: 4500, price: 6000, from: '2026-12-09' });
  assert.deepEqual(plan, [
    { amount: 1000, dueDate: '2027-01-09' }, { amount: 1000, dueDate: '2027-02-09' }, { amount: 1000, dueDate: '2027-03-09' },
    { amount: 1000, dueDate: '2027-04-09' }, { amount: 500, dueDate: '2027-05-09' }]);
});

test('a course above 8,000 pays 1,300 a month; exactly 8,000 is still 1,000', () => {
  assert.equal(monthlyAmountFor(8000), 1000);
  assert.equal(monthlyAmountFor(8001), 1300);
  const plan = autoSchedule({ remaining: 3000, price: 12000, from: '2026-12-09' });
  assert.deepEqual(plan.map(entry => entry.amount), [1300, 1300, 400]);
});

test('what is left under one month is one instalment; the plan always adds up to what is left', () => {
  assert.deepEqual(autoSchedule({ remaining: 250.5, price: 3000, from: '2026-12-09' }).map(entry => entry.amount), [250.5]);
  for (const remaining of [1, 999.99, 1000, 1000.01, 7777.77, 25000]) {
    const sum = autoSchedule({ remaining, price: 9000, from: '2026-12-09' }).reduce((all, entry) => all + Math.round(entry.amount * 100), 0);
    assert.equal(sum, Math.round(remaining * 100), String(remaining));
  }
  assert.deepEqual(autoSchedule({ remaining: 0, price: 3000, from: '2026-12-09' }), []);
});

test('a month with no such day keeps the instalment inside it', () => {
  assert.equal(monthAfter('2027-01-31', 1), '2027-02-28');
  assert.equal(monthAfter('2028-01-31', 1), '2028-02-29');
  assert.equal(monthAfter('2026-12-31', 2), '2027-02-28');
  assert.equal(monthAfter('2026-11-30', 3), '2027-02-28');
});

test('the owner can change the numbers or switch it off (tenant setting installment_auto); nothing else is a number of the code', () => {
  assert.deepEqual(settingsOf(undefined), DEFAULTS);
  assert.deepEqual(settingsOf({ monthly: 800, bigMonthly: 1000, bigAbove: 5000, enabled: false }), { enabled: false, monthly: 800, bigMonthly: 1000, bigAbove: 5000 });
  assert.equal(settingsOf({ monthly: 'x' }).monthly, 1000);
  assert.equal(autoSchedule({ remaining: 1600, price: 6000, from: '2026-12-09', settings: settingsOf({ monthly: 800, bigMonthly: 1000, bigAbove: 5000 }) }).map(entry => entry.amount).join(), '1000,600');
});
