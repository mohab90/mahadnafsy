'use strict';
/**
 * 17 Dec 2026 live test: «لوحة الأهداف الشهرية» said «لا هدف» and leads 0 / converted 0 for every rep while the team table said 37% / 33% of the month's target.
 * The board read only money targets typed on it, and the lead totals it reads were never asked for (refreshLeadStats had no caller). It now reads each rep's line
 * of «أداء الموظفين» (the team table's and the HR card's), and the screens ask for the lead totals when they open.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { bundle, read } = require('./support/repo');

test('a rep\'s achievement is their board line when it has a target, in its own unit; else the money target typed here; «no target» only with neither', t => {
  const overview = bundle('admin/pages/dashboard/tabs/leads/LeadPerformanceOverview.tsx');
  if (!overview) return t.skip('admin dependencies are not installed here');
  const { repAchievement } = overview;
  const clients = { metric: { key: 'converted', label: 'عملاء اتحوّلوا', unit: 'count' }, target: 30, actual: 11, pct: 37, extras: { leads: 220, converted: 11, conversionRate: 5 } };
  assert.deepEqual(repAchievement({ line: clients, revenue: 80000, targetEGP: 0 }), { pct: 37, actual: 11, target: 30, unit: 'count', label: 'عملاء اتحوّلوا' });
  assert.deepEqual(repAchievement({ line: null, revenue: 50000, targetEGP: 100000 }), { pct: 50, actual: 50000, target: 100000, unit: 'egp', label: 'مبيعات' });
  assert.equal(repAchievement({ line: { ...clients, target: 0, pct: null }, revenue: 1, targetEGP: 0 }).pct, null);
  assert.equal(repAchievement({ line: { ...clients, pct: 400 }, revenue: 1, targetEGP: 0 }).pct, 150, 'capped as before');
});

test('the board reads «أداء الموظفين», and the lead totals are asked for when the sales screens open', () => {
  const hook = read('admin/pages/dashboard/tabs/leads/useLeadPerformanceData.ts');
  assert.match(hook, /\/admin\/hr\/performance-board\?month=/);
  const tab = read('admin/pages/dashboard/tabs/LeadsTab.tsx');
  assert.match(tab, /useRepTargetLines\(targetMonth, performanceOnly\)/);
  assert.match(tab, /useEffect\(\(\) => \{ void refreshLeadStats\(\); \}, \[refreshLeadStats\]\)/);
  assert.match(read('admin/pages/dashboard/tabs/leads/LeadPerformancePanel.tsx'), /void refreshLeadStats\(\)/);
  assert.match(read('admin/context/SiteDataContext.tsx'), /leads, leadStats, refreshLeadStats, subscribers/);
});
