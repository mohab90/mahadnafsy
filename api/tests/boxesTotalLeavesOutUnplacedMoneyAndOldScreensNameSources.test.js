'use strict';
/**
 * (1) The boxes' total leaves out the payments that carry no payment method — they are in no box — and says that money apart, on the boxes screen and the accounts summary.
 * (2) The older screens (نظرة عامة, the sales report, the reports page) name a lead's source in Arabic like the new ones; the client's list of names equals the server's.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { boxesSource } = require('./_adminSplitSource');
const fs = require('node:fs');
const path = require('node:path');
const { NAMES, leadSourceLabel } = require('../lib/leadSourceLabels');

const ROOT = path.join(__dirname, '..', '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');

test('the boxes route and the summary subtract the no-method money from the total and report it as its own figure', () => {
  const route = read('api/routes/finance/budgets.js');
  assert.match(route, /totalOf\(current, currency\) - unplaced\(currency\)/);
  assert.match(route, /unplaced: Object\.fromEntries/);
  const hub = read('api/lib/managementHub.js');
  assert.match(hub, /unplacedEgp/);
  assert.match(hub, /box\.review && box\.currency === 'EGP'/);
  assert.match(boxesSource(), /فلوس مستنية تحديد خزنة/);
  assert.match(read('admin/pages/dashboard/tabs/financial/FinancialSummaryPanel.tsx'), /فلوس مستنية تحديد خزنة/);
});

test('the client names every source the server names, with the same words', () => {
  const source = read('shared/leadSourceLabel.ts');
  for (const [code, name] of Object.entries(NAMES)) assert.ok(source.includes(`${code}: '${name}'`), `${code} → ${name}`);
});

test('the old screens read a source through the label, not as stored', () => {
  assert.match(read('admin/pages/dashboard/tabs/overview/overviewFigures.ts'), /namedSourceCounts\(bySource\)/);
  assert.match(read('admin/pages/dashboard/tabs/OverviewTab.tsx'), /leadSourceLabel\(lead\.source\)/);
  assert.match(read('admin/pages/dashboard/tabs/sales-performance/SalesReportSection.tsx'), /leadSourceLabel\(row\.source\)/);
  assert.match(read('api/lib/managementReport.js'), /topSources: namedSources\(sources\)/);
  for (const raw of ['whatsapp', 'referral', 'website', 'facebook', 'instagram', 'google']) assert.match(leadSourceLabel(raw), /[؀-ۿ]/, raw);
});
