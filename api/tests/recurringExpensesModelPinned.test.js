'use strict';
/**
 * «المصروفات المتكررة» (RecurringExpensesTab.tsx) added up the institute's standing costs in the component, with no test. The sums are a model now
 * (tabs/recurring-expenses/recurringModel.ts): what a month costs by frequency, what is due in the next seven days (past the month's end too), the split by category.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { bundle } = require('./support/repo');

const m = bundle('admin/pages/dashboard/tabs/recurring-expenses/recurringModel.ts');
const skip = !m && 'admin dependencies are not installed here';
const item = (over = {}) => ({ id: 'i', title: 't', amount_egp: 1200, category: 'RENT', notes: null, frequency: 'monthly', day_of_month: 5, is_active: 1, last_run: null, created_at: '', ...over });

test('a month of standing costs: weekly 52 a year, quarterly 4, yearly 1; inactive ones cost nothing', { skip }, () => {
  const stats = m.recurringStats([
    item({ amount_egp: 1200 }), item({ frequency: 'weekly', amount_egp: 100 }), item({ frequency: 'quarterly', amount_egp: 3000 }),
    item({ frequency: 'yearly', amount_egp: 12000 }), item({ amount_egp: 99999, is_active: 0 }),
  ], 10, 30);
  assert.equal(Math.round(stats.monthlyTotal), Math.round(1200 + 5200 / 12 + 1000 + 1000));
  assert.equal(stats.yearlyTotal, stats.monthlyTotal * 12);
  assert.equal(stats.activeCount, 4);
  assert.deepEqual(m.recurringStats([], 10, 30), { monthlyTotal: 0, yearlyTotal: 0, dueSoon: 0, activeCount: 0 });
  assert.equal(m.recurringStats([item({ frequency: 'daily' })], 1, 30).monthlyTotal, 0, 'a frequency it does not know is zero, never NaN');
});

test('due soon: monthly ones in the next seven days, counted past the end of the month into the next', { skip }, () => {
  const due = (day, today, dim = 30) => m.isDueSoon(item({ day_of_month: day }), today, dim);
  assert.equal(due(10, 10), true, 'today');
  assert.equal(due(17, 10), true, 'in seven days');
  assert.equal(due(18, 10), false);
  assert.equal(due(9, 10), false, 'yesterday is not coming');
  assert.equal(due(2, 28), true, 'the 2nd is five days after the 28th of a 30-day month');
  assert.equal(due(8, 28), false);
  assert.equal(m.isDueSoon(item({ frequency: 'yearly', day_of_month: 10 }), 10, 30), false, 'only monthly ones');
  assert.equal(m.recurringStats([item({ day_of_month: 12 }), item({ day_of_month: 12, is_active: 0 })], 10, 30).dueSoon, 1, 'an inactive one is not due');
});

test('the split by category is monthly, the biggest first, over the active ones only; the filter knows all, active, inactive and a category', { skip }, () => {
  const items = [item({ category: 'RENT', amount_egp: 1000 }), item({ category: 'MARKETING', amount_egp: 3000 }), item({ category: 'RENT', amount_egp: 500 }), item({ category: 'OTHER', is_active: 0 })];
  assert.deepEqual(m.byCategory(items), [['MARKETING', 3000], ['RENT', 1500]]);
  assert.deepEqual(m.byCategory([]), []);
  assert.equal(m.filterItems(items, 'all').length, 4);
  assert.equal(m.filterItems(items, 'active').length, 3);
  assert.equal(m.filterItems(items, 'inactive').length, 1);
  assert.equal(m.filterItems(items, 'RENT').length, 2);
  assert.equal(m.filterItems(items, 'NOPE').length, 0);
});

test('a new item needs a name and an amount, with defaults for the rest; numbers are written in Latin digits', { skip }, () => {
  assert.deepEqual(m.addRequest({}), { error: 'أدخل الاسم والمبلغ' });
  assert.deepEqual(m.addRequest({ title: '  ', amount_egp: 5 }), { error: 'أدخل الاسم والمبلغ' });
  assert.deepEqual(m.addRequest({ title: 'إيجار', amount_egp: 0 }), { error: 'أدخل الاسم والمبلغ' });
  assert.deepEqual(m.addRequest({ title: ' إيجار ', amount_egp: 9000 }).payload, { title: 'إيجار', amount_egp: 9000, category: 'OTHER', frequency: 'monthly', day_of_month: 1, notes: null, box_method: null });
  assert.equal(m.addRequest({ title: 'x', amount_egp: 1, category: 'RENT', frequency: 'weekly', day_of_month: 3, notes: 'n' }).payload.frequency, 'weekly');
  assert.equal(m.money(1234567), '1,234,567');
  assert.equal(m.money(1234.6), '1,235');
  assert.equal(m.CATEGORY_LABELS.RENT, 'إيجار');
});
