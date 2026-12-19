'use strict';

// Live test, 18 Dec 2026: «قاعدة العملاء» showed its six counters as 0 until the summary arrived, and «عملاء الدقي» its chips the same, with no
// sign anything was loading — a 0 reads as «nobody». A count on its way now reads «…» (components/shared/CountFigure.tsx).

const test = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('./support/repo');
const { renderAdmin } = require('./_renderAdmin');

const figure = renderAdmin('admin/components/shared/CountFigure.tsx', { automaticJsx: true });
const header = renderAdmin('admin/pages/dashboard/tabs/client-db/ClientDbHeader.tsx', { automaticJsx: true });
const skip = !figure && 'admin dependencies are not installed';

test('a count on its way reads «…», a known one its number', { skip }, () => {
  const draw = props => figure.markup(figure.React.createElement(figure.module.CountFigure, props));
  assert.match(draw({ value: null }), /…/);
  assert.match(draw({ value: 12, loading: true }), /…/);
  assert.equal(draw({ value: 1653 }), '1,653');
  assert.equal(draw({ value: 0 }), '0');
});

test('the client database banner shows «…» until its summary arrives', { skip: skip || !header }, () => {
  const stats = { total: 0, subscribers: 0, online: 0, daqqi: 0, leads: 0, registrations: 0, leftOut: { hidden: 0, archived: 0, merged: 0, converted: 0 } };
  const draw = props => header.markup(header.React.createElement(header.module.ClientDbHeader, { stats, summaryFailed: false, onRetry() {}, ...props }));
  const loading = draw({ loading: true });
  assert.equal((loading.match(/…/g) || []).length, 6);
  assert.doesNotMatch(loading, />0</);
  assert.equal((draw({ loading: false }).match(/…/g) || []).length, 0);
  assert.match(draw({ loading: true, summaryFailed: true }), /—/);
});

test('the screens pass whether their counts have arrived', () => {
  assert.match(read('admin/pages/dashboard/tabs/ClientDbTab.tsx'), /loading=\{!list\.summaryLoaded\}/);
  assert.match(read('admin/pages/dashboard/tabs/client-db/useClientDbList.ts'), /setSummaryLoaded\(true\)/);
  assert.match(read('admin/pages/dashboard/tabs/OnlineClientsTab.tsx'), /countsLoading=\{paged && !serverData\}/);
  assert.match(read('admin/pages/dashboard/tabs/online-clients-sections/ViewTabsBar.tsx'), /<CountFigure value=\{cnt\} loading=\{countsLoading\} \/>/);
});
