'use strict';
/**
 * The fifteen money panels that had no test that draws them: the receipts and the payments waiting for the accountant, the salary payouts, the Paymob sales and settlements,
 * the lecturer accounts, the budget, the financial statement, the supplier / bank / forecast operations, the expenses with no box, the partners' withdrawals, the balances owed,
 * the instalment plans, the audit log and the summary. Each takes its data as props or through a data hook it is handed (the default is the real one, so the screen is unchanged),
 * and is drawn here with known rows: the totals and shares, the Arabic labels (no status or role code on screen), the empty state, a failed load that is not drawn as «nothing»,
 * and which buttons a state offers.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { renderAdmin } = require('./_renderAdmin');

const FIN = 'admin/pages/dashboard/tabs/financial';
// The direction marks the locale puts around a minus sign are not text the accountant reads.
const MARKS = new RegExp(`[${String.fromCharCode(0x200e, 0x200f, 0x61c)}]`, 'g');
const plain = html => html.replace(/<[^>]+>/g, ' ').replace(MARKS, '').replace(/&nbsp;|\s+/g, ' ');
const noop = () => {};
const ENGLISH_STATUS = /\b(draft|approved|partially_paid|paid|void|ready|rejected|pending|failed|refunded|breached|due_soon)\b/;

/** { html, text } of one panel with the props given, or null where the admin's dependencies are not installed. */
const drawn = (file, name, props, { router = false } = {}) => {
  let r = null;
  try { r = renderAdmin(`${FIN}/${file}`, { automaticJsx: true, external: ['react-router-dom'] }); } catch (error) { if (!/Cannot find module/.test(String(error))) throw error; r = null; }
  if (!r) return null;
  let element = r.React.createElement(r.module[name], props);
  if (router) {
    const { MemoryRouter } = require(path.join(__dirname, '..', '..', 'admin', 'node_modules', 'react-router-dom'));
    element = r.React.createElement(MemoryRouter, null, element);
  }
  const html = r.markup(element).replace(MARKS, '');
  return { html, text: plain(html) };
};
const skip = (t, drew) => { if (drew === null) { t.skip('admin dependencies are not installed here'); return true; } return false; };

// ── إيصالات التحويل ──
const proof = (id, status, over = {}) => ({ id, status, subscriber_name: `عميل ${id}`, subscriber_phone: '01000000000', amount: 1500, currency: 'EGP', payment_method: 'فودافون كاش 2020', course_title: 'دبلوم الإرشاد', submitted_at: '2026-11-18T10:00:00Z', ...over });
const proofProps = over => ({
  allProofs: [], proofsLoading: false, proofFilter: 'PENDING', setProofFilter: noop, pendingProofsCount: 0, proofCounts: {}, moreProofs: false, loadOlderProofs: noop, loadAllProofs: noop,
  proofImages: {}, loadProofImg: noop, reviewingProofId: null, setReviewingProofId: noop, proofsReviewerNote: '', setProofsReviewerNote: noop, proofsReviewLoading: false, handleProofReview: async () => {}, ...over,
});

test('the receipts: the open ones first with their counts, a second approval for a high-risk one, the deadline state in Arabic, and the filter says how many of the whole', t => {
  const proofs = [
    proof('p1', 'PENDING', { risk_level: 'high', first_reviewed_at: '2026-11-18', sla_state: 'breached', currency: 'SAR', amount: 900 }),
    proof('p2', 'PENDING', { sla_state: 'due_soon' }),
    proof('p3', 'APPROVED'), proof('p4', 'REJECTED', { reviewer_note: 'الصورة غير واضحة' }),
  ];
  const view = drawn('PaymentProofsPanel.tsx', 'PaymentProofsPanel', proofProps({ allProofs: proofs, pendingProofsCount: 2, proofCounts: { PENDING: 2, APPROVED: 5, REJECTED: 1 } }));
  if (skip(t, view)) return;
  const { text } = view;
  assert.match(text, /2 إيصال ظاهر من 2/, 'the two open receipts of the two the database counts');
  assert.match(text, /قيد المراجعة \(2\)/);
  assert.match(text, /معتمدة \(5\)/);
  assert.match(text, /مرفوضة \(1\)/);
  assert.match(text, /900 ر\.س/, 'a riyal amount keeps its own unit');
  assert.match(text, /اعتماد ثنائي/);
  assert.match(text, /تم الاعتماد الأول/);
  assert.match(text, /اعتماد ثانٍ/, 'the second approver’s button says so');
  assert.match(text, /تجاوز SLA/);
  assert.match(text, /اقترب الموعد/);
  assert.doesNotMatch(text, /عميل p3|عميل p4/, 'the approved and the rejected are not in the open list');
  assert.doesNotMatch(text, ENGLISH_STATUS);
  const all = drawn('PaymentProofsPanel.tsx', 'PaymentProofsPanel', proofProps({ allProofs: proofs, proofFilter: 'ALL', proofCounts: { PENDING: 2, APPROVED: 5, REJECTED: 1 } })).text;
  assert.match(all, /4 إيصال ظاهر من 8/, 'all: four on screen of the eight the database counts');
  assert.match(all, /ملاحظة المراجع: الصورة غير واضحة/);
});

test('the receipts: an approved receipt offers no accept or reject, the review box offers confirm and cancel, and the empty, unloaded and loading states each say their own thing', t => {
  const approved = drawn('PaymentProofsPanel.tsx', 'PaymentProofsPanel', proofProps({ allProofs: [proof('p3', 'APPROVED')], proofFilter: 'APPROVED', proofCounts: { APPROVED: 1 } }));
  if (skip(t, approved)) return;
  assert.doesNotMatch(approved.text, /قبول|رفض/);
  assert.match(approved.text, /معتمدة/);
  const reviewing = drawn('PaymentProofsPanel.tsx', 'PaymentProofsPanel', proofProps({ allProofs: [proof('p1', 'PENDING')], reviewingProofId: 'p1', proofCounts: { PENDING: 1 } })).text;
  assert.match(reviewing, /تأكيد القبول/);
  assert.match(reviewing, /تأكيد الرفض/);
  assert.match(reviewing, /ملاحظة للعميل|إلغاء/);
  const withImage = drawn('PaymentProofsPanel.tsx', 'PaymentProofsPanel', proofProps({ allProofs: [proof('p1', 'PENDING')], proofImages: { p1: 'data:image/png;base64,AAAA' } })).html;
  assert.doesNotMatch(withImage, /alt="receipt"/, 'the picture’s description is Arabic');
  assert.match(withImage, /alt="صورة الإيصال"/);
  assert.match(drawn('PaymentProofsPanel.tsx', 'PaymentProofsPanel', proofProps({ allProofs: [] })).text, /لا توجد إيصالات في هذه الحالة/);
  assert.match(drawn('PaymentProofsPanel.tsx', 'PaymentProofsPanel', proofProps({ allProofs: null })).text, /اضغط تحديث لتحميل الإيصالات/);
  assert.match(drawn('PaymentProofsPanel.tsx', 'PaymentProofsPanel', proofProps({ allProofs: null, proofsLoading: true })).text, /جاري التحميل/);
  assert.match(drawn('PaymentProofsPanel.tsx', 'PaymentProofsPanel', proofProps({ allProofs: [proof('p1', 'PENDING')], moreProofs: true })).text, /عرض إيصالات أقدم/);
  assert.doesNotMatch(drawn('PaymentProofsPanel.tsx', 'PaymentProofsPanel', proofProps({ allProofs: [proof('p1', 'PENDING')] })).text, /عرض إيصالات أقدم/);
});

// ── مراجعة الدفعات ──
const reviewRow = (id, over = {}) => ({ id, subscriberId: 's1', subscriberName: `عميل ${id}`, subscriberCode: 'C-100', amount: 1000, currency: 'EGP', paymentType: 'course', paymentMethod: 'انستا باي', status: 'paid', at: '2026-11-18T10:00:00Z', itemTitle: 'دبلوم الإرشاد', staffName: 'منى', source: 'manual', ...over });
const reviewHook = (state = {}) => () => ({ rows: [], setRows: noop, total: 0, summary: { pendingCount: 0, todayCount: 0, pendingByCurrency: {} }, loading: false, failed: false, ...state });
const reviewProps = (state, over = {}) => ({ notify: noop, reloadSubscribers: async () => {}, sarRate: 13, usdRate: 50, useReview: reviewHook(state), useBoxes: () => ['انستا باي', 'فودافون كاش 2020'], ...over });

test('the payments review: the cards come from the server’s summary (pending count, the pending money in pounds by each currency’s rate, today, the total), and a page shorter than the total says so', t => {
  const rows = [reviewRow('a', { status: 'pending', paymentMethod: undefined }), reviewRow('b'), reviewRow('c', { status: 'failed' })];
  const view = drawn('PaymentReviewPanel.tsx', 'PaymentReviewPanel', reviewProps({ rows, total: 450, summary: { pendingCount: 3, todayCount: 2, pendingByCurrency: { EGP: 1000, SAR: 100 } } }));
  if (skip(t, view)) return;
  const { text } = view;
  assert.match(text, /معلق الموافقة 3/);
  assert.match(text, /مبلغ معلق \(ج\.م\) 2,300/, '1,000 pounds + 100 riyals at 13');
  assert.match(text, /دفعات اليوم 2/);
  assert.match(text, /إجمالي الدفعات 450/);
  assert.match(text, /معروض 3 من 450 دفعة — ضيّق الفلتر/);
  assert.match(text, /مدفوع/); assert.match(text, /معلق/); assert.match(text, /فشل/);
  assert.doesNotMatch(text, ENGLISH_STATUS);
});

test('the payments review: only a pending payment offers accept and reject — and not before a method is chosen for one stored without it; a paid one offers neither', t => {
  const pending = drawn('PaymentReviewPanel.tsx', 'PaymentReviewPanel', reviewProps({ rows: [reviewRow('a', { status: 'pending', paymentMethod: undefined })], total: 1 }));
  if (skip(t, pending)) return;
  assert.match(pending.text, /قبول/); assert.match(pending.text, /رفض/);
  assert.match(pending.text, /طريقة الدفع…/, 'the method is asked for right there');
  assert.match(pending.text, /انستا باي/, 'the boxes to choose from');
  assert.match(pending.html, /disabled=""[^>]*>[\s\S]*?قبول/, 'accept is off until a method is chosen');
  const withMethod = drawn('PaymentReviewPanel.tsx', 'PaymentReviewPanel', reviewProps({ rows: [reviewRow('a', { status: 'pending' })], total: 1 }));
  assert.doesNotMatch(withMethod.text, /طريقة الدفع…/);
  const paid = drawn('PaymentReviewPanel.tsx', 'PaymentReviewPanel', reviewProps({ rows: [reviewRow('b')], total: 1 })).text;
  assert.doesNotMatch(paid, /قبول|رفض/);
});

test('the Dokki desk reviews only paid payments: confirm and note, what the branch confirmed is shown, and the accept / reject of the accountant is not offered', t => {
  const rows = [reviewRow('a'), reviewRow('b', { branchReviewedAt: '2026-11-18T12:00:00Z', branchReviewedBy: 'منى', branchReviewNote: 'الإيصال ناقص ختم', branchNotedBy: 'سارة' }), reviewRow('c', { status: 'pending' })];
  const view = drawn('PaymentReviewPanel.tsx', 'PaymentReviewPanel', reviewProps({ rows, total: 3 }, { branchFilter: 'daqqi' }));
  if (skip(t, view)) return;
  assert.match(view.text, /تأكيد/);
  assert.match(view.text, /ملاحظة/);
  assert.match(view.text, /راجعها الدقي — منى/);
  assert.match(view.text, /الإيصال ناقص ختم/);
  assert.match(view.text, /سارة/);
  assert.doesNotMatch(view.text, /قبول|رفض/);
  assert.equal((view.text.match(/تأكيد/g) || []).length, 1, 'the confirm button is only on the paid payment not yet confirmed');
});

test('the payments review: nothing matching, loading, and a failed load each say their own thing — a failed load is not «no payments match»', t => {
  const empty = drawn('PaymentReviewPanel.tsx', 'PaymentReviewPanel', reviewProps({}));
  if (skip(t, empty)) return;
  assert.match(empty.text, /لا توجد دفعات تطابق الفلتر/);
  const failed = drawn('PaymentReviewPanel.tsx', 'PaymentReviewPanel', reviewProps({ failed: true })).text;
  assert.match(failed, /تعذر تحميل الدفعات/);
  assert.doesNotMatch(failed, /لا توجد دفعات تطابق الفلتر/);
  assert.match(drawn('PaymentReviewPanel.tsx', 'PaymentReviewPanel', reviewProps({ loading: true })).text, /تحميل\.\.\./);
});

// ── صرف مرتبات ──
const payout = (id, over = {}) => ({ id, payee: 'employee', staffId: 'st1', name: 'أحمد', amount: 4000, currency: 'EGP', box: 'خزنة الدقي', note: null, paidBy: 'منى', paidAt: '2026-11-10T10:00:00Z', voided: false, ...over });
const payoutHook = state => () => ({ rows: [], loading: false, failed: false, load: async () => {}, ...state });

test('the salary payouts: the month’s total leaves out a cancelled payout, the kind reads «موظف» / «محاضر», a foreign currency keeps its code, and only a live payout can be cancelled', t => {
  const rows = [payout('a'), payout('b', { payee: 'lecturer', name: 'د. سلمى', amount: 1000, currency: 'SAR' }), payout('c', { amount: 9999, voided: true })];
  const view = drawn('SalaryPayoutsPanel.tsx', 'default', { notify: noop, usePayoutRows: payoutHook({ rows }) });
  if (skip(t, view)) return;
  const { text } = view;
  assert.match(text, /اتصرف في الشهر ده: 4,000 ج\.م/, 'the cancelled 9,999 is in no total (the foreign amount is not added as pounds either)');
  assert.match(text, /موظف/); assert.match(text, /محاضر/);
  assert.match(text, /1000 SAR/);
  assert.match(text, /خزنة الدقي/);
  assert.equal((text.match(/إلغاء/g) || []).length, 2, 'the cancelled payout has no cancel button');
  assert.match(view.html, /line-through/, 'the cancelled row is struck through');
  assert.match(text, /صرف جديد/);
});

test('the salary payouts: an empty month, loading, and a failed load are three different messages', t => {
  const empty = drawn('SalaryPayoutsPanel.tsx', 'default', { notify: noop, usePayoutRows: payoutHook({}) });
  if (skip(t, empty)) return;
  assert.match(empty.text, /مفيش صرف اتسجل في الشهر ده/);
  assert.match(drawn('SalaryPayoutsPanel.tsx', 'default', { notify: noop, usePayoutRows: payoutHook({ loading: true }) }).text, /بنحمّل/);
  const failed = drawn('SalaryPayoutsPanel.tsx', 'default', { notify: noop, usePayoutRows: payoutHook({ failed: true }) }).text;
  assert.match(failed, /تعذر تحميل الصرف/);
  assert.doesNotMatch(failed, /مفيش صرف اتسجل/, 'a failed load is not «nothing was paid»');
});

// ── Paymob ──
const group = (count, totalEgp, over = {}) => ({ count, totalEgp, certificateEgp: 0, byCurrency: {}, unconverted: 0, ...over });
const paymobRow = (id, status, over = {}) => ({ id, amount: 2700, status, at: '2026-11-18T10:00:00Z', transactionId: `T${id}`, itemTitle: 'دبلوم الإرشاد', subscriberName: `عميل ${id}`, subscriberClientCode: 'C-9', ...over });
const paymobHook = state => () => ({ rows: [], summary: null, loading: false, failed: false, load: async () => {}, ...state });

test('Paymob payments: the headline is the database’s total of what was really collected, not the sum of the rows shown; the unfinished attempts are apart and in no total', t => {
  const rows = [paymobRow('1', 'paid'), paymobRow('2', 'paid', { amount: 300 }), paymobRow('3', 'pending', { amount: 800 })];
  const summary = { groups: { paid: group(40, 54000, { certificateEgp: 4000, unconverted: 2 }), refunded: group(3, 900), uncollected: group(77, 61000) } };
  const view = drawn('PaymobPaymentsPanel.tsx', 'PaymobPaymentsPanel', { notify: noop, usePayments: paymobHook({ rows, summary }) });
  if (skip(t, view)) return;
  const { text } = view;
  assert.match(text, /54,000/, 'the database’s 40 payments, not the 3,000 of the rows on screen');
  assert.match(text, /إجمالي المحصّل فعلاً · 40 عملية/);
  assert.match(text, /منه شهادات 4,000/);
  assert.match(text, /2 عملية بعملة أجنبية من غير قيمة بالجنيه مش محسوبة/);
  assert.match(text, /الجدول بيعرض آخر 3 عملية من 120/, '3 shown of 40 + 3 + 77');
  assert.match(text, /محاولات دفع لم تكتمل/);
  assert.match(text, /61,000/);
  assert.match(text, /77 محاولة/);
  assert.match(text, /لم تكتمل/);
  assert.match(text, /مدفوع/);
  assert.match(text, /Tp1|T1/, 'the transaction number');
  assert.doesNotMatch(text, /\bpaid\b|\bpending\b/);
});

test('Paymob payments: no payments, loading and a failed load are three different messages', t => {
  const summary = { groups: { paid: group(0, 0), refunded: group(0, 0), uncollected: group(0, 0) } };
  const empty = drawn('PaymobPaymentsPanel.tsx', 'PaymobPaymentsPanel', { notify: noop, usePayments: paymobHook({ summary }) });
  if (skip(t, empty)) return;
  assert.match(empty.text, /مفيش مدفوعات إلكترونية لسه/);
  assert.doesNotMatch(empty.text, /الجدول بيعرض آخر/);
  assert.match(drawn('PaymobPaymentsPanel.tsx', 'PaymobPaymentsPanel', { notify: noop, usePayments: paymobHook({ loading: true }) }).text, /جاري التحميل/);
  const failed = drawn('PaymobPaymentsPanel.tsx', 'PaymobPaymentsPanel', { notify: noop, usePayments: paymobHook({ failed: true }) }).text;
  assert.match(failed, /تعذر تحميل مدفوعات باي موب/);
  assert.doesNotMatch(failed, /مفيش مدفوعات إلكترونية لسه/, 'a failed load is not «no payments yet»');
});

const overview = (over = {}, settings = {}) => ({ settings: { bank_box: 'البنك الأهلي', auto_pull: true, last_pull_at: '2026-11-18T08:00:00Z', last_pull_status: 'ok', last_pull_message: 'اتسجل 2', ...settings }, apiKeySaved: true, recent: [], ...over });
const settlementsHook = state => () => ({ overview: null, boxes: [], error: '', load: async () => {}, ...state });

test('Paymob settlements: the manager sees save, pull and upload; the others see the settings read-only; no key or no bank box says what to do first', t => {
  const manager = drawn('PaymobSettlementsPanel.tsx', 'PaymobSettlementsPanel', { canManage: true, onChanged: noop, useSettlements: settlementsHook({ overview: overview(), boxes: ['البنك الأهلي', 'بنك مصر'] }) });
  if (skip(t, manager)) return;
  assert.match(manager.text, /تسويات Paymob — من خزنة Paymob للبنك/);
  assert.match(manager.text, /حفظ/); assert.match(manager.text, /اسحب دلوقتي/); assert.match(manager.text, /ارفع كشف التسويات/);
  assert.match(manager.text, /بنك مصر/, 'the boxes to choose from');
  assert.match(manager.text, /آخر سحب .* — اتسجل 2/);
  assert.doesNotMatch(manager.text, /مفتاح Paymob \(API key\) مش متسجل/);
  const reader = drawn('PaymobSettlementsPanel.tsx', 'PaymobSettlementsPanel', { canManage: false, onChanged: noop, useSettlements: settlementsHook({ overview: overview() }) }).text;
  assert.doesNotMatch(reader, /اسحب دلوقتي|ارفع كشف التسويات/);
  const noKey = drawn('PaymobSettlementsPanel.tsx', 'PaymobSettlementsPanel', { canManage: true, onChanged: noop, useSettlements: settlementsHook({ overview: overview({ apiKeySaved: false }, { bank_box: '' }) }) }).text;
  assert.match(noKey, /مفتاح Paymob \(API key\) مش متسجل في إعدادات الدفع/);
  assert.match(noKey, /اختار خزنة البنك واحفظ الأول/);
});

test('Paymob settlements: the recorded payouts list a cancelled one struck through; a failed last pull is red; a failed overview is said, not drawn as nothing', t => {
  const recent = [{ id: 'S1', date: '2026-11-10', amount: 12000, currency: 'EGP', to: 'البنك الأهلي', note: '', voided: false }, { id: 'S2', date: '2026-11-03', amount: 800, currency: 'EGP', to: 'البنك الأهلي', note: 'تسوية يدوية', voided: true }];
  const view = drawn('PaymobSettlementsPanel.tsx', 'PaymobSettlementsPanel', { canManage: true, onChanged: noop, useSettlements: settlementsHook({ overview: overview({ recent }, { last_pull_status: 'error', last_pull_message: 'المفتاح مرفوض' }) }) });
  if (skip(t, view)) return;
  assert.match(view.text, /2026-11-10 — تسوية Paymob ← البنك الأهلي 12,000 EGP/, 'a settlement with no note reads «تسوية Paymob»');
  assert.match(view.html, /text-red-600/, 'the failed pull is red');
  assert.match(view.html, /line-through[^>]*>[\s\S]*?2026-11-03/);
  assert.equal(drawn('PaymobSettlementsPanel.tsx', 'PaymobSettlementsPanel', { canManage: true, onChanged: noop, useSettlements: settlementsHook({}) }).text.trim(), '', 'still loading: nothing');
  const failed = drawn('PaymobSettlementsPanel.tsx', 'PaymobSettlementsPanel', { canManage: true, onChanged: noop, useSettlements: settlementsHook({ error: 'HTTP 500' }) }).text;
  assert.match(failed, /تعذر تحميل تسويات Paymob/);
});

// ── حسابات المحاضرين ──
const line = (id, over = {}) => ({ id, type: 'lecture', date: '2026-11-04', courseTitle: 'العلاج المعرفي', roundCode: 'R12', hours: 2, basis: 'بالساعة', rate: 250, fee: 500, currency: 'EGP', status: 'approved', subscriberName: '', note: '', ...over });
const lecturer = (name, over = {}) => ({
  staffId: `st-${name}`, name, role: 'lecturer', rotation: { clients: 10, rotated: 3, ratePercent: 30 },
  rate: { basis: 'per_hour', lectureRate: null, perHour: 250, trainingPerHour: null, revenueSharePct: null, retentionType: 'percentage', retentionValue: 10, currency: 'EGP' },
  lectures: [line('l1'), line('l2', { status: 'pending', fee: 750, hours: 3 })], retention: [line('r1', { type: 'retention', fee: 100, subscriberName: 'سلمى', status: 'paid' })], retentionProposed: [{ date: '2026-11-20', subscriberName: 'ليلى', courseTitle: 'العلاج الأسري', amount: 60, currency: 'EGP' }], missing: [], warnings: [],
  totals: { lectures: 1250, retention: 100, total: 1350, approved: 500, pending: 750, paid: 100, retentionProposed: 60, hours: 5 }, ...over,
});
const lecturerHook = state => () => ({ answer: null, loading: false, failed: false, ...state });
const answerOf = lecturers => ({ lecturers, totals: { lectures: 1250, retention: 100, total: 1350, approved: 500, pending: 750, paid: 100, retentionProposed: 60 }, automaticRetention: false });

test('the lecturer accounts: the totals, the rate in words, the retention proposed beside the recorded, and the status of a lecture in Arabic — never a code', t => {
  const view = drawn('LecturerAccountsPanel.tsx', 'default', { notify: noop, useAccounts: lecturerHook({ answer: answerOf([lecturer('د. منى')]) }), initialOpen: 'st-د. منى' });
  if (skip(t, view)) return;
  const { text } = view;
  assert.match(text, /1 محاضر/);
  assert.match(text, /محاضرات 1,250 ج\.م/);
  assert.match(text, /تدوير 100 ج\.م \(\+ 60 ج\.م مقترح\)/);
  assert.match(text, /الإجمالي 1,350 ج\.م/);
  assert.match(text, /مستني الاعتماد 750 ج\.م/);
  assert.match(text, /250 ج\.م للساعة · تدوير 10%/);
  assert.match(text, /نسبة التدوير 30% \(3 من 10\)/);
  assert.match(text, /مستني الاعتماد/); assert.match(text, /معتمد/); assert.match(text, /اتصرف/);
  assert.match(text, /مكافآت التدوير — إجمالي 100 ج\.م/);
  assert.match(text, /ليلى .* 60 ج\.م مقترح/);
  assert.doesNotMatch(text, /\b(approved|pending|paid|included_in_payroll|rejected|per_hour|per_lecture|percentage)\b/);
});

test('the lecturer accounts: a lecturer with no rate or unpaid held weeks is flagged with the reason and the weeks; an empty month and a failed load differ', t => {
  const flagged = lecturer('د. هبة', { rate: null, lectures: [], retention: [], retentionProposed: [], warnings: [{ code: 'no_rate', text: 'مفيش سعر متسجل للمحاضر' }], missing: [{ roundCode: 'R7', courseTitle: 'الإرشاد الأسري', week: '3', date: '2026-11-11' }], totals: { lectures: 0, retention: 0, total: 0, approved: 0, pending: 0, paid: 0, retentionProposed: 0, hours: 0 } });
  const view = drawn('LecturerAccountsPanel.tsx', 'default', { notify: noop, useAccounts: lecturerHook({ answer: answerOf([flagged]) }) });
  if (skip(t, view)) return;
  assert.match(view.text, /مفيش سعر/);
  assert.match(view.text, /مفيش سعر متسجل للمحاضر/);
  assert.match(view.text, /محاضرات من غير أجر: روند R7 \(الإرشاد الأسري\) أسبوع 3/);
  const empty = drawn('LecturerAccountsPanel.tsx', 'default', { notify: noop, useAccounts: lecturerHook({ answer: answerOf([]) }) }).text;
  assert.match(empty, /0 محاضر/);
  assert.match(empty, /مفيش محاضرات اتعلّمت اتعقدت في الشهر ده في الفرع/);
  const failed = drawn('LecturerAccountsPanel.tsx', 'default', { notify: noop, useAccounts: lecturerHook({ failed: true }) }).text;
  assert.match(failed, /تعذر تحميل حسابات المحاضرين/);
  assert.doesNotMatch(failed, /مفيش محاضرات/, 'a failed load is not «no lectures»');
});

// ── الميزانية ──
const budgetRow = (category, limit, spent) => ({ category, limit, spent, remaining: limit - spent, utilizationPct: limit ? Math.round((spent / limit) * 100) : 0, notes: '' });
const budgetHook = state => () => ({ rows: [], loading: false, failed: false, load: async () => {}, ...state });

test('the budget: the totals and the usage, an over-budget category named, a category spent exactly to its limit has nothing left (not «-0»), and a category with no limit says so', t => {
  const rows = [budgetRow('رواتب', 10000, 12500), budgetRow('إيجار', 5000, 5000), budgetRow('تسويق', 4000, 1000), budgetRow('سفر', 0, 700)];
  const view = drawn('FinancialBudgetPanel.tsx', 'default', { notify: noop, useBudget: budgetHook({ rows }) });
  if (skip(t, view)) return;
  const { text } = view;
  assert.match(text, /إجمالي الميزانية 19,000 ج\.م/);
  assert.match(text, /المصروف الفعلي 19,200 ج\.م/);
  assert.match(text, /نسبة الاستخدام 101%/);
  assert.match(text, /تجاوز الميزانية: رواتب \(125%\)/);
  assert.match(text, /-2,500 ج\.م/, 'what is over is shown as a minus');
  assert.doesNotMatch(text, /-0 ج\.م|-٠/, 'exactly spent: nothing left, not minus zero');
  assert.match(text, /غير محددة/);
  assert.match(text, /لا ميزانية/);
  const editing = drawn('FinancialBudgetPanel.tsx', 'default', { notify: noop, useBudget: budgetHook({ rows }), startEditing: true });
  assert.match(editing.html, /value="10000"/, 'editing starts from the saved limits');
  assert.match(editing.text, /حفظ/); assert.match(editing.text, /إلغاء/);
  assert.match(editing.text, /أدخل الميزانية الشهرية لكل فئة بالجنيه المصري/);
});

test('the budget: loading and a failed load are said, and a failed load is not an empty budget', t => {
  const failed = drawn('FinancialBudgetPanel.tsx', 'default', { notify: noop, useBudget: budgetHook({ failed: true }) });
  if (skip(t, failed)) return;
  assert.match(failed.text, /تعذر تحميل الميزانية/);
  assert.doesNotMatch(failed.text, /الفئة/, 'no table drawn over a failed load');
  assert.match(drawn('FinancialBudgetPanel.tsx', 'default', { notify: noop, useBudget: budgetHook({ loading: true }) }).text, /جاري التحميل/);
});

// ── التقرير المالي ──
const totals = over => ({ collected: 100000, payments: 40, payingClients: 30, averageTicket: 2500, refunds: 5000, refundsCount: 2, expenses: 30000, expensesCount: 12, operating: 65000, margin: 65, teamAccrued: 9000, teamPending: 6000, afterTeam: 59000, ...over });
const statement = (over = {}) => ({
  period: { from: '2026-11-01', to: '2026-11-18', days: 18 }, previousPeriod: { from: '2026-10-14', to: '2026-10-31' }, branch: null, instructorFeesIncluded: true,
  current: totals(), previous: totals({ collected: 80000, refunds: 0, expenses: 40000, operating: 40000, afterTeam: 36000, teamPending: 4000 }),
  byBranch: [{ key: 'DAQQI', amount: 60000, count: 20 }, { key: 'ONLINE_EGYPT', amount: 40000, count: 20 }], byType: [{ key: 'COURSE', amount: 70000, count: 30 }, { key: 'BUNDLE', amount: 30000, count: 10 }], byMethod: [{ key: 'انستا باي', amount: 100000, count: 40 }],
  topItems: [{ name: 'دبلوم الإرشاد', kind: 'COURSE', amount: 50000, count: 20, clients: 18 }, { name: 'BOOK', kind: 'BOOK', amount: 3000, count: 5, clients: 5 }], expensesByCategory: [{ key: 'رواتب', amount: 20000, count: 5 }],
  series: { unit: 'day', points: [{ key: '2026-11-01', collected: 5000, expenses: 1000 }, { key: '2026-11-02', collected: 0, expenses: 0 }] },
  ledger: { revenue: 100000, expenses: 30000, net: 70000 }, receivables: { total: 25000, clients: 4, top: [{ name: 'خالد', code: 'C-5', outstanding: 9000 }] }, ...over,
});
const statementHook = state => () => ({ data: null, loading: false, error: '', load: async () => {}, ...state });

test('the statement: the result lines in pounds beside the period before, the change against it, the share of each branch, and the top clients owing', t => {
  const view = drawn('FinancialStatementPanel.tsx', 'default', { useData: statementHook({ data: statement() }), onOpen: noop });
  if (skip(t, view)) return;
  const { text } = view;
  assert.match(text, /المحصّل من العملاء 40 دفعة من 30 عميل 100,000 ج\.م 80,000 ج\.م/);
  assert.match(text, /\(−\) المرتجعات 2 مرتجع -5,000 ج\.م 0 ج\.م/, 'refunds are minus, and a period with none reads «0», never «-0»');
  assert.match(text, /\(−\) المصروفات 12 بند -30,000 ج\.م -40,000 ج\.م/);
  assert.match(text, /نتيجة التشغيل هامش 65\.0% 65,000 ج\.م 40,000 ج\.م/);
  assert.match(text, /النتيجة بعد مستحقات الفريق 59,000 ج\.م 36,000 ج\.م/);
  assert.match(text, /عمولات ومكافآت حجز وأتعاب محاضرين/);
  assert.match(text, /لا مقارنة/, 'a line with nothing before has no change to show');
  assert.match(text, /25\.0%/, 'the collected rose a quarter');
  assert.match(text, /الدقي 60,000 ج\.م · 60%/);
  assert.match(text, /كورسات 70,000 ج\.م · 70%/);
  assert.match(text, /مسارات 30,000 ج\.م · 30%/);
  assert.match(text, /كتب غير مربوطة بكورس/, 'a payment tied to no course is named by its type alone');
  assert.match(text, /خالد · C-5 9,000 ج\.م/);
  assert.match(text, /الإجمالي 25,000 ج\.م على 4 عميل/);
  assert.match(text, /كل المديونيات ←/);
  assert.match(text, /فرق 0 ج\.م|فرق .* بين التحصيل والدفاتر|الدفاتر بتقول: إيرادات 100,000 ج\.م ومصروفات 30,000 ج\.م/);
  assert.doesNotMatch(text, /NaN|Infinity|undefined/);
});

test('the statement: a gap between the collection and the books is named; the receivables link needs its handler; loading, a failed load and empty lists say their own thing', t => {
  const gap = drawn('FinancialStatementPanel.tsx', 'default', { useData: statementHook({ data: statement({ ledger: { revenue: 90000, expenses: 30000, net: 60000 } }) }) });
  if (skip(t, gap)) return;
  assert.match(gap.text, /فرق 5,000 ج\.م بين التحصيل والدفاتر/, '100,000 collected - 5,000 refunded - 90,000 booked');
  assert.doesNotMatch(gap.text, /كل المديونيات ←/);
  const empty = drawn('FinancialStatementPanel.tsx', 'default', { useData: statementHook({ data: statement({ byBranch: [], topItems: [], receivables: { total: 0, clients: 0, top: [] }, instructorFeesIncluded: false }) }) }).text;
  assert.match(empty, /لا يوجد في الفترة دي/);
  assert.match(empty, /لا يوجد/);
  assert.match(empty, /مفيش مديونيات/);
  assert.match(empty, /أتعاب المحاضرين على مستوى المعهد/);
  assert.match(drawn('FinancialStatementPanel.tsx', 'default', { useData: statementHook({ loading: true }) }).text, /جاري تجهيز التقرير/);
  const failed = drawn('FinancialStatementPanel.tsx', 'default', { useData: statementHook({ error: 'تعذر تحميل التقرير' }) }).text;
  assert.match(failed, /تعذر تحميل التقرير/);
  assert.doesNotMatch(failed, /المحصّل من العملاء/);
  const branchBooks = drawn('FinancialStatementPanel.tsx', 'default', { branchFilter: 'daqqi', useData: statementHook({ data: statement({ branch: 'DAQQI' }) }) }).text;
  assert.match(branchBooks, /قائمة نتيجة الفترة — فرع الدقي/);
  assert.doesNotMatch(branchBooks, /كل الفروع/, 'a branch’s books have no branch picker');
});

// ── عمليات الحسابات المتقدمة ──
const opsData = over => ({
  vendors: [{ id: 'v1', name: 'مطبعة النور', currency: 'EGP', is_active: 1, invoice_count: 3, open_amount: 12000 }],
  payables: [
    { id: 'b1', vendor_name: 'مطبعة النور', invoice_number: 'INV-1', invoice_date: '2026-11-01', due_date: '2026-11-20', currency: 'EGP', total_amount: 5000, paid_amount: 0, remaining_amount: 5000, status: 'draft' },
    { id: 'b2', vendor_name: 'مطبعة النور', invoice_number: 'INV-2', invoice_date: '2026-11-01', due_date: '2026-11-25', currency: 'EGP', total_amount: 7000, paid_amount: 2000, remaining_amount: 5000, status: 'partially_paid' },
    { id: 'b3', vendor_name: 'شركة النت', invoice_number: 'INV-3', invoice_date: '2026-10-01', due_date: '2026-10-20', currency: 'EGP', total_amount: 900, paid_amount: 900, remaining_amount: 0, status: 'paid' },
    { id: 'b4', vendor_name: 'شركة النت', invoice_number: 'INV-4', invoice_date: '2026-10-01', due_date: '2026-10-21', currency: 'EGP', total_amount: 100, paid_amount: 0, remaining_amount: 100, status: 'void' },
  ],
  reconciliations: [
    { id: 'r1', account_code: '1100', period_start: '2026-10-01', period_end: '2026-10-31', ledger_closing_balance: 50000, statement_closing_balance: 50000, difference_amount: 0, status: 'approved' },
    { id: 'r2', account_code: '1100', period_start: '2026-11-01', period_end: '2026-11-30', ledger_closing_balance: 60000, statement_closing_balance: 59000, difference_amount: -1000, status: 'draft' },
    { id: 'r3', account_code: '1100', period_start: '2026-09-01', period_end: '2026-09-30', ledger_closing_balance: 10, statement_closing_balance: 10, difference_amount: 0, status: 'ready' },
    { id: 'r4', account_code: '1100', period_start: '2026-08-01', period_end: '2026-08-31', ledger_closing_balance: 10, statement_closing_balance: 12, difference_amount: 2, status: 'rejected' },
  ],
  documents: [{ id: 'd1', document_type: 'invoice', document_number: 'FA-2026-1', amount: 3000, currency: 'EGP', issued_at: '2026-11-02T00:00:00Z', subscriber_name: 'سلمى', source_id: 'x' }, { id: 'd2', document_type: 'credit_note', document_number: 'CN-2026-1', amount: 500, currency: 'EGP', issued_at: '2026-11-03', source_id: 'y' }],
  forecast: { openingCash: 80000, closingCash: -2500, weeks: [{ week: 1, from: '2026-11-18', to: '2026-11-24', opening: 80000, inflows: 15000, outflows: 20000, closing: 75000 }, { week: 2, from: '2026-11-25', to: '2026-12-01', opening: 75000, inflows: 0, outflows: 77500, closing: -2500 }], basis: [] },
  loading: false, failed: false, load: async () => {}, ...over,
});
const opsProps = (data, over = {}) => ({ notify: noop, useData: () => data, ...over });

test('the supplier invoices: each status reads in Arabic, a draft offers approve and cancel, an approved or part-paid one offers payment, a paid or cancelled one offers nothing', t => {
  const view = drawn('FinanceOperationsPanel.tsx', 'default', opsProps(opsData()));
  if (skip(t, view)) return;
  const { text } = view;
  assert.match(text, /مسودة/); assert.match(text, /مسدّدة جزئيًا/); assert.match(text, /مسدّدة/); assert.match(text, /ملغاة/);
  assert.doesNotMatch(text, ENGLISH_STATUS);
  assert.equal((text.match(/اعتماد/g) || []).length, 1, 'approve: the draft only');
  assert.equal((text.match(/سداد/g) || []).length >= 1, true);
  assert.equal((text.match(/>سداد</g) || view.html.match(/>سداد</g) || []).length, 1, 'pay: the part-paid one only');
  assert.match(text, /5,000 EGP/);
  assert.match(text, /مطبعة النور/);
  assert.match(text, /الاستحقاق/);
});

test('the bank reconciliations: draft offers an adjustment, ready offers approval, the approved and the rejected say so; a difference is red and a match green; statuses in Arabic', t => {
  const view = drawn('FinanceOperationsPanel.tsx', 'default', opsProps(opsData(), { initialMode: 'bank' }));
  if (skip(t, view)) return;
  const { text, html } = view;
  assert.match(text, /بند تسوية/);
  assert.match(text, /معتمدة/); assert.match(text, /مرفوضة/);
  assert.match(text, /جاهزة للاعتماد/);
  assert.match(text, /مسودة/);
  assert.doesNotMatch(text, ENGLISH_STATUS);
  assert.match(text, /دفتر: 60,000 · بنك: 59,000/);
  assert.match(html, /text-red-700">-1,000/, 'a difference is red');
  assert.match(html, /text-emerald-700">0/, 'a match is green');
});

test('the documents and the 13-week forecast: invoices and credit notes by name, the closing balance in red when negative, each week with its inflow and outflow', t => {
  const docs = drawn('FinanceOperationsPanel.tsx', 'default', opsProps(opsData(), { initialMode: 'documents' }));
  if (skip(t, docs)) return;
  assert.match(docs.text, /فاتورة/); assert.match(docs.text, /إشعار دائن/);
  assert.match(docs.text, /FA-2026-1/);
  assert.match(docs.text, /حزمة المراجعة/);
  assert.doesNotMatch(docs.text, /\b(invoice|credit_note)\b/);
  const forecast = drawn('FinanceOperationsPanel.tsx', 'default', opsProps(opsData(), { initialMode: 'forecast' }));
  assert.match(forecast.text, /الرصيد الافتتاحي 80,000 ج\.م/);
  assert.match(forecast.text, /الرصيد المتوقع بعد 13 أسبوعًا -2,500 ج\.م/);
  assert.match(forecast.html, /border-red-200 bg-red-50/, 'a negative closing balance is drawn as a warning');
  assert.match(forecast.text, /2026-11-18 → 2026-11-24 80,000 15,000 20,000 75,000/);
  const vendors = drawn('FinanceOperationsPanel.tsx', 'default', opsProps(opsData(), { initialMode: 'vendors' })).text;
  assert.match(vendors, /مطبعة النور EGP · 3 فاتورة 12,000 EGP/);
});

test('the supplier screen: a failed load says so above the tabs', t => {
  const failed = drawn('FinanceOperationsPanel.tsx', 'default', opsProps(opsData({ payables: [], vendors: [], failed: true })));
  if (skip(t, failed)) return;
  assert.match(failed.text, /تعذر تحميل عمليات الحسابات/);
  assert.doesNotMatch(drawn('FinanceOperationsPanel.tsx', 'default', opsProps(opsData())).text, /تعذر تحميل/);
});

// ── مصروفات من غير خزنة ──
const noBoxRow = (id, over = {}) => ({ id, date: '2026-10-03', description: `مصروف ${id}`, amount: 1200, currency: 'EGP', category: 'إيجار', categoryCode: 'rent', branch: 'DAQQI', expenseNo: 5, by: 'منى', ...over });
const noBoxHook = state => () => ({ listing: null, boxes: [], categories: [], loading: false, error: '', load: async () => {}, ...state });
const listing = (rows, count, totalsList) => ({ rows, count, totals: totalsList || [{ currency: 'EGP', count, total: 1200 * count }] });

test('the expenses with no box: the count and the totals by currency, each row with its branch and amount, the Paymob box is not a choice, and the button counts what is chosen', t => {
  const view = drawn('ExpensesWithoutBoxPanel.tsx', 'ExpensesWithoutBoxPanel', {
    useCanAssign: () => true,
    useListing: noBoxHook({ listing: listing([noBoxRow('1'), noBoxRow('2', { branch: 'ONLINE_EGYPT', currency: 'SAR', amount: 300 })], 2, [{ currency: 'EGP', count: 1, total: 1200 }, { currency: 'SAR', count: 1, total: 300 }]), boxes: [{ method: 'خزنة الدقي', currency: 'EGP' }, { method: 'Paymob', currency: 'EGP' }, { method: 'خزنة الدقي', currency: 'SAR' }], categories: [{ code: 'rent', label: 'إيجار' }] }),
  });
  if (skip(t, view)) return;
  const { text } = view;
  assert.match(text, /2 مصروف 1,200 ج\.م 300 ر\.س/);
  assert.match(text, /مصروف 1/); assert.match(text, /الدقي/); assert.match(text, /أونلاين/);
  assert.match(text, /1,200 ج\.م/); assert.match(text, /300 ر\.س/);
  assert.match(text, /حدد الخزنة لـ 0 مصروف/);
  assert.match(view.html, /disabled=""[^>]*>[\s\S]*?حدد الخزنة لـ 0 مصروف/, 'nothing chosen: the button is off');
  assert.equal((view.html.match(/<option value="خزنة الدقي"/g) || []).length, 1, 'a box is listed once, not once per currency');
  assert.doesNotMatch(view.html, /<option value="Paymob"/, 'Paymob’s own box is not one to give an expense');
  assert.match(text, /مصروفات من غير خزنة/);
});

test('the expenses with no box: without the permission there is no box picker and no ticks; a page shorter than the matching count pages; empty, loading and failed differ', t => {
  const reader = drawn('ExpensesWithoutBoxPanel.tsx', 'ExpensesWithoutBoxPanel', { useCanAssign: () => false, useListing: noBoxHook({ listing: listing([noBoxRow('1')], 250) }) });
  if (skip(t, reader)) return;
  assert.doesNotMatch(reader.html, /type="checkbox"/);
  assert.doesNotMatch(reader.text, /حدد الخزنة لـ/);
  assert.match(reader.text, /1–100 من 250/);
  assert.match(reader.text, /التالي/); assert.match(reader.text, /السابق/);
  const empty = drawn('ExpensesWithoutBoxPanel.tsx', 'ExpensesWithoutBoxPanel', { useCanAssign: () => true, useListing: noBoxHook({ listing: listing([], 0, []) }) }).text;
  assert.match(empty, /مفيش مصروفات من غير خزنة بالفلتر ده/);
  assert.match(drawn('ExpensesWithoutBoxPanel.tsx', 'ExpensesWithoutBoxPanel', { useCanAssign: () => true, useListing: noBoxHook({ loading: true }) }).text, /جاري التحميل/);
  const failed = drawn('ExpensesWithoutBoxPanel.tsx', 'ExpensesWithoutBoxPanel', { useCanAssign: () => true, useListing: noBoxHook({ error: 'HTTP 500' }) }).text;
  assert.match(failed, /HTTP 500/);
  assert.match(failed, /تعذر تحميل المصروفات/);
  assert.doesNotMatch(failed, /مفيش مصروفات من غير خزنة بالفلتر ده/, 'a failed load is not «none left»');
});

// ── مسحوبات الشركاء ──
const withdrawal = (id, over = {}) => ({ id, box: 'خزنة الدقي', currency: 'EGP', amount: 10000, kind: 'partner', partnerName: 'مهاب', toBox: null, account: null, note: 'سحب شخصي', date: '2026-11-10', actor: 'منى', voided: false, ...over });
const withdrawalsHook = state => () => ({ report: null, error: '', setError: noop, load: noop, ...state });
const report = {
  rows: [withdrawal('w1'), withdrawal('w2', { kind: 'transfer', toBox: 'خزنة التجمع', amount: 3000, partnerName: null }), withdrawal('w3', { kind: 'expense', account: 'مصروف المكتب', amount: 400, partnerName: null }), withdrawal('w4', { amount: 777, voided: true }), withdrawal('w5', { kind: 'other', account: 'حساب مؤقت', currency: 'SAR', amount: 50, partnerName: null })],
  partners: [{ key: 'm', name: 'مهاب', totals: { EGP: 10000 }, boxes: [{ box: 'خزنة الدقي', currency: 'EGP', total: 10000 }], count: 1 }, { key: 'w', name: 'وليد', totals: {}, boxes: [], count: 0 }],
};

test('the partners’ withdrawals: each partner’s total and the boxes it came from, a partner who drew nothing says so, every row says where it was booked in Arabic, a cancelled one is struck and cannot be cancelled again', t => {
  const view = drawn('PartnerWithdrawalsTable.tsx', 'PartnerWithdrawalsTable', { canManage: true, refreshKey: 0, onChanged: noop, useReport: withdrawalsHook({ report }) });
  if (skip(t, view)) return;
  const { text, html } = view;
  assert.match(text, /مهاب \(1 سحب\)/);
  assert.match(text, /10,000 ج\.م/);
  assert.match(text, /وليد \(0 سحب\)/);
  assert.match(text, /مسحبش حاجة في الفترة دي/);
  assert.match(text, /سحب شخصي — مهاب/);
  assert.match(text, /تحويل بين خزائن ← خزنة التجمع/);
  assert.match(text, /مصروف \(مصروف المكتب\)/);
  assert.match(text, /حساب آخر \(حساب مؤقت\)/);
  assert.match(text, /50 ر\.س/);
  assert.equal((text.match(/إلغاء/g) || []).length, 4, 'the cancelled withdrawal has no cancel button');
  assert.match(html, /line-through[^>]*>[\s\S]*?777/);
  const reader = drawn('PartnerWithdrawalsTable.tsx', 'PartnerWithdrawalsTable', { canManage: false, refreshKey: 0, onChanged: noop, useReport: withdrawalsHook({ report }) }).text;
  assert.doesNotMatch(reader, /إلغاء/, 'only whoever manages the books can cancel');
});

test('the partners’ withdrawals: loading and a failed first load differ, and the failed one is said instead of «loading» for ever', t => {
  const loading = drawn('PartnerWithdrawalsTable.tsx', 'PartnerWithdrawalsTable', { canManage: true, refreshKey: 0, onChanged: noop, useReport: withdrawalsHook({}) });
  if (skip(t, loading)) return;
  assert.match(loading.text, /بيحمّل المسحوبات/);
  const failed = drawn('PartnerWithdrawalsTable.tsx', 'PartnerWithdrawalsTable', { canManage: true, refreshKey: 0, onChanged: noop, useReport: withdrawalsHook({ error: 'غير مصرح' }) }).text;
  assert.match(failed, /غير مصرح/);
  assert.doesNotMatch(failed, /بيحمّل المسحوبات/);
  const stale = drawn('PartnerWithdrawalsTable.tsx', 'PartnerWithdrawalsTable', { canManage: true, refreshKey: 0, onChanged: noop, useReport: withdrawalsHook({ report: { rows: [], partners: [] }, error: 'تعذر الإلغاء' }) }).text;
  assert.match(stale, /تعذر الإلغاء/, 'a refused cancel is said above the table');
});

// ── الأرصدة المستحقة ──
const owing = (id, over = {}) => ({ id, name: `عميل ${id}`, email: `${id}@x.com`, phone: '01012345678', client_code: 'C-1', assigned_sales_name: 'سارة', total_expected: 10000, total_paid: 6500.4, outstanding: 3499.6, ...over });
const owingHook = state => () => ({ subs: null, loading: false, total: 0, failed: false, load: async () => {}, ...state });

test('the balances owed: the total, each client’s expected, paid and owed in pounds, the rep, the WhatsApp link, and the reminder box with its count', t => {
  const view = drawn('OutstandingPanel.tsx', 'OutstandingPanel', { notify: noop, useBalances: owingHook({ subs: [owing('1'), owing('2', { phone: '', assigned_sales_name: null, outstanding: 500, total_paid: 9500 })], total: 3999.6 }) });
  if (skip(t, view)) return;
  const { text, html } = view;
  assert.match(text, /إجمالي المستحق: 4,000 ج\.م/);
  assert.match(text, /تحديد الكل \(2\)/);
  assert.match(text, /10,000 ج\.م/); assert.match(text, /6,500 ج\.م/); assert.match(text, /3,500 ج\.م/);
  assert.match(text, /إرسال تذكير واتساب \(0\)/);
  assert.match(html, /disabled=""[^>]*>[\s\S]*?إرسال تذكير واتساب/, 'nobody ticked: sending is off');
  assert.match(text, /تصدير CSV/);
  assert.equal((html.match(/wa\.me\//g) || []).length, 1, 'a client with no phone has no WhatsApp link');
  assert.match(text, /سارة/);
  assert.match(text, /التسوية التاريخية/);
});

test('the balances owed: nobody owing says so only after the answer came; loading and a failed load are different messages', t => {
  const none = drawn('OutstandingPanel.tsx', 'OutstandingPanel', { notify: noop, useBalances: owingHook({ subs: [] }) });
  if (skip(t, none)) return;
  assert.match(none.text, /لا توجد أرصدة مستحقة/);
  const loading = drawn('OutstandingPanel.tsx', 'OutstandingPanel', { notify: noop, useBalances: owingHook({ loading: true }) }).text;
  assert.match(loading, /جارٍ التحميل/);
  assert.doesNotMatch(loading, /لا توجد أرصدة مستحقة/, 'before the answer arrives nobody is declared paid up');
  const failed = drawn('OutstandingPanel.tsx', 'OutstandingPanel', { notify: noop, useBalances: owingHook({ failed: true }) }).text;
  assert.match(failed, /تعذر تحميل الأرصدة المستحقة/);
  assert.doesNotMatch(failed, /لا توجد أرصدة مستحقة|جميع المشتركين سددوا/, 'a failed load is not «everyone paid»');
});

// ── خطط الأقساط ──
const subscriber = plans => ({ id: 's1', name: 'ليلى حسن', phone: '01011112222', installmentPlans: plans });
const plan = (id, entries, over = {}) => ({ id, courseTitle: 'دبلوم الإرشاد', totalAmount: 9000, currency: 'EGP', entries, ...over });
const entry = (id, over = {}) => ({ id, amount: 3000, currency: 'EGP', dueDate: '2026-11-25', ...over });

test('the instalment plans: the paid share of the plan, a paid entry in green, a late one in red with the days late counted to the screen’s own today, and «تم الدفع» only on an unpaid entry when a handler is given', t => {
  const entries = [entry('e1', { paidAt: '2026-10-20', paidAmount: 3000 }), entry('e2', { dueDate: '2026-11-08' }), entry('e3', { dueDate: '2026-12-25', note: 'بعد الإجازة' })];
  const view = drawn('InstallmentPlansList.tsx', 'InstallmentPlansList', { subscribersWithPlans: [subscriber([plan('p1', entries)])], today: '2026-11-18', onPayEntry: noop });
  if (skip(t, view)) return;
  const { text, html } = view;
  assert.match(text, /ليلى حسن/);
  assert.match(text, /إجمالي: 9,000 EGP · مدفوع: 3,000 EGP/);
  assert.match(text, /33%/);
  assert.match(text, /متأخر 10 يوم/, 'due 8 Nov, today 18 Nov: ten days, counted against the given today, not the clock');
  assert.match(text, /سُدِّد: 2026-10-20/);
  assert.match(text, /بعد الإجازة/);
  assert.equal((text.match(/تم الدفع/g) || []).length, 2, 'the paid entry has no button');
  assert.match(html, /bg-red-50 border border-red-200/);
  const readOnly = drawn('InstallmentPlansList.tsx', 'InstallmentPlansList', { subscribersWithPlans: [subscriber([plan('p1', entries)])], today: '2026-11-18' }).text;
  assert.doesNotMatch(readOnly, /تم الدفع/);
});

test('the instalment plans: a fully paid plan reads 100% in green, a plan with no total reads 0% (no division by zero), and a client without plans draws no card body', t => {
  const paid = drawn('InstallmentPlansList.tsx', 'InstallmentPlansList', { subscribersWithPlans: [subscriber([plan('p1', [entry('e1', { amount: 9000, paidAt: '2026-11-01' })])])], today: '2026-11-18', onPayEntry: noop });
  if (skip(t, paid)) return;
  assert.match(paid.text, /100%/);
  assert.match(paid.html, /bg-emerald-100 text-emerald-700">100%/);
  const zero = drawn('InstallmentPlansList.tsx', 'InstallmentPlansList', { subscribersWithPlans: [subscriber([plan('p2', [entry('e1')], { totalAmount: 0, courseTitle: '' })])], today: '2026-11-18' }).text;
  assert.match(zero, /0%/);
  assert.match(zero, /خطة سداد/, 'a plan with no course is named «خطة سداد»');
  assert.doesNotMatch(zero, /NaN|Infinity/);
  assert.equal(drawn('InstallmentPlansList.tsx', 'InstallmentPlansList', { subscribersWithPlans: [], today: '2026-11-18' }).text.trim(), '');
});

// ── سجل التدقيق ──
const auditRow = (id, action, over = {}) => ({ id, payment_id: `pay-${id}`, action, old_status: null, new_status: 'paid', amount: 2500, subscriber_id: 's1', subscriber_name: 'ليلى', client_code: 'C-7', actor: 'منى', created_at: '2026-11-18T10:00:00Z', ...over });
const auditHook = state => () => ({ rows: [], total: 0, page: 1, loading: false, failed: false, load: async () => {}, ...state });

test('the audit log: the action and both statuses read in Arabic — never «paid» or «pending» — the amount in pounds, the actor, and the total of records', t => {
  const rows = [auditRow('1', 'create', { new_status: 'pending' }), auditRow('2', 'update', { old_status: 'pending', new_status: 'paid' }), auditRow('3', 'delete', { old_status: 'paid', new_status: 'refunded', amount: null }), auditRow('4', 'update', { old_status: 'failed', new_status: null })];
  const view = drawn('AuditLogPanel.tsx', 'AuditLogPanel', { useLog: auditHook({ rows, total: 4 }) });
  if (skip(t, view)) return;
  const { text } = view;
  assert.match(text, /إجمالي: 4 سجل/);
  assert.match(text, /إنشاء/); assert.match(text, /تعديل/); assert.match(text, /حذف/);
  assert.match(text, /معلق/); assert.match(text, /مدفوع/); assert.match(text, /مسترجع/); assert.match(text, /فشل/);
  assert.match(text, /2,500 ج\.م/);
  assert.match(text, /ليلى/); assert.match(text, /C-7/); assert.match(text, /منى/);
  assert.doesNotMatch(text, /\b(pending|paid|failed|refunded|create|update|delete)\b/, 'no status or action code on the screen');
  assert.doesNotMatch(text, /صفحة 1 من/, 'one page: no pager');
});

test('the audit log: a long log pages by 50, nothing found, loading and a failed load differ, and the clear-filters button is offered only with a filter', t => {
  const paged = drawn('AuditLogPanel.tsx', 'AuditLogPanel', { useLog: auditHook({ rows: [auditRow('1', 'create')], total: 120, page: 2 }) });
  if (skip(t, paged)) return;
  assert.match(paged.text, /صفحة 2 من 3/);
  assert.match(paged.text, /السابق/); assert.match(paged.text, /التالي/);
  assert.doesNotMatch(paged.text, /مسح الفلاتر/, 'no filter set');
  assert.match(drawn('AuditLogPanel.tsx', 'AuditLogPanel', { useLog: auditHook({}) }).text, /لا توجد سجلات تدقيق/);
  const failed = drawn('AuditLogPanel.tsx', 'AuditLogPanel', { useLog: auditHook({ failed: true }) }).text;
  assert.match(failed, /تعذر تحميل سجل التدقيق/);
  assert.doesNotMatch(failed, /لا توجد سجلات تدقيق/, 'a failed load is not «no records»');
  assert.doesNotMatch(drawn('AuditLogPanel.tsx', 'AuditLogPanel', { useLog: auditHook({ loading: true }) }).text, /لا توجد سجلات تدقيق/);
});

// ── الملخص المالي ──
const sections = {
  money: { range: { from: '2026-11-01', to: '2026-11-18', days: 18, prevFrom: '2026-10-14', prevTo: '2026-10-31' }, revenue: { total: 150000, course: 100000, certificates: 10000, previous: 120000, change: 25, payments: 60, average: 2500 }, expenses: { total: 50000, previous: 40000, change: 25 }, net: { total: 100000, previous: 80000, change: 25 }, bookings: 30, byDay: 'day', series: [{ key: '2026-11-01', revenue: 5000, expenses: 1000 }], byBranch: [{ branch: 'DAQQI', label: 'الدقي', egp: 90000, payments: 30 }], expensesByCategory: [{ label: 'رواتب', egp: 30000 }], topCourses: [{ title: 'دبلوم الإرشاد', bookings: 12, egp: 70000 }] },
  collection: { due: { count: 10, egp: 40000, paidEgp: 30000, paidCount: 8, rate: 75 }, overdue: { count: 6, clients: 4, egp: 18000 }, aging: [{ key: '1-30', label: '1-30 يوم', count: 3, egp: 8000 }], topLate: [] },
  finance: { byMethod: [{ label: 'انستا باي', egp: 100000, payments: 40 }], byType: [{ label: 'كورسات', egp: 100000, payments: 40 }], waiting: { payments: { count: 3, egp: 4500 }, orders: 2, proofs: 4, refunds: { count: 1, egp: 900 } }, books: { unposted: 2, unpostedEgp: 1500 }, boxes: { totalEgp: 70000, unplacedEgp: 2000, top: [{ method: 'خزنة الدقي', balance: 50000 }] } },
};
const sectionHook = (overrides = {}) => section => ({ data: sections[section], error: '', loading: false, ...(overrides[section] || {}) });

test('the summary: the five headline cards from the server’s figures, the margin, what waits for the accountant, and each block with its own rows', t => {
  const view = drawn('FinancialSummaryPanel.tsx', 'FinancialSummaryPanel', { useSectionData: sectionHook() }, { router: true });
  if (skip(t, view)) return;
  const { text } = view;
  assert.match(text, /من 2026-11-01 إلى 2026-11-18 \(18 يوم\) — مقارنة بـ 2026-10-14 → 2026-10-31/);
  assert.match(text, /الداخل \(تحصيل\) 150,000 ج\.م/);
  assert.match(text, /60 دفعة/);
  assert.match(text, /المصروفات 50,000 ج\.م/);
  assert.match(text, /الصافي 100,000 ج\.م .*هامش 67%/);
  assert.match(text, /رصيد الخزائن 70,000 ج\.م/);
  assert.match(text, /فلوس مستنية تحديد خزنة: 2,000 ج\.م/);
  assert.match(text, /متأخرين \(مدفعوش من 28 يوم\) 18,000 ج\.م 4 عميل عليهم فلوس — نفس رقم لوحة الإدارة وفريق الأونلاين/);
  assert.match(text, /3 دفعة مستنية تأكيد المحاسب \(4,500 ج\.م\)/);
  // Two queues, each named: the desk payments for the accountant, and the receipts the clients sent (the «إيصالات التحويل» badge) — 17 Dec 2026 live test.
  assert.match(text, /2 طلب من الموقع مستني المراجعة/);
  assert.match(text, /4 إيصال تحويل من العملاء مستني المراجعة/);
  assert.match(text, /1 طلب استرداد مستني \(900 ج\.م\)/);
  assert.match(text, /2 دفعة في الفترة مش مترحّلة للدفاتر \(1,500 ج\.م\)/);
  assert.match(text, /أقساط مستحقة في الفترة 40,000 ج\.م/);
  assert.match(text, /اتحصّل منها 75%/);
  assert.match(text, /الدقي 90,000 ج\.م/);
  assert.match(text, /دبلوم الإرشاد 70,000 ج\.م/);
  assert.match(text, /انستا باي 100,000 ج\.م \(40\)/);
  assert.doesNotMatch(text, /NaN|undefined/);
});

test('the summary: under a branch filter the boxes are the main accounts’ alone and say so; before the answer the cards read «…» and the header says it is loading; a failed block says why', t => {
  const branch = drawn('FinancialSummaryPanel.tsx', 'FinancialSummaryPanel', { useSectionData: sectionHook({ finance: { data: { ...sections.finance, boxes: null, waiting: { payments: { count: 0, egp: 0 }, refunds: { count: 0, egp: 0 } }, books: { unposted: 0, unpostedEgp: 0 } } } }) }, { router: true });
  if (skip(t, branch)) return;
  assert.match(branch.text, /للحسابات الرئيسية/);
  assert.match(branch.text, /أرصدة الخزائن في الحسابات الرئيسية بس \(مش مع فلتر فرع\)/);
  assert.doesNotMatch(branch.text, /دفعة مستنية تأكيد المحاسب|طلب استرداد مستني|مش مترحّلة/, 'nothing waiting: no warning chips');
  const waiting = drawn('FinancialSummaryPanel.tsx', 'FinancialSummaryPanel', { useSectionData: () => ({ data: null, error: '', loading: true }) }, { router: true }).text;
  assert.match(waiting, /بتتحمل…/);
  assert.match(waiting, /الداخل \(تحصيل\) …/);
  const failed = drawn('FinancialSummaryPanel.tsx', 'FinancialSummaryPanel', { useSectionData: sectionHook({ collection: { data: null, error: 'تعذر التحميل' } }) }, { router: true }).text;
  assert.match(failed, /تعذر التحميل/);
  assert.match(failed, /متأخرين \(مدفعوش من 28 يوم\) …/);
});
