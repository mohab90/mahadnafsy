'use strict';
/**
 * The books' frame (admin/pages/dashboard/tabs/FinancialTab.tsx) was 657 lines holding the route, the exchange rates, the ledger, the income form, the expense form and the exports.
 * They are hooks and a header now (tabs/financial/). The header is drawn; the exchange-rate rule (a rate older than 48 hours is not used) is pinned through a component that calls the hook.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { renderAdmin } = require('./_renderAdmin');

const load = (file, options) => renderAdmin(`admin/pages/dashboard/tabs/financial/${file}`, options);
const hookOutput = (r, hook, args) => {
  const probe = () => r.React.createElement('i', { 'data-out': JSON.stringify(hook(...args)) });
  return JSON.parse(r.markup(r.React.createElement(probe)).match(/data-out="([^"]*)"/)[1].replace(/&quot;/g, '"'));
};

test('the header names the branch and its client count, shows the rates on the main books only, and offers both buttons', t => {
  const r = load('FinancialHeader.tsx', { automaticJsx: true });
  if (!r) return t.skip('admin dependencies are not installed here');
  const base = { branchName: 'الدقي', subscriberCount: 120, fxFresh: true, sarRate: 13, usdRate: 50, canManageFinancial: true, fxRefreshing: false, onRefreshFx() {}, onAddIncome() {}, onAddExpense() {} };
  const main = r.markup(r.React.createElement(r.module.default, base));
  for (const text of ['الحسابات', 'ر.س =', '13 ج.م', '50 ج.م', 'إضافة دخل', 'إضافة مصروف', 'تحديث أسعار الصرف من الإنترنت']) assert.ok(main.includes(text), text);
  assert.doesNotMatch(main, /محاسبة فرع/);
  const branch = r.markup(r.React.createElement(r.module.default, { ...base, branchFilter: 'daqqi' }));
  for (const text of ['حسابات فرع الدقي', 'محاسبة فرع الدقي فقط', '120 مشترك', 'المدفوعات اليدوية فقط']) assert.ok(branch.includes(text), text);
  assert.doesNotMatch(branch, /ر\.س =/, 'a branch takes pounds: no rates');
  const stale = r.markup(r.React.createElement(r.module.default, { ...base, fxFresh: false, canManageFinancial: false }));
  assert.match(stale, /سعر الصرف مش متسجل/);
  assert.doesNotMatch(stale, /تحديث أسعار الصرف من الإنترنت/, 'only who may manage the books refreshes the rates');
});

test('a rate saved in the last 48 hours converts, an older one or none converts nothing', t => {
  const r = load('useFxRates.ts');
  if (!r) return t.skip('admin dependencies are not installed here');
  const at = hours => new Date(Date.now() - hours * 3600000).toISOString();
  const fresh = hookOutput(r, r.module.useFxRates, [{ 'exchange.updated_at': at(2), 'exchange.sar_to_egp': '13', 'exchange.usd_to_egp': '50' }, () => {}, () => {}]);
  assert.equal(fresh.fxFresh, true);
  assert.equal(fresh.sarRate, 13);
  assert.equal(fresh.usdRate, 50);
  const stale = hookOutput(r, r.module.useFxRates, [{ 'exchange.updated_at': at(72), 'exchange.sar_to_egp': '13', 'exchange.usd_to_egp': '50' }, () => {}, () => {}]);
  assert.equal(stale.fxFresh, false);
  assert.equal(stale.sarRate, 0);
  const future = hookOutput(r, r.module.useFxRates, [{ 'exchange.updated_at': at(-5), 'exchange.sar_to_egp': '13' }, () => {}, () => {}]);
  assert.equal(future.fxFresh, false, 'a rate stamped in the future is not trusted');
  assert.equal(hookOutput(r, r.module.useFxRates, [{}, () => {}, () => {}]).fxFresh, false);
});

test('the ledger hook reads the official totals from the ledger only, and reads zero before it has answered', t => {
  const r = load('useLedgerPnl.ts');
  if (!r) return t.skip('admin dependencies are not installed here');
  const out = hookOutput(r, r.module.useLedgerPnl, [true, undefined]);
  assert.equal(out.totalRevenueEGP, 0);
  assert.equal(out.netProfitEGP, 0);
  assert.equal(out.isGlobalFiltered, false);
  assert.equal(out.ledgerAllPnl, null);
});

test('the expenses hook starts with an empty form, the settings category fallback and no filters', t => {
  const r = load('useExpenseState.ts');
  if (!r) return t.skip('admin dependencies are not installed here');
  const out = hookOutput(r, r.module.useExpenseState, [{ branchFilter: 'tagamoa', financialSubTab: 'overview', registerQuery: new URLSearchParams(), setRegisterQuery() {} }]);
  assert.deepEqual(out.expenseCategories, ['أخرى']);
  assert.equal(out.isExpenseFormOpen, false);
  assert.equal(out.expenseBranch, 'TAGAMOA');
  assert.equal(out.expenseCategoryFilter, 'all');
  assert.equal(out.expenseDraft.currency, 'EGP');
  assert.equal(hookOutput(r, r.module.useExpenseState, [{ branchFilter: 'daqqi', financialSubTab: 'expenses', registerQuery: new URLSearchParams(), setRegisterQuery() {} }]).expenseBranch, 'DAQQI');
  assert.equal(hookOutput(r, r.module.useExpenseState, [{ financialSubTab: 'expenses', registerQuery: new URLSearchParams(), setRegisterQuery() {} }]).expenseBranch, null);
});
