'use strict';
/**
 * «مركز الأونلاين والتحصيل» (admin/pages/dashboard/tabs/OnlineTeamTab.tsx) was 864 lines of money, targets and charts in one component. The rules are a model
 * (online-team/onlineTeamModel.ts) and the data a hook now; the four sections and the two small drawings are components. The rules are run here with the
 * cases that cost money when wrong: currencies never added, a failed save never shown as saved, a commission only once a target exists.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { bundle } = require('./support/repo');
const { renderAdmin } = require('./_renderAdmin');

const model = bundle('admin/pages/dashboard/tabs/online-team/onlineTeamModel.ts');
const skip = !model && 'admin dependencies are not installed here';

test('money is written short, a share never passes its whole, and nothing of nothing is zero', { skip }, () => {
  const { fmtMoney, pct, progressTone, medal } = model;
  assert.equal(fmtMoney(0), '0');
  assert.equal(fmtMoney(999), '999');
  assert.equal(fmtMoney(1000), '1.0ك');
  assert.equal(fmtMoney(15400), '15.4ك');
  assert.equal(fmtMoney(2_500_000), '2.5م');
  assert.equal(pct(5, 0), 0, 'no target is no share, not a division by zero');
  assert.equal(pct(0, 10), 0);
  assert.equal(pct(5, 10), 50);
  assert.equal(pct(1, 3), 33);
  assert.equal(pct(30, 10), 100, 'beating the target stays at 100');
  assert.equal(progressTone(100), 'done');
  assert.equal(progressTone(99), 'ok');
  assert.equal(progressTone(60), 'ok');
  assert.equal(progressTone(59), 'behind');
  assert.deepEqual([0, 1, 2, 3, 9].map(medal), ['🥇', '🥈', '🥉', '4.', '10.']);
});

test('currencies are kept apart: nothing is added across them, an unknown one is left out, and an empty list is a dash', { skip }, () => {
  const { emptyCurrencyAmounts, addCurrencyAmount, formatCurrencyAmounts, overdueAmounts } = model;
  const amounts = emptyCurrencyAmounts();
  addCurrencyAmount(amounts, 'egp', 1500);
  addCurrencyAmount(amounts, 'EGP', 2500);
  addCurrencyAmount(amounts, 'SAR', 300);
  addCurrencyAmount(amounts, '', 100);
  addCurrencyAmount(amounts, undefined, 50);
  addCurrencyAmount(amounts, 'EUR', 999);
  addCurrencyAmount(amounts, 'USD', 'not a number');
  assert.deepEqual(amounts, { EGP: 4150, SAR: 300, USD: 0 }, 'an empty currency is Egyptian; EUR is nobody’s; a bad amount is nothing');
  assert.equal(formatCurrencyAmounts(amounts), '4.2ك EGP · 300 SAR');
  assert.equal(formatCurrencyAmounts(emptyCurrencyAmounts()), '—');
  assert.deepEqual(overdueAmounts({ SAR: 7 }), { EGP: 0, SAR: 7, USD: 0 });
  assert.deepEqual(overdueAmounts(undefined), { EGP: 0, SAR: 0, USD: 0 });
});

test('a team is the staff list’s active members of the role plus the ones the server names, each once', { skip }, () => {
  const { teamOf } = model;
  const staff = [
    { id: 'a', name: 'أ', role: 'support', status: 'active' }, { id: 'b', name: 'ب', role: 'SUPPORT', status: 'Active' },
    { id: 'c', name: 'ج', role: 'support', status: 'inactive' }, { id: 'd', name: 'د', role: 'collection', status: 'active' },
    { id: 'e', name: 'هـ', role: 'support' },
  ];
  assert.deepEqual(teamOf(staff, 'support').map(s => s.id), ['a', 'b', 'e'], 'the role in any case, a missing status is active, an inactive one is out');
  const joined = teamOf(staff, 'support', [{ id: 'a', name: 'أ' }, { id: 'z', name: 'ز' }]);
  assert.deepEqual(joined.map(s => s.id), ['a', 'b', 'e', 'z'], 'a member the server names is added once');
  assert.deepEqual(joined[3], { id: 'z', name: 'ز', role: 'support', status: 'active' });
  assert.deepEqual(teamOf([], 'collection', [{ id: 'q', name: 'ق' }]).map(s => s.id), ['q'], 'a role that cannot read the staff list still sees its team');
  assert.deepEqual(teamOf([], 'collection'), []);
});

test('each person’s period: clients first for the online team, money first for collection, a commission only once a target is set', { skip }, () => {
  const { onlineStatsOf, collectionStatsOf } = model;
  const summary = {
    staff: {
      a: { subs: 4, csSubs: 0, paymentsCount: 2, revenue: 1000, collected: 0, overdueCount: 0, overdueByCurrency: {} },
      b: { subs: 9, csSubs: 0, paymentsCount: 5, revenue: 4000, collected: 0, overdueCount: 0, overdueByCurrency: {} },
      c: { subs: 0, csSubs: 12, paymentsCount: 0, revenue: 0, collected: 20000, overdueCount: 3, overdueByCurrency: { EGP: 1500, SAR: 200 } },
      d: { subs: 0, csSubs: 3, paymentsCount: 0, revenue: 0, collected: 50000, overdueCount: 0, overdueByCurrency: {} },
    },
  };
  const online = onlineStatsOf([{ id: 'a' }, { id: 'b' }, { id: 'nobody' }], summary, { a: 10 });
  assert.deepEqual(online.map(s => s.staff.id), ['b', 'a', 'nobody'], 'the most clients first');
  assert.equal(online[1].target, 10);
  assert.deepEqual([online[2].subsCount, online[2].revenue, online[2].paymentsCount], [0, 0, 0], 'a member the summary does not know is zeros, not an error');
  assert.equal(onlineStatsOf([{ id: 'a' }], null, {})[0].subsCount, 0, 'before the summary arrives');

  const team = [{ id: 'c', commissionRate: 5 }, { id: 'd', commissionRate: 5 }, { id: 'e' }];
  const collection = collectionStatsOf(team, summary, { c: 40000 });
  assert.deepEqual(collection.map(s => s.staff.id), ['d', 'c', 'e'], 'the most collected first');
  assert.equal(collection[1].commissionEarned, 1000, '5% of 20,000 once a target is set');
  assert.equal(collection[0].commissionEarned, 0, 'no target set, no commission worked out');
  assert.deepEqual(collection[1].overdueByCurrency, { EGP: 1500, SAR: 200, USD: 0 });
  assert.equal(collection[2].commissionEarned, 0);
  assert.equal(collectionStatsOf([{ id: 'c', commissionRate: null }], summary, { c: 1 })[0].commissionEarned, 0, 'no rate, no commission');
});

test('the month’s targets: a collection officer’s is money, anyone else’s is clients', { skip }, () => {
  const { targetsFromRows } = model;
  const roles = { a: 'collection', b: 'support' };
  const rows = [
    { staffId: 'a', revenueTarget: 30000, leadsTarget: 5 }, { staffId: 'b', revenueTarget: 1, leadsTarget: 40 },
    { staffId: 'ghost', revenueTarget: 7, leadsTarget: 8 }, { staffId: 'a2', revenueTarget: 'x', leadsTarget: null },
  ];
  assert.deepEqual(targetsFromRows(rows, id => roles[id]), { a: 30000, b: 40, ghost: 8, a2: 0 });
  assert.deepEqual(targetsFromRows([], () => undefined), {});
});

test('saving targets sends only what changed, to the right field, and a failure is told and not shown as saved', { skip }, async () => {
  const { pendingTargetSaves, settleTargetSaves } = model;
  const online = [{ id: 'o1', name: 'منى' }, { id: 'o2', name: 'علي' }];
  const collection = [{ id: 'c1', name: 'سارة' }];
  const saved = { o1: 10, o2: 20, c1: 5000 };
  const same = pendingTargetSaves(online, collection, { ...saved }, saved, '2026-11');
  assert.deepEqual(same, [], 'nothing changed, nothing sent');
  const pending = pendingTargetSaves(online, collection, { o1: 12, o2: 20, c1: 6000 }, saved, '2026-11');
  assert.deepEqual(pending.map(p => p.body), [
    { staffId: 'o1', period: '2026-11', leadsTarget: 12 },
    { staffId: 'c1', period: '2026-11', revenueTarget: 6000 },
  ], 'a leads target for the online team, a revenue target for collection');
  assert.deepEqual(pendingTargetSaves(online, [], { o1: 0 }, saved, '2026-11').map(p => p.body.leadsTarget), [0, 0], 'a cleared box is a zero target; an untouched one that was set is cleared too');

  const results = [{ status: 'fulfilled', value: {} }, { status: 'rejected', reason: new Error('403') }];
  const { next, failed } = settleTargetSaves(pending, results, { o1: 12, o2: 20, c1: 6000 }, saved);
  assert.deepEqual(next, { o1: 12, o2: 20, c1: 5000 }, 'what landed is applied; what failed keeps the figure the database holds');
  assert.deepEqual(failed, ['سارة']);
  const allOk = settleTargetSaves(pending, [{ status: 'fulfilled' }, { status: 'fulfilled' }], { o1: 12, c1: 6000 }, saved);
  assert.deepEqual(allOk.failed, []);
  assert.equal(allOk.next.c1, 6000);
  assert.deepEqual(saved, { o1: 10, o2: 20, c1: 5000 }, 'the saved targets are not changed in place');
  assert.deepEqual(settleTargetSaves([{ staff: { id: 'x' }, body: {} }], [{ status: 'rejected' }], {}, {}).failed, ['x'], 'a person with no name is named by their id');
});

test('the week chart keeps the month and day, and the line of the day is the same for the whole weekday', { skip }, () => {
  const { chartData, motivationOf, MOTIVATE_ONLINE, MOTIVATE_COLLECTION } = model;
  assert.deepEqual(chartData([{ day: '2026-11-17', value: 300 }]), [{ label: '11-17', value: 300 }]);
  assert.deepEqual(chartData(undefined), []);
  assert.equal(motivationOf(MOTIVATE_ONLINE, 0), MOTIVATE_ONLINE[0]);
  assert.equal(motivationOf(MOTIVATE_ONLINE, 4), MOTIVATE_ONLINE[0], 'it wraps');
  assert.equal(motivationOf(MOTIVATE_COLLECTION, 6), MOTIVATE_COLLECTION[2]);
  assert.equal(motivationOf(MOTIVATE_COLLECTION, -1), MOTIVATE_COLLECTION[3], 'never undefined');
});

const drawn = (file, name, props) => {
  let r = null;
  try { r = renderAdmin(`admin/pages/dashboard/tabs/online-team/${file}`, { automaticJsx: true }); } catch { r = null; }
  if (!r) return null;
  return r.markup(r.React.createElement(r.module[name], props));
};
const person = (id, name, extra = {}) => ({ id, name, ...extra });

test('the overview shows the period’s money, the overdue by currency and the two weeks’ charts', t => {
  const html = drawn('OnlineOverviewSection.tsx', 'OnlineOverviewSection', {
    paidThisPeriod: 125000, overdueInstallments: 7, overdueByCurrency: { EGP: 12000, SAR: 0, USD: 300 }, paymentsInPeriod: 31, activeClients: 412,
    weeklyChartData: [{ label: '11-16', value: 100 }, { label: '11-17', value: 300 }], collectionChartData: [{ label: '11-16', value: 50 }],
    onlineTeam: [person('a', 'منى أحمد')], collectionTeam: [], onlineStats: [{ staff: person('a', 'منى أحمد'), paymentsCount: 2, revenue: 100, subsCount: 9, target: 10 }], collectionStats: [],
  });
  if (html === null) return t.skip('admin dependencies are not installed here');
  assert.match(html, /125\.0ك/);
  assert.match(html, /12\.0ك EGP · 300 USD/, 'a currency each, none added into another');
  assert.match(html, /412/);
  assert.match(html, /منى أحمد/);
  assert.match(html, /90%/, 'her share of her target');
  assert.match(html, /لا يوجد فريق تحصيل نشط/, 'an empty team says so');
  assert.match(html, /إيرادات آخر 7 أيام/);
});

test('the targets page lets a manager edit and nobody else, and says «أنجز» when a target is reached', t => {
  const stat = { staff: person('a', 'منى أحمد'), paymentsCount: 0, revenue: 0, subsCount: 12, target: 10 };
  const coll = { staff: person('c', 'سارة', { commissionRate: 5 }), subsCount: 4, overdueCount: 0, overdueByCurrency: { EGP: 0, SAR: 0, USD: 0 }, collected: 8000, target: 10000, commissionEarned: 400 };
  const base = { month: '2026-11', canManageTargets: false, editMode: false, onStartEdit() {}, onSave() {}, onCancel() {}, editingTargets: {}, onTarget() {}, onlineStats: [stat], collectionStats: [coll] };
  const view = drawn('TargetsSection.tsx', 'TargetsSection', base);
  if (view === null) return t.skip('admin dependencies are not installed here');
  assert.doesNotMatch(view, /تعديل الأهداف/, 'a collection officer does not get a button every save of which is refused');
  assert.match(view, /أنجز/);
  assert.match(view, /هدف: 10/);
  assert.match(view, /عمولة متوقعة: 400 ج/);
  assert.match(view, /من 10 هدف/);
  assert.match(view, /من 10\.0ك ج هدف/);
  const manager = drawn('TargetsSection.tsx', 'TargetsSection', { ...base, canManageTargets: true });
  assert.match(manager, /تعديل الأهداف/);
  const editing = drawn('TargetsSection.tsx', 'TargetsSection', { ...base, canManageTargets: true, editMode: true, editingTargets: { a: 10, c: 10000 } });
  assert.match(editing, /حفظ/);
  assert.match(editing, /placeholder="الهدف \(عميل\)"/);
  assert.match(editing, /value="10000"/);
  assert.doesNotMatch(editing, /تعديل الأهداف/);
});

test('the collection page raises the alert only when something is overdue, and the member card shows its overdue money by currency', t => {
  const coll = { staff: person('c', 'سارة', { commissionRate: 5 }), subsCount: 4, overdueCount: 3, overdueByCurrency: { EGP: 1500, SAR: 200, USD: 0 }, collected: 8000, target: 0, commissionEarned: 0 };
  const base = { team: [coll.staff], stats: [coll], overdueInstallments: 3, overdueByCurrency: { EGP: 1500, SAR: 200, USD: 0 } };
  const html = drawn('CollectionMembersSection.tsx', 'CollectionMembersSection', base);
  if (html === null) return t.skip('admin dependencies are not installed here');
  assert.match(html, /3 قسط متأخر يحتاج متابعة/);
  assert.match(html, /1\.5ك EGP · 200 SAR/);
  assert.match(html, /5% عمولة/);
  const calm = drawn('CollectionMembersSection.tsx', 'CollectionMembersSection', { ...base, overdueInstallments: 0, stats: [{ ...coll, overdueCount: 0 }] });
  assert.doesNotMatch(calm, /يحتاج متابعة/);
  const empty = drawn('CollectionMembersSection.tsx', 'CollectionMembersSection', { ...base, team: [], stats: [], overdueInstallments: 0 });
  assert.match(empty, /لا يوجد موظفين بدور &quot;تحصيل&quot; نشطين/);
});
