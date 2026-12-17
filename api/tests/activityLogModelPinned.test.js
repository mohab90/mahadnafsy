'use strict';
/**
 * «سجل النظام» (admin/pages/dashboard/tabs/ActivityTab.tsx) held its words, its query, its CSV, its backup and its page logic in one 297-line component. They are a
 * model (activity-log/activityLogModel.ts), a data hook, a filter panel and a column list now. The rules are run here; the panel and the columns are drawn.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { bundle } = require('./support/repo');
const { renderAdmin } = require('./_renderAdmin');

const model = bundle('admin/pages/dashboard/tabs/activity-log/activityLogModel.ts');
const skip = !model && 'admin dependencies are not installed here';

test('an action reads in words, and one the log has no word for reads «إجراء» — never its code, never a property of Object', { skip }, () => {
  const { actionLabel, actionClass } = model;
  assert.equal(actionLabel('create'), 'إضافة');
  assert.equal(actionLabel('refund_approved'), 'استرداد');
  assert.equal(actionLabel('certificate_edited'), 'تعديل شهادة');
  for (const unknown of ['something_new', '', undefined, 'constructor', '__proto__', 'toString']) assert.equal(actionLabel(unknown), 'إجراء', String(unknown));
  assert.match(actionClass('delete'), /red/);
  assert.match(actionClass('login'), /purple/);
  for (const unknown of ['refund_approved', 'constructor', undefined]) assert.equal(actionClass(unknown), 'border-gray-200 bg-gray-50 text-gray-700', String(unknown));
});

test('a page of the log asks only for the filters that are set, from where the last one ended', { skip }, () => {
  const { logQuery, NO_FILTERS, anyFilter, PAGE } = model;
  assert.equal(PAGE, 200);
  assert.equal(logQuery(NO_FILTERS, 0).toString(), 'limit=200&offset=0');
  assert.equal(logQuery(NO_FILTERS, 400).get('offset'), '400');
  const q = logQuery({ ...NO_FILTERS, q: 'منى', department: 'الأونلاين', from: '2026-11-01' }, 200);
  assert.deepEqual([...q.keys()], ['limit', 'offset', 'q', 'department', 'from']);
  assert.equal(q.get('q'), 'منى');
  assert.equal(anyFilter(NO_FILTERS), false);
  assert.equal(anyFilter({ ...NO_FILTERS, to: '2026-11-18' }), true);
});

test('the first page replaces the rows, a later one is added after them, and a short page ends the list', { skip }, () => {
  const { withPage, PAGE } = model;
  const full = Array.from({ length: PAGE }, (_, i) => ({ id: `r${i}` }));
  const first = withPage([{ id: 'old' }], full, 0);
  assert.equal(first.rows.length, PAGE, 'a new search or a refresh starts again');
  assert.equal(first.hasMore, true, 'a full page may have more behind it');
  const second = withPage(first.rows, [{ id: 'last' }], PAGE);
  assert.equal(second.rows.length, PAGE + 1);
  assert.equal(second.rows[PAGE].id, 'last');
  assert.equal(second.hasMore, false);
  assert.deepEqual(withPage([{ id: 'a' }], null, 200), { rows: [{ id: 'a' }], hasMore: false }, 'an answer that is no list adds nothing and does not lose what is shown');
  assert.deepEqual(withPage([{ id: 'a' }], { error: 'x' }, 0), { rows: [], hasMore: false });
});

test('the people to filter by are the owner and every named employee; the download is named by the minute', { skip }, () => {
  const { actorOptions, exportStamp } = model;
  // By staff id, sorted by name; a row with no id or no name is not offered (17 Dec 2026: the filter matched names, and found nothing for the Dokki manager).
  assert.deepEqual(actorOptions([{ id: 's2', name: 'منى' }, { id: 's3', name: '' }, { id: 's4', name: null }, {}, { name: 'بلا رقم' }, { id: 's1', name: 'علي' }]),
    [{ value: 'owner', label: 'المالك' }, { value: 's1', label: 'علي' }, { value: 's2', label: 'منى' }]);
  assert.deepEqual(actorOptions([]), [{ value: 'owner', label: 'المالك' }]);
  assert.equal(exportStamp(new Date('2026-11-18T14:05:59Z')), '2026-11-18-14-05');
});

test('the CSV has the header, then one row a log row: who by name, what in words, and what was sent', { skip }, () => {
  const { CSV_HEADER, csvRowsOf } = model;
  assert.equal(CSV_HEADER.length, 7);
  const rows = csvRowsOf([
    { at: '2026-11-18T10:00:00Z', actorName: 'منى', actor: 'm@x.c', department: 'الأونلاين', section: 'العملاء', action: 'update', sentence: 'عدّلت رقم عميل', facts: [{ label: 'العميل', value: 'علي' }, { label: 'الرقم', value: '0100' }] },
    { at: '2026-11-18T11:00:00Z', actor: 'a@x.c', action: 'strange', label: 'تسجيل قديم' },
  ]);
  assert.equal(rows.length, 2);
  assert.ok(rows.every(row => row.length === CSV_HEADER.length), 'every row has a cell under every heading');
  assert.deepEqual(rows[0].slice(1), ['منى', 'الأونلاين', 'العملاء', 'تحديث', 'عدّلت رقم عميل', 'العميل: علي · الرقم: 0100']);
  assert.deepEqual(rows[1].slice(1), ['a@x.c', '', '', 'إجراء', 'تسجيل قديم', ''], 'an old row names the account when it has no name, and says «إجراء» for an unknown action');
  assert.equal(rows[0][0], '2026-11-18 12:00', 'in Cairo time');
  assert.deepEqual(csvRowsOf([]), []);
});

test('the content backup says what it leaves out, and holds no client, lead or payment', { skip }, () => {
  const { contentBackup, FULL_EXPORTS } = model;
  const backup = contentBackup({ courses: [{ id: 'c' }], content: { a: 1 } }, new Date('2026-11-18T10:00:00Z'));
  assert.deepEqual(backup._meta, { createdAt: '2026-11-18T10:00:00.000Z', version: '2.0', excludes: ['subscribers', 'leads', 'orders', 'payments'] });
  assert.deepEqual(Object.keys(backup), ['_meta', 'courses', 'content']);
  for (const table of ['subscribers', 'leads', 'orders', 'payments']) assert.ok(!(table in backup), `${table} is the server’s file, not this one`);
  assert.deepEqual(FULL_EXPORTS.map(([kind]) => kind), ['subscribers', 'leads', 'payments'], 'the three tables are the server’s downloads');
});

const drawn = (file, name, props) => {
  let r = null;
  try { r = renderAdmin(`admin/pages/dashboard/tabs/activity-log/${file}`, { automaticJsx: true }); } catch { r = null; }
  if (!r) return null;
  return r.markup(r.React.createElement(r.module[name], props));
};

test('the filter panel offers the departments and parts the server names, and «مسح الفلاتر» only when a filter is set', t => {
  const base = { draft: { q: '', actor: '', department: '', section: '', from: '', to: '' }, onField() {}, onClear() {}, actors: [{ value: 'owner', label: 'المالك' }, { value: 'st-1', label: 'منى' }] };
  const html = drawn('ActivityFilters.tsx', 'ActivityFilters', base);
  if (html === null) return t.skip('admin dependencies are not installed here');
  for (const text of ['كل الموظفين', 'المالك', 'منى', 'الأونلاين', 'خدمة العملاء', 'الاستردادات', 'كل أجزاء السيستم', 'مسح الفلاتر']) assert.ok(html.includes(text), text);
  assert.match(html, /<button[^>]*disabled=""[^>]*>\s*مسح الفلاتر/, 'nothing to clear: the button is off');
  const on = drawn('ActivityFilters.tsx', 'ActivityFilters', { ...base, draft: { ...base.draft, department: 'الأونلاين' } });
  assert.doesNotMatch(on, /<button[^>]*disabled=""[^>]*>\s*مسح الفلاتر/);
  assert.match(on, /<option value="الأونلاين" selected="">/);
  assert.match(html, /<option value="st-1">منى<\/option>/, 'an employee is chosen by staff id, shown by name');
});

test('a row of the log is drawn by name, department and action, with its facts; a row with no sentence shows its label, then a dash', t => {
  let r = null;
  try { r = renderAdmin('admin/pages/dashboard/tabs/activity-log/activityColumns.tsx', { automaticJsx: true }); } catch { r = null; }
  if (!r) return t.skip('admin dependencies are not installed here');
  const cell = (key, row) => r.markup(r.React.createElement('div', null, r.module.ACTIVITY_COLUMNS.find(column => column.key === key).render(row)));
  const row = { at: '2026-11-18T10:00:00Z', actorName: 'منى', department: 'الأونلاين', section: 'العملاء', action: 'delete', sentence: 'مسحت عميل', facts: [{ label: 'العميل', value: 'علي' }] };
  assert.match(cell('actor', row), /منى/);
  assert.match(cell('department', row), /الأونلاين/);
  assert.match(cell('action', row), /حذف/);
  assert.match(cell('action', row), /red/);
  assert.match(cell('label', row), /مسحت عميل/);
  assert.match(cell('label', row), /العميل: <b[^>]*>علي<\/b>/);
  assert.match(cell('label', { ...row, sentence: '', label: 'تسجيل قديم', facts: [] }), /تسجيل قديم/);
  assert.match(cell('label', { at: row.at, action: 'x' }), />—</);
  assert.match(cell('section', { at: row.at, action: 'x' }), />عام</, 'no part is «عام»');
  assert.match(cell('actor', { at: row.at, action: 'x' }), />—</);
  assert.match(cell('action', { at: row.at, action: 'weird_code' }), />إجراء</, 'the code is never shown');
});
