'use strict';
/**
 * More of the books' money panels, drawn for real with known numbers (the first ones are in moneyPanelsDrawn.test.js and moneyPanelsFromTheServerDrawn.test.js):
 * the overview («النظرة العامة»), the expenses table, the overdue-instalments ageing, the accounting reconciliation and the sales commissions.
 * What the accountant reads is asserted: the totals and the shares, the filtered figures, the empty states, a failed load, and no code on screen
 * (a staff role reads as its name, a check as its Arabic title).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { renderAdmin } = require('./_renderAdmin');

const panel = (file, options = {}) => renderAdmin(`admin/pages/dashboard/tabs/financial/${file}`, { automaticJsx: true, ...options });
const draw = (r, name, props) => r.markup(r.React.createElement(r.module[name], props));
const plain = html => html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;|\s+/g, ' ');
const noop = () => {};

// ── «النظرة العامة» ──
const overviewProps = over => ({
  globalDateFrom: '', setGlobalDateFrom: noop, globalDateTo: '', setGlobalDateTo: noop, isGlobalFiltered: false,
  exportFullReport: noop, exportPaymentsExcel: noop, exportExpensesPDF: noop,
  gRevenue: 0, gExpenses: 0, gProfit: 0, gMargin: 0,
  totalRevenueEGP: 200000, totalExpensesEGP: 50000, netProfitEGP: 150000, profitMargin: 75,
  revenueByType: { course: 100000, bundle: 50000, consultation: 20000, certificate: 20000, book: 5000, carneh: 3000, other: 2000 },
  expenseByCategory: { إيجار: 10000, رواتب: 40000 },
  vaultMonth: '2026-11', setVaultMonth: noop, currentMonth: '2026-11', onlineRevenueFiltered: 0, revenueByMethodFiltered: {},
  setFinancialSubTab: noop, onOpenBox: noop, paymentMethods: [], revenueByCourse: [], exportCSV: noop, ...over,
});

test('the overview draws the four cards, the revenue split by type with each share, and the expense split biggest first', t => {
  const r = panel('FinancialOverviewPanel.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const text = plain(draw(r, 'FinancialOverviewPanel', overviewProps()));
  assert.match(text, /إجمالي الإيرادات 200,000 ج\.م/);
  assert.match(text, /إجمالي المصروفات 50,000 ج\.م/);
  assert.match(text, /صافي الربح 150,000 ج\.م/);
  assert.match(text, /هامش الربح 75%/);
  assert.match(text, /كورسات 100,000 ج\.م \(50%\)/, '100,000 of 200,000');
  assert.match(text, /مسارات 50,000 ج\.م \(25%\)/);
  assert.match(text, /رواتب[\s\S]*40,000 ج\.م \(80%\)[\s\S]*إيجار[\s\S]*10,000 ج\.م \(20%\)/, 'the bigger expense first, each as a share of all expenses');
  assert.doesNotMatch(text, /عرض نتائج مفلترة|مسح الفلتر/, 'no period picked: no filtered badge');
});

test('with a period picked the cards show that period’s figures and say so, and a clear button appears', t => {
  const r = panel('FinancialOverviewPanel.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const text = plain(draw(r, 'FinancialOverviewPanel', overviewProps({ isGlobalFiltered: true, globalDateFrom: '2026-11-01', globalDateTo: '2026-11-17', gRevenue: 30000, gExpenses: 12000, gProfit: 18000, gMargin: 60 })));
  assert.match(text, /إجمالي الإيرادات 30,000 ج\.م/);
  assert.match(text, /إجمالي المصروفات 12,000 ج\.م/);
  assert.match(text, /صافي الربح 18,000 ج\.م/);
  assert.match(text, /هامش الربح 60%/);
  assert.match(text, /عرض نتائج مفلترة/);
  assert.match(text, /مسح الفلتر/);
});

test('a loss is red, and a book with no revenue draws no share (never a division by zero)', t => {
  const r = panel('FinancialOverviewPanel.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const html = draw(r, 'FinancialOverviewPanel', overviewProps({ totalRevenueEGP: 0, totalExpensesEGP: 8000, netProfitEGP: -8000, profitMargin: 0, expenseByCategory: { رواتب: 8000 }, revenueByType: { course: 0, bundle: 0, consultation: 0, certificate: 0, book: 0, carneh: 0, other: 0 } }));
  const text = plain(html);
  assert.match(text, /صافي الربح\W*-8,000 ج\.م/);
  assert.match(text, /رواتب 8,000 ج\.م \(100%\)/);
  assert.doesNotMatch(text, /كورسات/, 'a type with no money is not drawn');
  assert.doesNotMatch(text, /NaN|Infinity/);
  assert.match(html, /bg-red-50/, 'the loss card is drawn in the loss colour');
});

test('the boxes of the month: Paymob and each method with its total, the empty month says so, the configured methods are listed, the course revenue splits online and manual', t => {
  const r = panel('FinancialOverviewPanel.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const month = plain(draw(r, 'FinancialOverviewPanel', overviewProps({ onlineRevenueFiltered: 4200.4, revenueByMethodFiltered: { vodafone_cash: 1000, instapay: 3000 }, paymentMethods: ['vodafone_cash', 'instapay'] })));
  assert.match(month, /أونلاين \(Paymob\) 4,200 ج\.م/);
  assert.match(month, /3,000 ج\.م[\s\S]*1,000 ج\.م/, 'the bigger box first');
  assert.match(month, /وسائل الدفع والخزن/);
  assert.doesNotMatch(month, /لم تُضبط وسائل دفع بعد/);
  const empty = plain(draw(r, 'FinancialOverviewPanel', overviewProps()));
  assert.match(empty, /لا توجد مدفوعات في 2026-11/);
  assert.match(empty, /لم تُضبط وسائل دفع بعد — أضفها من الإعدادات/);
  assert.match(empty, /لا توجد مصروفات مسجّلة بعد|رواتب/);
  const noExpenses = plain(draw(r, 'FinancialOverviewPanel', overviewProps({ expenseByCategory: {} })));
  assert.match(noExpenses, /لا توجد مصروفات مسجّلة بعد/);
  const courses = plain(draw(r, 'FinancialOverviewPanel', overviewProps({ revenueByCourse: [{ id: 'a', title: 'دبلوم الإرشاد', online: 6000, manual: 4000, total: 10000 }, { id: 'b', title: 'كورس ثاني', online: 0, manual: 2500, total: 2500 }] })));
  assert.match(courses, /الإيرادات لكل كورس/);
  assert.match(courses, /دبلوم الإرشاد 10,000 ج\.م/);
  assert.match(courses, /أونلاين: 6,000 ج\.م/);
  assert.match(courses, /يدوي: 4,000 ج\.م/);
  assert.doesNotMatch(courses, /أونلاين: 0/, 'a course with no online money does not say «online: 0»');
});

// ── جدول المصروفات ──
const expense = (id, over = {}) => ({ id, category: 'إيجار', description: 'إيجار القاعة', amount: 5000, currency: 'EGP', date: '2026-11-10', createdAt: '2026-11-10', ...over });
const expenseProps = over => ({ filteredExpenses: [], matchingCount: 0, totalEGP: 0, loadMore: async () => {}, loadAllMatching: async () => [], exportCSV: noop, onEdit: noop, onDelete: async () => {}, ...over });

test('the expenses table lists each row with its operation number, branch and amount, and the total is the database’s, not the rows on screen', t => {
  const r = panel('ExpenseTable.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const rows = [
    expense('e1', { expenseNo: 12, receiptBranch: 'DAQQI', branchType: 'DAQQI', staffName: 'منى' }),
    expense('e2', { category: 'رواتب', description: 'مرتب نوفمبر', amount: 12500, currency: 'SAR', branchType: 'ONLINE_EGYPT' }),
  ];
  const text = plain(draw(r, 'ExpenseTable', expenseProps({ filteredExpenses: rows, matchingCount: 2, totalEGP: 123456 })));
  assert.match(text, /المجموع: 123,456 ج\.م/);
  assert.match(text, /الدقي #12/, 'the branch’s own operation number');
  assert.match(text, /إيجار القاعة/);
  assert.match(text, /12,500 SAR/, 'a currency of its own, kept beside its amount');
  assert.match(text, /منى/);
  assert.match(text, /تعديل/);
  assert.doesNotMatch(text, /معروض .* من/, 'everything is on screen: no «shown N of M»');
  assert.doesNotMatch(text, /لا توجد مصروفات مطابقة للفلاتر/);
});

test('only part of the matching rows on screen says how many, and offers more; nothing matching says so; the delete button is the owner’s alone', t => {
  const r = panel('ExpenseTable.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const some = draw(r, 'ExpenseTable', expenseProps({ filteredExpenses: [expense('e1')], matchingCount: 1500, totalEGP: 9999 }));
  assert.match(plain(some), /معروض 1 من 1,500 — المجموع والتصدير على الكل/);
  assert.doesNotMatch(some, />حذف</, 'an ordinary account sees no delete button (the server refuses it anyway)');
  const none = plain(draw(r, 'ExpenseTable', expenseProps()));
  assert.match(none, /لا توجد مصروفات مطابقة للفلاتر/);
  assert.match(draw(r, 'ExpenseTable', expenseProps()), /disabled=""[^>]*>[\s\S]*?تصدير CSV/, 'the export is off when nothing matches');
});

// ── «تقرير التقادم»: who owes, by days since they last paid (api/lib/unpaidClients.js agingBands) ──
const agingRow = (id, sinceDays, outstanding, over = {}) => ({
  subscriberId: `s-${id}`, subscriberName: `عميل ${id}`, subscriberPhone: '01012345678', outstanding, lastPaid: '2026-08-01', sinceDays, daysOverdue: Math.max(0, sinceDays - 28), ...over,
});
const band = (key, label, late, count, egp, unconverted) => ({ key, label, late, count, egp, ...(unconverted ? { unconverted } : {}) });
const agingAnswer = (rows, over = {}) => ({
  lateDays: 28, count: rows.length, rows,
  bands: [band('current', 'حالي (دفع في آخر 28 يوم)', false, 1, 700), band('d60', '29–60 يوم', true, 1, 500), band('d90', '61–90 يوم', true, 1, 2000),
    band('d180', '3–6 شهور', true, 1, 1000, { KWD: 50 }), band('older', 'أكتر من 6 شهور', true, 0, 0)],
  total: { clients: 4, egp: 4200, late: { clients: 3, egp: 3500 }, lateOnline: { clients: 2, egp: 3000 } },
  ...over,
});
const agingHook = (data, { loading = false, failed = false } = {}) => () => ({ data, loading, failed, load() {} });
const agingProps = over => ({ exportCSV: noop, ...over });

test('the ageing shows the server\'s bands in clients, a currency with no rate apart, the late total and the online part that is the alert\'s figure', t => {
  const r = panel('AgingReportPanel.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const rows = [agingRow('a', 150, 1000, { unconverted: { KWD: 50 } }), agingRow('b', 75, 2000), agingRow('c', 40, 500), agingRow('d', 5, 700, { subscriberPhone: '' })];
  const text = plain(draw(r, 'AgingReportPanel', agingProps({ useAging: agingHook(agingAnswer(rows)) })));
  assert.match(text, /حالي \(دفع في آخر 28 يوم\) 700 ج\.م 1 عميل/);
  assert.match(text, /3–6 شهور 1,000 ج\.م \+ 50 KWD 1 عميل/, 'the dinars are not added into the pounds');
  assert.match(text, /4,200 ج\.م على 4 عميل/, 'the total is «أرصدة مستحقة»\'s');
  assert.match(text, /3,500 ج\.م على 3 عميل/);
  assert.match(text, /منهم أونلاين 3,000 ج\.م على 2 عميل — ده رقم «المتأخرين» في لوحة الإدارة/);
  assert.match(text, /متأخر 122 يوم/);
  assert.match(text, /مش متأخر/);
  assert.match(text, /واتساب/);
  assert.doesNotMatch(text, /أداء ممتاز/);
});

test('before the first answer the ageing says it is loading, never «nobody is late»; a failed read says so; no one owing says that', t => {
  const r = panel('AgingReportPanel.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const waiting = plain(draw(r, 'AgingReportPanel', agingProps({ useAging: agingHook(null, { loading: true }) })));
  assert.match(waiting, /جارٍ تحميل تقرير التقادم/);
  assert.doesNotMatch(waiting, /0 ج\.م|مفيش عملاء|أداء ممتاز/);
  const failed = plain(draw(r, 'AgingReportPanel', agingProps({ useAging: agingHook(null, { failed: true }) })));
  assert.match(failed, /تعذر تحميل تقرير التقادم/);
  const none = plain(draw(r, 'AgingReportPanel', agingProps({ useAging: agingHook(agingAnswer([], { count: 0 })) })));
  assert.match(none, /مفيش عملاء عليهم فلوس/);
});

test('the ageing table is one page of 50 with a pager, not every client at once (the full list froze the browser)', t => {
  const r = panel('AgingReportPanel.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const rows = Array.from({ length: 50 }, (_, i) => agingRow(`p${i}`, 100, 100));
  const html = draw(r, 'AgingReportPanel', agingProps({ useAging: agingHook(agingAnswer(rows, { count: 2600 })) }));
  assert.equal((html.match(/<tr /g) || []).length, 51, 'a header and 50 rows');
  assert.match(plain(html), /صفحة 1 من 52/);
  assert.equal(r.module.AGING_PAGE, 50);
});

// ── مطابقة المحاسبة ──
const checks = over => ({ ok: false, criticalCount: 3, checkedAt: '2026-11-18T10:00:00.000Z', checks: [
  { key: 'paid_without_journal', severity: 'critical', count: 3, rows: [{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }, { id: 'p4' }] },
  { key: 'converted_without_subscriber', severity: 'warning', count: 0, rows: [] },
  { key: 'a_check_the_screen_has_no_word_for', severity: 'warning', count: 1, rows: [{ name: 'مثال' }] },
], ...over });
const checksHook = over => () => ({ data: checks(), loading: false, error: '', load() {}, ...over });

test('the reconciliation says how many critical problems there are, each check by its Arabic title with its count, and at most three example rows', t => {
  const r = panel('ReconciliationPanel.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const text = plain(draw(r, 'default', { useChecks: checksHook() }));
  assert.match(text, /3 مشكلة حرجة تحتاج مراجعة/);
  assert.match(text, /مدفوعات بلا قيد محاسبي 3/);
  assert.match(text, /p1/);
  assert.match(text, /p3/);
  assert.doesNotMatch(text, /p4/, 'three examples at most');
  assert.match(text, /عملاء محتملون محوّلون بلا عميل 0/, 'no English word on the title of a check');
  assert.doesNotMatch(text, /Leads/);
  assert.doesNotMatch(text, /paid_without_journal|converted_without_subscriber/, 'a known check reads as its title, never its code');
  const ok = plain(draw(r, 'default', { useChecks: checksHook({ data: checks({ ok: true, criticalCount: 0, checks: [] }) }) }));
  assert.match(ok, /المطابقة سليمة/);
});

test('a failed reconciliation says why, and before the answer nothing is claimed', t => {
  const r = panel('ReconciliationPanel.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const failed = plain(draw(r, 'default', { useChecks: checksHook({ data: null, error: 'تعذر تشغيل المطابقة' }) }));
  assert.match(failed, /تعذر تشغيل المطابقة/);
  assert.doesNotMatch(failed, /المطابقة سليمة/);
  const waiting = plain(draw(r, 'default', { useChecks: checksHook({ data: null, loading: true }) }));
  assert.doesNotMatch(waiting, /المطابقة سليمة|مشكلة حرجة/);
});

// ── عمولات المبيعات ──
const rep = (id, name, role, commissionRate) => ({ id, name, role, commissionRate });
const commissionProps = over => ({
  commissionViewMode: 'single', setCommissionViewMode: noop, commissionMonth: '2026-11', setCommissionMonth: noop, commissionFrom: '2026-09', setCommissionFrom: noop, commissionTo: '2026-11', setCommissionTo: noop,
  commissionsData: [], rangeMonths: [], rangeCommissionsData: [], ...over,
});

test('the commissions table shows each rep, their rate, the month’s revenue and the commission, and the role is a name, not a code', t => {
  const r = panel('FinancialCommissionsPanel.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const text = plain(draw(r, 'FinancialCommissionsPanel', commissionProps({ commissionsData: [{ rep: rep('1', 'هبة', 'sales', 5), revenue: 80000, commission: 4000 }, { rep: rep('2', 'سلمى', 'collection', 2), revenue: 50000, commission: 1000 }] })));
  assert.match(text, /عمولات فريق المبيعات — 2026-11/);
  assert.match(text, /هبة[\s\S]*مسئول مبيعات[\s\S]*5%[\s\S]*80,000 ج\.م[\s\S]*4,000 ج\.م/);
  assert.match(text, /سلمى[\s\S]*مسئول تحصيل[\s\S]*2%[\s\S]*50,000 ج\.م[\s\S]*1,000 ج\.م/);
  assert.doesNotMatch(text, /\bsales\b|\bcollection\b/, 'a role is never shown as its code');
  const none = plain(draw(r, 'FinancialCommissionsPanel', commissionProps()));
  assert.match(none, /لا يوجد موظفون لديهم نسبة عمولة محددة/);
});
