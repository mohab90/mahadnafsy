'use strict';
// «فريق وتقارير X» (Sales, Online, Customer service, HR): how a cell reads, how the team is ordered, and the table drawn from a known answer.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { renderAdmin } = require('./_renderAdmin');

const rules = renderAdmin('admin/pages/dashboard/tabs/management/team-hub/teamHubRules.ts');
const view = renderAdmin('admin/pages/dashboard/tabs/management/team-hub/TeamHubTable.tsx', { automaticJsx: true });
const skip = !rules && 'admin dependencies are not installed';

const hub = (over = {}) => ({
  dept: 'sales', title: 'فريق وتقارير المبيعات', from: '2026-11-01', to: '2026-11-18', previous: { from: '2026-10-14', to: '2026-10-31' },
  kpis: [], columns: [{ key: 'revenue', label: 'المبيعات', format: 'egp', trend: true }, { key: 'late', label: 'متأخر', format: 'int', bad: true }],
  rows: [
    { id: 'a', name: 'نور', rank: 2, group: 'ب', revenue: 5000, late: 0, drill: true, changes: { revenue: 10 } },
    { id: 'b', name: 'سلمى', rank: 1, group: 'أ', revenue: 9000, late: 3 },
    { id: 'c', name: 'هدى', rank: null, group: 'أ', revenue: 100, late: 1 },
  ],
  groups: [{ label: 'أ', totals: { revenue: 9100, late: 4 } }, { label: 'ب', totals: { revenue: 5000, late: 0 } }], ...over,
});

test('a cell reads by its format: dash for nothing, percent, pounds, minutes then hours, one decimal for a rating', { skip }, () => {
  const { formatCell } = rules.module;
  assert.equal(formatCell(null, 'int'), '—'); assert.equal(formatCell(undefined, 'egp'), '—');
  assert.equal(formatCell(45, 'pct'), '45%'); assert.equal(formatCell(0, 'pct'), '0%');
  assert.match(formatCell(1500, 'egp'), /^[\d٠-٩,٬.]+ ج\.م$/);
  assert.match(formatCell(90, 'minutes'), /^90 دقيقة$/); assert.equal(formatCell(119, 'minutes'), '119 دقيقة'); assert.equal(formatCell(120, 'minutes'), '2 ساعة'); assert.equal(formatCell(150, 'minutes'), '3 ساعة');
  assert.equal(formatCell(4, 'rating'), '4.0'); assert.equal(formatCell('4.25', 'rating'), '4.3');
});

test('the first click on a heading sorts from the highest, the second turns it, another heading starts again', { skip }, () => {
  const { nextSort } = rules.module;
  assert.deepEqual(nextSort(null, 'revenue'), { key: 'revenue', desc: true });
  assert.deepEqual(nextSort({ key: 'revenue', desc: true }, 'revenue'), { key: 'revenue', desc: false });
  assert.deepEqual(nextSort({ key: 'revenue', desc: false }, 'revenue'), { key: 'revenue', desc: true });
  assert.deepEqual(nextSort({ key: 'revenue', desc: false }, 'late'), { key: 'late', desc: true });
});

test('ranked by default (unranked last, then by group), by the column when one is picked; the answer is not mutated', { skip }, () => {
  const { orderRows } = rules.module;
  const rows = hub().rows;
  assert.deepEqual(orderRows(rows, null).map(r => r.id), ['b', 'a', 'c']);
  assert.deepEqual(orderRows(rows, { key: 'revenue', desc: true }).map(r => r.id), ['b', 'a', 'c']);
  assert.deepEqual(orderRows(rows, { key: 'revenue', desc: false }).map(r => r.id), ['c', 'a', 'b']);
  assert.deepEqual(orderRows(rows, { key: 'late', desc: true }).map(r => r.id), ['b', 'c', 'a']);
  assert.deepEqual(rows.map(r => r.id), ['a', 'b', 'c'], 'the original order is kept');
  assert.deepEqual(orderRows([{ id: 'x', name: 'x', revenue: null }, { id: 'y', name: 'y', revenue: 3 }], { key: 'revenue', desc: true }).map(r => r.id), ['y', 'x'], 'a missing figure counts as zero');
});

test('a group heading goes before the first row of each group, and only in the default order', { skip }, () => {
  const { startsGroup } = rules.module;
  const rows = [{ group: 'أ' }, { group: 'أ' }, { group: 'ب' }];
  assert.deepEqual([0, 1, 2].map(i => startsGroup(rows, i, false, true)), [true, false, true]);
  assert.deepEqual([0, 1, 2].map(i => startsGroup(rows, i, true, true)), [false, false, false], 'sorted: no headings');
  assert.deepEqual([0, 1, 2].map(i => startsGroup(rows, i, false, false)), [false, false, false], 'no groups: no headings');
});

test('the two addresses carry the department, the period and the person', { skip }, () => {
  const { teamHubUrl, teamPersonUrl } = rules.module;
  assert.equal(teamHubUrl('support', '2026-11-01', '2026-11-18'), '/admin/team-hub/support?from=2026-11-01&to=2026-11-18');
  assert.equal(teamPersonUrl('hr', 'st 1', '2026-11-01', '2026-11-18'), '/admin/team-hub/hr/person/st%201?from=2026-11-01&to=2026-11-18');
});

test('the table draws the ranked team with group headings and totals, red for a bad figure above zero, and the list behind an open person', { skip: skip || !view }, () => {
  const { TeamHubTable } = view.module; const { orderRows } = rules.module;
  const draw = props => view.markup(view.React.createElement(TeamHubTable, { hub: hub(), rows: orderRows(hub().rows, null), loading: false, sort: null, sortBy() {}, open: null, drill: null, toggle() {}, ...props }));
  const html = draw({});
  assert.ok(html.indexOf('سلمى') < html.indexOf('نور') && html.indexOf('نور') < html.indexOf('هدى'), 'ranked');
  assert.match(html, /إجمالي أ/); assert.match(html, /إجمالي ب/); assert.match(html, /colSpan="4"[^>]*>أ</);
  assert.match(html, /text-red-600[^>]*>3</, 'a bad figure above zero is red');
  assert.doesNotMatch(html, /text-red-600[^>]*>0</, 'zero is not');
  const sorted = draw({ sort: { key: 'revenue', desc: true } });
  assert.doesNotMatch(sorted, /colSpan="4"[^>]*>أ</, 'no group headings when sorted by a column');
  const opened = draw({ open: 'a', drill: [{ day: '2026-11-10', text: 'حجز كورس' }] });
  assert.match(opened, /team-hub-drill/); assert.match(opened, /حجز كورس/);
  assert.match(draw({ open: 'a', drill: null }), /بتتحمل…/); assert.match(draw({ open: 'a', drill: [] }), /مفيش تفاصيل في الفترة دي/);
  assert.match(draw({ hub: hub({ rows: [], groups: [] }), rows: [] }), /مفيش موظفين في الفريق ده/);
  assert.match(draw({ hub: hub({ note: 'الأرقام بالجنيه' }) }), /الأرقام بالجنيه/);
});
