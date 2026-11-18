'use strict';
/**
 * «تقارير وإحصاءات» (AnalyticsTab.tsx) worked out its periods, its revenue and its lead funnel inline, with no test. They are functions now
 * (tabs/analytics/analyticsFigures.ts) and pinned: the period is the Cairo day (not UTC), the export asks the server for the same bounds, the revenue is in pounds, the funnel names its sources.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { renderAdmin } = require('./_renderAdmin');

const load = () => renderAdmin('admin/pages/dashboard/tabs/analytics/analyticsFigures.ts');

test('the period is read in Cairo days: today, yesterday, the last 7 and 30 days, or everything', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const days = r.module.rangeDays(new Date('2026-11-17T12:00:00Z'));
  assert.deepEqual(days, { today: '2026-11-17', yesterday: '2026-11-16', days7Ago: '2026-11-10', days30Ago: '2026-10-18' });
  const inRange = range => r.module.inRangeOf(range, days);
  assert.equal(inRange('all')('whatever'), true);
  assert.equal(inRange('today')('2026-11-17T09:00:00Z'), true);
  assert.equal(inRange('today')('2026-11-16T09:00:00Z'), false);
  assert.equal(inRange('yesterday')('2026-11-16T09:00:00Z'), true);
  assert.equal(inRange('7d')('2026-11-10T09:00:00Z'), true);
  assert.equal(inRange('7d')('2026-11-09T09:00:00Z'), false);
  assert.equal(inRange('30d')(undefined), false, 'no date is in no period');
  // 01:00 Cairo on the 17th is 23:00 UTC on the 16th: the Cairo day wins.
  assert.equal(inRange('today')('2026-11-16T23:00:00Z'), true);
});

test('the export asks for the same bounds as the screen', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const days = r.module.rangeDays(new Date('2026-11-17T12:00:00Z'));
  assert.deepEqual(r.module.exportBounds('all', days), { from: '', to: '' });
  assert.deepEqual(r.module.exportBounds('today', days), { from: '2026-11-17', to: '2026-11-17' });
  assert.deepEqual(r.module.exportBounds('yesterday', days), { from: '2026-11-16', to: '2026-11-16' });
  assert.deepEqual(r.module.exportBounds('7d', days), { from: '2026-11-10', to: '2026-11-17' });
  assert.equal(r.module.TIME_LABEL['7d'], '7أيام');
});

test('revenue is added in pounds by the converter it is given, and the average is per paid order', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const sum = amounts => amounts.reduce((total, m) => total + m.amount * (m.currency === 'SAR' ? 13 : 1), 0);
  const rows = [{ amount: 1000, currency: 'EGP', count: 2, type: 'course' }, { amount: 100, currency: 'SAR', count: 1, type: 'bundle' }, { amount: 500, currency: 'EGP', count: 1, type: 'consultation' }];
  const figures = r.module.revenueFigures(rows, sum);
  assert.equal(figures.paidCount, 4);
  assert.equal(figures.totalRevEGP, 2800);
  assert.equal(figures.avgOrderAmt, 700);
  assert.equal(figures.revByCourse, 1000);
  assert.equal(figures.revByBundle, 1300);
  assert.equal(figures.revByConsult, 500);
  assert.equal(r.module.revenueFigures([], sum).avgOrderAmt, 0);
});

test('the lead funnel counts each status, the conversion rate to one decimal, and the sources by name', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const out = r.module.leadFigures([
    { status: 'new', source: 'referral', n: 6 }, { status: 'contacted', source: 'facebook', n: 2 }, { status: 'converted', source: 'referral', n: 1 }, { status: 'lost', source: 'checkout_intent', n: 1 },
  ]);
  assert.equal(out.filteredLeadCount, 10);
  assert.equal(out.convRate, '10.0');
  assert.deepEqual(out.funnelStats.map(item => item.count), [6, 2, 1, 1]);
  assert.deepEqual(out.funnelStats.map(item => item.label), ['عملاء جدد', 'تم التواصل', 'تحولوا لمشتركين', 'ضائعون']);
  assert.equal(out.leadsBySource[0][0], 'توصية');
  assert.equal(out.leadsBySource[0][1], 7);
  assert.equal(out.maxSrc, 7);
  assert.equal(r.module.leadFigures([]).convRate, '0');
});

test('a month reads as its short Arabic name', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  assert.match(r.module.monthLabel('2026-11', false), /[\u0600-\u06FF]/);
  assert.match(r.module.monthLabel('2026-11', true), /26|٢٦/);
});
