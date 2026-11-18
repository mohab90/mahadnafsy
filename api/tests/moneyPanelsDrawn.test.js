'use strict';
/**
 * The evaluation's item 12: the money panels (the books' monthly revenue and the profit and loss, with the refunds, the analytics and the expenses logic pinned in their own tests) had no test that
 * draws them. Each is rendered here from figures given in props, and what the accountant reads — the totals, the margin, the labels, the empty states — is asserted.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { renderAdmin } = require('./_renderAdmin');

const panel = (file, options = {}) => renderAdmin(`admin/pages/dashboard/tabs/financial/${file}`, { automaticJsx: true, ...options });
const draw = (r, name, props) => r.markup(r.React.createElement(r.module[name], props));
const plain = html => html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;|\s+/g, ' ');

test('the monthly revenue lists each month with its total in pounds, a dash for an empty month, and the legend', t => {
  const r = panel('MonthlyRevenuePanel.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const text = plain(draw(r, 'MonthlyRevenuePanel', { monthlyRevenue: [['2026-11', { online: 3000, manual: 2000 }], ['2026-10', { online: 0, manual: 0 }], ['2026-09', { online: 0, manual: 750 }]] }));
  for (const want of ['إيرادات آخر 12 شهر', 'أونلاين (Paymob) + مدفوعات يدوية', '2026-11', '5,000 ج.م', '750 ج.م', 'أونلاين']) assert.ok(text.includes(want), want);
  assert.match(text, /2026-10[\s\S]*?—/, 'an empty month reads as a dash');
  const empty = plain(draw(r, 'MonthlyRevenuePanel', { monthlyRevenue: [] }));
  assert.match(empty, /إيرادات آخر 12 شهر/);
});

test('the profit and loss shows revenue, expenses, the net and its margin, by type and by category', t => {
  const r = panel('FinancialProfitLossPanel.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const props = {
    isGlobalFiltered: false, setFinancialSubTab() {}, gRevenue: 0, gExpenses: 0, gProfit: 0, gMargin: 0,
    totalRevenueEGP: 120000, totalExpensesEGP: 45000, netProfitEGP: 75000, profitMargin: 62.5, globalDateFrom: '', globalDateTo: '', today: '2026-11-17',
    revenueByType: { course: 90000, bundle: 20000, consultation: 5000, certificate: 3000, book: 1000, carneh: 500, other: 500 },
    expenseByCategory: { رواتب: 30000, إيجار: 15000 },
  };
  const text = plain(draw(r, 'FinancialProfitLossPanel', props));
  for (const want of ['تقرير الأرباح والخسائر', 'تغيير الفترة', '120,000', '45,000', '75,000', 'رواتب', 'إيجار']) assert.ok(text.includes(want), want);
  assert.match(text, /62[.,]5/, 'the margin');
  const filtered = plain(draw(r, 'FinancialProfitLossPanel', { ...props, isGlobalFiltered: true, gRevenue: 10000, gExpenses: 4000, gProfit: 6000, gMargin: 60, globalDateFrom: '2026-11-01', globalDateTo: '2026-11-17' }));
  assert.match(filtered, /10,000/);
  assert.match(filtered, /مفلتر/, 'a period is picked: the report says it is filtered');
  assert.match(filtered, /6,000/);
});

test('a loss is drawn as a loss: the net is negative and says so', t => {
  const r = panel('FinancialProfitLossPanel.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const html = draw(r, 'FinancialProfitLossPanel', {
    isGlobalFiltered: false, setFinancialSubTab() {}, gRevenue: 0, gExpenses: 0, gProfit: 0, gMargin: 0,
    totalRevenueEGP: 10000, totalExpensesEGP: 25000, netProfitEGP: -15000, profitMargin: -150, globalDateFrom: '', globalDateTo: '', today: '2026-11-17',
    revenueByType: { course: 10000, bundle: 0, consultation: 0, certificate: 0, book: 0, carneh: 0, other: 0 }, expenseByCategory: { رواتب: 25000 },
  });
  assert.match(plain(html), /15,000/);
  assert.match(html, /text-red-|bg-red-/, 'drawn in the loss colour');
});
