'use strict';
/**
 * The employee's profile page was one 650-line file; its tabs are components now (admin/pages/staff-profile/). Each is drawn here from the figures the server sends
 * (GET /admin/hr/staff/:id/activity), so a tab that loses a number, a label or the commission line is seen.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { renderAdmin } = require('./_renderAdmin');

const perf = (over = {}) => ({
  total: 40, today: 2, yesterday: 3, week: 9, month: 20, converted: 10, convertedMonth: 4, lost: 3, pending: 12, contacted: 8, noAnswer: 5, notInterested: 2, interested: 7,
  revTotal: 30000, revToday: 1000, revYest: 0, revWeek: 4000, revMonth: 9000, commission: 3000,
  callsTotal: 1234, callsToday: 5, callsYest: 6, callsWeek: 30, callsMonth: 90, bookingsTotal: 11,
  comms: [
    { id: 'c1', type: 'call', date: '2026-11-10T10:00:00Z', notes: 'اتصلت بيه', outcome: 'هيحجز', leadId: 'l1', leadName: 'عميل', leadPhone: '1' },
    { id: 'c2', type: 'whatsapp', date: '2026-11-09T10:00:00Z', notes: '🔄 تغيير الحالة: جديد → مهتم', leadId: 'l2', leadName: 'تاني', leadPhone: '2' },
    { id: 'c3', type: 'other', date: '2026-11-08T10:00:00Z', leadId: 'l3', leadName: 'تالت', leadPhone: '3' },
  ],
  bookings: [{ id: 'b1', amount: 2500, currency: 'EGP', at: '2026-11-10T10:00:00Z', note: 'دفعة أولى', paymentType: 'COURSE', subName: 'مشتركة أولى', subId: 's1' }],
  callsByDay: {}, conversionsByDay: {}, ...over,
});

const load = file => renderAdmin(`admin/pages/staff-profile/${file}`);
const draw = (r, name, props) => r.markup(r.React.createElement(r.module[name] || r.module.default, props));

test('the reports tab shows the periods, the conversion rate, the totals and both charts', t => {
  const r = load('StaffReportsTab.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const html = draw(r, 'default', { perf: perf(), commissionPct: 10 });
  for (const text of ['اليوم', 'بالأمس', 'الأسبوع', 'الشهر', 'الإجمالي', 'إجمالي تحوّل', '25%', 'معدل التحويل', 'توزيع حالات الليدز', 'غير مهتم / خسارة', 'المكالمات — آخر 7 أيام', 'التحويلات لحجوزات — آخر 7 أيام']) {
    assert.ok(html.includes(text), text);
  }
  assert.match(html, /1,?234/, 'the contacts total');
  assert.match(html, /عمولة: 100 ج/, 'the commission under today\'s revenue (10% of 1,000)');
  assert.match(html, /عمولة إجمالية/);
  assert.equal((html.match(/<svg/g) || []).length, 2);
  assert.equal(r.module.conversionRate({ total: 0, converted: 0 }), 0);
  assert.equal(r.module.conversionRate({ total: 3, converted: 1 }), 33);
});

test('with no revenue the reports tab says so, and with no commission it leaves the commission out', t => {
  const r = load('StaffReportsTab.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const none = draw(r, 'default', { perf: perf({ revTotal: 0, revToday: 0, revWeek: 0, revMonth: 0 }), commissionPct: 0 });
  assert.match(none, /لا يوجد إيراد مسجل/);
  const plain = draw(r, 'default', { perf: perf(), commissionPct: 0 });
  assert.doesNotMatch(plain, /عمولة/);
});

test('the activity tab lists the contacts, names their kind and marks a status change', t => {
  const r = load('StaffActivityTab.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const html = draw(r, 'default', { perf: perf() });
  assert.match(html, /سجل النشاط الكامل/);
  assert.match(html, /1,?234 إجراء/);
  for (const text of ['مكالمة', 'واتساب', 'ملاحظة', 'تغيير حالة', 'النتيجة: هيحجز', 'هذا الأسبوع', 'هذا الشهر']) assert.ok(html.includes(text), text);
  assert.match(draw(r, 'default', { perf: perf({ comms: [] }) }), /لا يوجد سجل نشاط بعد/);
});

test('the bookings tab shows the revenue periods with commission and each payment', t => {
  const r = load('StaffBookingsTab.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const html = draw(r, 'default', { perf: perf(), commissionPct: 5, roundProgress: null });
  assert.match(html, /سجل الحجوزات والإيرادات/);
  assert.match(html, /11 دفعة/);
  assert.match(html, /مشتركة أولى/);
  assert.match(html, /2,?500 EGP/);
  assert.match(html, /عمولة: 50 ج/, '5% of today\'s 1,000');
  assert.match(draw(r, 'default', { perf: perf({ bookings: [] }), commissionPct: 0, roundProgress: null }), /لا توجد حجوزات مسجلة بعد/);
});

test('the hero names the role, the tenure, the commission and the headline figures, and shows delete only when allowed', t => {
  const r = load('StaffProfileHero.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const staff = { id: 's1', name: 'منى أحمد', role: 'sales', phone: '01012345678', email: 'mona@example.test', joinedAt: new Date(Date.now() - 400 * 86400000).toISOString(), status: 'inactive' };
  const profile = { lifetime: { revenue: 50000, bookings: 12, calls: 300 }, today: { calls: 7 }, rank: { position: 2, outOf: 9 } };
  const base = { staff, profile, commissionPct: 8, canDelete: true, deleting: false, onBack() {}, onList() {}, onMessage() {}, onDelete() {} };
  const html = draw(r, 'default', base);
  for (const text of ['منى أحمد', 'غير نشط', 'منضم منذ 1 سنة', 'عمولة 8%', 'إيراد كلي', 'مكالمة اليوم', '#2', 'من 9 في الفريق', 'حذف', 'رسالة']) assert.ok(html.includes(text), text);
  assert.doesNotMatch(draw(r, 'default', { ...base, canDelete: false }), /title="حذف الموظف"/);
  assert.equal(r.module.getTenure('not a date'), '');
});

test('the overview tab says it is loading, shows an error, and with a profile lists the lifetime cards', t => {
  const r = load('StaffOverviewTab.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const base = { staffId: 's1', staffName: 'منى', profile: null, loading: false, error: '', notify() {} };
  assert.match(draw(r, 'default', { ...base, loading: true }), /جاري تحميل ملف الأداء/);
  assert.match(draw(r, 'default', { ...base, error: 'تعذر تحميل ملف الأداء' }), /تعذر تحميل ملف الأداء/);
  const cards = r.module.lifetimeCards({ lifetime: { revenue: 1000, bookings: 2, calls: 9, leads: 4, converted: 1, biggestSale: 700, bestMonth: null } });
  assert.deepEqual(cards.map(card => card.label), ['إجمالي الإيراد المحقق', 'إجمالي المكالمات', 'معدل التحويل', 'أكبر عملية بيع']);
  assert.equal(cards[2].value, '25%');
  assert.equal(cards[3].hint, '—');
  assert.equal(r.module.lifetimeCards({ lifetime: { revenue: 0, bookings: 0, calls: 0, leads: 0, converted: 0, biggestSale: 0, bestMonth: null } })[2].value, '—');
});

test('the tab list keeps its eight tabs in order, with the open-task count on «المهام»', t => {
  const r = load('staffTabs.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  assert.deepEqual(r.module.STAFF_TABS, ['overview', 'reports', 'messages', 'tasks', 'attendance', 'activity', 'bookings', 'settings']);
  const tabs = r.module.buildStaffTabs({ tasks: { todo: 2, inProgress: 3, done: 1, overdue: 0 } });
  assert.deepEqual(tabs.map(tab => tab.key), r.module.STAFF_TABS);
  assert.equal(tabs.find(tab => tab.key === 'tasks').badge, 5);
  assert.equal(r.module.buildStaffTabs(null).find(tab => tab.key === 'tasks').badge, undefined, 'a payload without the tasks section does not crash the page');
});
