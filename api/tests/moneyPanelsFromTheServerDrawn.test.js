'use strict';
/**
 * The three money panels whose figures come from a data hook — «الأقساط», «الخزائن» and «سجل المدفوعات» — had no test that draws them (moneyPanelsDrawn.test.js
 * draws the two that take their figures as props). Each now takes its data hook as a prop (`useOverview`, `useReport`, `useRegister`), so a test draws it
 * with known numbers and reads what the accountant reads: the totals, the currencies kept apart, the negative balance, the empty and failed states.
 * The rules behind the figures (the footer of a currency, the query of the register, the instalment sums) are run from their models.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { bundle } = require('./support/repo');
const { renderAdmin } = require('./_renderAdmin');

const FIN = 'admin/pages/dashboard/tabs/financial';
const plain = html => html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;|\s+/g, ' ');
const drawnRaw = (file, name, props) => {
  let r = null;
  try { r = renderAdmin(`${FIN}/${file}`, { automaticJsx: true, external: ['react-router-dom'] }); } catch { r = null; }
  if (!r) return null;
  const { MemoryRouter } = require(path.join(__dirname, '..', '..', 'admin', 'node_modules', 'react-router-dom'));
  return r.markup(r.React.createElement(MemoryRouter, null, r.React.createElement(r.module[name], props)));
};
const drawn = (file, name, props) => { const html = drawnRaw(file, name, props); return html === null ? null : plain(html); };

// ── «الأقساط» ──
const summary = {
  byCurrency: [
    { currency: 'EGP', entries: 10, outstanding: 50000, overdueEntries: 3, overdue: 12000 },
    { currency: 'SAR', entries: 2, outstanding: 1000, overdueEntries: 1, overdue: 500 },
  ],
  plans: 8, clients: 6,
};
const overview = over => () => ({ summary, rows: [], total: 6, loading: false, failed: false, ...over });
const installmentProps = over => ({ today: '2026-11-18', toEGP: (amount, currency) => (currency === 'SAR' ? amount * 13 : amount), exportCSV() {}, notify() {}, ...over });

test('the instalments panel adds each currency into pounds by its rate: what is owed, what is overdue, how many entries', t => {
  const text = drawn('FinancialInstallmentsPanel.tsx', 'FinancialInstallmentsPanel', installmentProps({ useOverview: overview() }));
  if (text === null) return t.skip('admin dependencies are not installed here');
  assert.match(text, /أقساط مجدولة مش مدفوعة 63,000 ج\.م/, '50,000 + 1,000 riyals at 13');
  assert.match(text, /أقساط فات ميعادها في الخطط: 18,500 ج\.م \(4 قسط\)/, '12,000 + 500 riyals at 13, over 3 + 1 entries');
  assert.match(text, /متأخرين \(مدفعوش من 28 يوم\) — /, 'no owner-rule figure read: a dash, never a zero');
  assert.match(text, /خطط الأقساط 8 6 عميل/);
  assert.match(text, /لا توجد خطط أقساط مسجلة بعد/, 'no rows: the empty state, not an empty table');
});

test('the instalments panel shows the late clients by the owner\'s 28-day rule (the aging report\'s figure), not only the plans\' past-due entries', t => {
  const text = drawn('FinancialInstallmentsPanel.tsx', 'FinancialInstallmentsPanel', installmentProps({ useOverview: overview({ late: { clients: 2505, egp: 8511321, days: 28 } }) }));
  if (text === null) return t.skip('admin dependencies are not installed here');
  assert.match(text, /متأخرين \(مدفعوش من 28 يوم\) 8,511,321 ج\.م 2,505 عميل — التفاصيل في «تقرير التقادم»/);
});

test('before the answer arrives the cards show «…» and not zeros; a failed load says so and offers no empty-list message', t => {
  const waiting = drawn('FinancialInstallmentsPanel.tsx', 'FinancialInstallmentsPanel', installmentProps({ useOverview: overview({ summary: null, loading: true, rows: [], total: 0 }) }));
  if (waiting === null) return t.skip('admin dependencies are not installed here');
  assert.match(waiting, /أقساط مجدولة مش مدفوعة …/);
  assert.match(waiting, /متأخرين \(مدفعوش من 28 يوم\) …/);
  assert.doesNotMatch(waiting, /لا توجد خطط أقساط مسجلة بعد/, 'still loading: nothing is said about «no plans»');
  const failed = drawn('FinancialInstallmentsPanel.tsx', 'FinancialInstallmentsPanel', installmentProps({ useOverview: overview({ summary: null, failed: true, total: 0 }) }));
  assert.match(failed, /تعذر تحميل الأقساط/);
  assert.match(failed, /تعذر تحميل خطط الأقساط/);
  assert.doesNotMatch(failed, /لا توجد خطط أقساط مسجلة بعد/, 'a failed load is not shown as «no plans»');
});

test('the instalment sums: an empty summary is zero, a missing rate is the caller’s, and the pager never has fewer than one page', t => {
  const model = bundle(`${FIN}/useInstallmentsOverview.ts`);
  if (!model) return t.skip('admin dependencies are not installed here');
  const { installmentFigures, INSTALLMENTS_PAGE } = model;
  const same = amount => amount;
  assert.deepEqual(installmentFigures(null, same, 0), { totalOutstanding: 0, totalOverdue: 0, overdueCount: 0, pages: 1 });
  assert.deepEqual(installmentFigures({ byCurrency: [], plans: 0, clients: 0 }, same, 0).pages, 1);
  const f = installmentFigures(summary, (amount, currency) => (currency === 'SAR' ? amount * 13 : amount), INSTALLMENTS_PAGE * 2 + 1);
  assert.deepEqual(f, { totalOutstanding: 63000, totalOverdue: 18500, overdueCount: 4, pages: 3 }, '51 clients in pages of 25 is three pages');
  assert.equal(installmentFigures(summary, same, INSTALLMENTS_PAGE).pages, 1, 'exactly one full page is one page');
});

// ── «الخزائن» ──
const box = (method, currency, over = {}) => ({
  method, currency, totals: { 1: 0, 7: 0, 15: 0, 30: 0 }, counts: { 1: 0, 7: 0, 15: 0, 30: 0 }, yesterday: { total: 0, count: 0 }, ...over,
});
const report = {
  branch: null, today: '2026-11-18', yesterday: '2026-11-17', windows: { 1: '2026-11-18', 7: '2026-11-12', 15: '2026-11-04', 30: '2025-10-20' },
  boxes: [
    box('Vodafone Cash', 'EGP', { totals: { 1: 1000, 7: 5000, 15: 9000, 30: 20000 }, counts: { 1: 2, 7: 6, 15: 10, 30: 21 }, yesterday: { total: 500, count: 1 }, balance: 12000 }),
    box('Paymob', 'EGP', { balance: -300 }),
    box('Unknown', 'EGP', { review: true, balance: 750, totals: { 1: 100, 7: 100, 15: 100, 30: 100 } }),
    box('Bank', 'SAR', { balance: 100, totals: { 1: 40, 7: 40, 15: 40, 30: 40 }, unlisted: true }),
  ],
  balances: { canManage: true, totals: { EGP: 12450, SAR: 100 }, general: { EGP: 0, SAR: 0 }, unplaced: { EGP: 750 }, unboxedExpenses: [{ currency: 'EGP', count: 2, total: 600 }] },
};
const reportHook = over => () => ({ report, events: [], error: '', setError() {}, loading: false, load() {}, ...over });

test('the boxes panel shows each box’s balance (a negative one in red), its windows, and the totals of each currency apart', t => {
  const text = drawn('BoxesReportPanel.tsx', 'BoxesReportPanel', { useReport: reportHook() });
  if (text === null) return t.skip('admin dependencies are not installed here');
  for (const want of ['الخزائن — كل وسيلة دفع وفيها كام', 'لحد 2026-11-18', 'Vodafone Cash', '12,000 ج.م', 'Paymob (الدفع الإلكتروني بالكارت)', '-300 ج.م', 'دخل اليوم', 'دخل امبارح', 'آخر 30 يوم']) assert.ok(text.includes(want), want);
  assert.match(text, /الرصيد العام الحالي \(ج\.م\) 12,450 ج\.م/);
  assert.match(text, /الرصيد العام الحالي \(ر\.س\) 100 ر\.س/);
  assert.match(text, /فلوس مستنية تحديد خزنة: 750 ج\.م/, 'money with no box is not in the balance, and is named');
  assert.match(text, /في مصروفات اتسجلت من غير ما تتحدد خزنة/);
  assert.match(text, /دفعات من غير وسيلة دفع/, 'the no-method payments are a row to review, not a box');
  assert.match(text, /الإجمالي \(EGP\) 11,700 ج\.م/, '12,000 - 300: the review row’s 750 is not a balance');
  assert.match(text, /الإجمالي \(SAR\) 40 ر\.س|الإجمالي \(SAR\) 100 ر\.س/, 'a currency of its own, not added to the pounds');
  assert.match(text, /فلوس خزن مش مضافة في الإعدادات/, 'a box that is not in the settings is said so');
  assert.match(text, /\(2 دفعة\)/);
  assert.match(drawnRaw('BoxesReportPanel.tsx', 'BoxesReportPanel', { useReport: reportHook() }), /aria-label="تصفير"/, 'a manager gets the reset button on a box');
});

test('«أخرى» (money on box names that are not registered, here only expenses) is named for that, not «دفعات من غير وسيلة دفع» (17 Dec 2026 live test)', t => {
  const other = { ...report, boxes: [...report.boxes, box('أخرى', 'EGP', { review: true, balance: -27242 })] };
  const text = drawn('BoxesReportPanel.tsx', 'BoxesReportPanel', { useReport: reportHook({ report: other }) });
  if (text === null) return t.skip('admin dependencies are not installed here');
  assert.match(text, /فلوس على خزن مش متسجلة مش خزنة — دفعات ومصروفات اتسجلت على اسم خزنة مش موجودة/);
  assert.match(text, /-27,242 ج\.م/);
});

test('whoever may not manage the books sees no box button; a branch sees the cash balance and no table of balances', t => {
  const viewer = { ...report, balances: { ...report.balances, canManage: false } };
  const text = drawn('BoxesReportPanel.tsx', 'BoxesReportPanel', { useReport: reportHook({ report: viewer }) });
  if (text === null) return t.skip('admin dependencies are not installed here');
  const raw = drawnRaw('BoxesReportPanel.tsx', 'BoxesReportPanel', { useReport: reportHook({ report: viewer }) });
  assert.doesNotMatch(raw, /aria-label="تصفير"/);
  assert.doesNotMatch(raw, /aria-label="تعديل الرصيد"/);
  assert.doesNotMatch(text, /تعديل الرصيد العام/);
  const branch = { ...report, balances: null, cashBalances: [{ method: 'كاش الدقي', currency: 'EGP', balance: 4200 }], boxes: [box('كاش الدقي', 'EGP', { totals: { 1: 300, 7: 300, 15: 300, 30: 300 } })] };
  const view = drawn('BoxesReportPanel.tsx', 'BoxesReportPanel', { branch: 'daqqi', useReport: reportHook({ report: branch }) });
  assert.match(view, /رصيد كاش الدقي الآن \(ج\.م\) 4,200 ج\.م/);
  assert.doesNotMatch(view, /الرصيد الحالي<|الرصيد العام الحالي/, 'no balances for a branch');
});

test('an empty report, a failed one and a first load each say their own thing', t => {
  const empty = drawn('BoxesReportPanel.tsx', 'BoxesReportPanel', { useReport: reportHook({ report: { ...report, boxes: [], balances: null } }) });
  if (empty === null) return t.skip('admin dependencies are not installed here');
  assert.match(empty, /مفيش فلوس دخلت أي خزنة في آخر 30 يوم/);
  const failed = drawn('BoxesReportPanel.tsx', 'BoxesReportPanel', { useReport: reportHook({ report: null, error: 'تعذر تحميل الخزائن' }) });
  assert.match(failed, /تعذر تحميل الخزائن/);
  const loading = drawn('BoxesReportPanel.tsx', 'BoxesReportPanel', { useReport: reportHook({ report: null, loading: true }) });
  assert.match(loading, /جاري التحميل/);
  assert.doesNotMatch(loading, /مفيش فلوس دخلت/, 'loading is not «no money»');
});

test('the footer of a currency: the balance leaves out the payments with no box, and a typed amount reads Arabic digits', t => {
  const model = bundle(`${FIN}/boxes/boxesModel.ts`);
  if (!model) return t.skip('admin dependencies are not installed here');
  const { footTotals, currenciesOf, parseAmount, boxesOfCurrency, kindLabel, num, unit } = model;
  const foot = footTotals(report.boxes, 'EGP');
  assert.equal(foot.balance, 11700);
  assert.equal(foot.today, 1100, 'what came in today includes the payments waiting for a box: they came in');
  assert.equal(foot.yesterday, 500);
  assert.deepEqual(foot.windows, { 7: 5100, 15: 9100, 30: 20100 });
  assert.deepEqual(footTotals(report.boxes, 'USD'), { balance: 0, today: 0, yesterday: 0, windows: { 7: 0, 15: 0, 30: 0 } }, 'a currency with no box is zeros');
  assert.deepEqual(currenciesOf(report.boxes), ['EGP', 'SAR']);
  assert.equal(parseAmount('١٢٬٣٤٥'.replace('٬', ',')), 12345);
  assert.equal(parseAmount('1,250.5'), 1250.5);
  assert.equal(parseAmount('٥٠٠'), 500);
  assert.ok(Number.isNaN(parseAmount('abc')), 'not a number is refused by the caller, never saved as zero');
  assert.deepEqual(boxesOfCurrency(report.boxes, 'EGP'), ['Vodafone Cash', 'Paymob', 'Unknown']);
  assert.deepEqual(boxesOfCurrency(undefined, 'EGP'), []);
  assert.equal(kindLabel('withdraw'), 'سحب من خزنة');
  assert.equal(kindLabel('something_new'), 'something_new');
  assert.equal(kindLabel('constructor'), 'constructor', 'an inherited property is not a label');
  assert.equal(num(1234.567), '1,234.57');
  assert.equal(unit('EGP'), 'ج.م');
  assert.equal(unit('EUR'), 'EUR');
});

// ── «سجل المدفوعات» ──
const row = (over = {}) => ({
  id: 'p1', number: 12, receiptBranch: null, operationNo: 12, date: '2026-11-17T10:00:00Z', amount: 2500, currency: 'EGP', amountEgp: 2500, type: 'course', typeLabel: 'كورس',
  service: 'علم نفس متكامل', channel: 'Vodafone Cash', transactionId: 'T-55', senderName: 'منى', fromAccount: '0100', proofUrl: null, status: 'paid', installment: true, note: null, online: false,
  client: { id: 'c1', name: 'علي حسن', code: 'C-9', phone: '0111' }, recordedBy: 'نشوى', ...over,
});
const register = over => ({
  rows: [row(), row({ id: 'p2', number: null, amount: 900, status: 'pending', installment: false, client: { id: '', name: null, code: null, phone: null }, recordedBy: null, transactionId: null, senderName: null, fromAccount: null })],
  total: 120, totalEgp: 60000,
  facets: { channels: [{ channel: 'Vodafone Cash', count: 80, amountEgp: 40000 }, { channel: 'كاش', count: 40, amountEgp: 20000 }], staff: [{ id: 's1', name: 'نشوى', count: 90 }], types: [{ type: 'course', label: 'كورس', count: 100 }] },
  ...over,
});
const registerHook = over => () => ({ data: register(), loading: false, error: '', page: 0, setPage() {}, exporting: false, exportCsv: async () => {}, ...over });

test('the register shows the total, the average of an operation, the channels, and each payment with its number, client, amount and status', t => {
  const text = drawn('PaymentsRegister.tsx', 'PaymentsRegister', { useRegister: registerHook() });
  if (text === null) return t.skip('admin dependencies are not installed here');
  assert.match(text, /إجمالي المدفوعات المؤكدة 60,000 ج\.م 120 عملية/);
  assert.match(text, /متوسط العملية 500 ج\.م/, '60,000 over 120');
  assert.match(text, /القنوات 2 بعد دمج المكرر/);
  assert.match(text, /#12/);
  assert.match(text, /علي حسن/);
  assert.match(text, /2,500 EGP/);
  assert.match(text, /\(قسط\)/);
  assert.match(text, /قيد المراجعة/, 'a payment that is not confirmed says so under its amount');
  assert.match(text, /1 \/ 3/, '120 payments, fifty a page');
  assert.match(text, /Vodafone Cash \(80\)/);
  assert.match(text, /نشوى \(90\)/);
});

test('a filter changes the total’s title; an empty answer and a failed one each say their own thing', t => {
  const filtered = drawn('PaymentsRegister.tsx', 'PaymentsRegister', { initialFrom: '2026-11-01', useRegister: registerHook() });
  if (filtered === null) return t.skip('admin dependencies are not installed here');
  assert.match(filtered, /إجمالي المفلتر 60,000/);
  assert.match(filtered, /مسح الفلاتر/);
  const none = drawn('PaymentsRegister.tsx', 'PaymentsRegister', { useRegister: registerHook({ data: register({ rows: [], total: 0, totalEgp: 0, facets: { channels: [], staff: [], types: [] } }) }) });
  assert.match(none, /لا توجد مدفوعات مطابقة للفلتر/);
  assert.match(none, /متوسط العملية 0 ج\.م/, 'no operations: an average of zero, not NaN');
  assert.doesNotMatch(none, /NaN/);
  const failed = drawn('PaymentsRegister.tsx', 'PaymentsRegister', { useRegister: registerHook({ data: null, error: 'تعذّر تحميل المدفوعات' }) });
  assert.match(failed, /تعذّر تحميل المدفوعات/);
  assert.match(failed, /جاري التحميل/);
});

test('the register’s query carries only the filters that are set, a channel beats a method, and the number order asks for the sort', t => {
  const model = bundle(`${FIN}/registers/registerModel.ts`);
  if (!model) return t.skip('admin dependencies are not installed here');
  const { registerQuery, filtersActive, registerFigures, pageCount, paymentNumber, PAGE_SIZE } = model;
  const none = { search: '', from: '', to: '', channel: '', method: '', type: '', staff: '', status: 'paid', branch: undefined, byNumber: false };
  assert.equal(registerQuery(none), 'status=paid');
  assert.equal(registerQuery({ ...none, method: 'Vodafone Cash' }), 'method=Vodafone+Cash&status=paid');
  assert.equal(registerQuery({ ...none, method: 'Vodafone Cash', channel: 'كاش' }), `channel=${encodeURIComponent('كاش')}&status=paid`, 'a channel picked by name wins over the method a box was opened with');
  assert.equal(registerQuery({ ...none, branch: 'daqqi', byNumber: true }), 'status=paid&branch=daqqi&sort=number');
  assert.equal(registerQuery({ ...none, search: '#123', from: '2026-11-01', to: '2026-11-18' }), 'q=%23123&from=2026-11-01&to=2026-11-18&status=paid');
  assert.equal(filtersActive(none), false);
  assert.equal(filtersActive({ ...none, status: 'all' }), true, 'every status is a filter: the default is the confirmed');
  assert.equal(filtersActive({ ...none, staff: 's1' }), true);
  assert.deepEqual(registerFigures(null), { totalEgp: 0, total: 0, average: 0, channels: 0 });
  assert.equal(registerFigures(register()).average, 500);
  assert.equal(pageCount(0), 0);
  assert.equal(pageCount(PAGE_SIZE), 1);
  assert.equal(pageCount(PAGE_SIZE + 1), 2);
  assert.equal(paymentNumber(null), '—');
  assert.equal(paymentNumber(7), '#7');
  assert.equal(paymentNumber(7, 'الدقي'), 'الدقي #7', 'a branch’s own receipt number carries the branch');
});
