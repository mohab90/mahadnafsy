'use strict';
/**
 * 17 Dec 2026 live test: a sales rep's home said «معدل التحويل 5%» and nobody could find the basis (11 of 4,149 leads is 0.3%, 11 of 645 calls 1.7%). It is
 * one definition now, lib/leadFunnel.js: of the leads assigned to the rep that were created this month, how many converted — read by the rep's home (through
 * GET /api/staff/me/hr) and the HR board's card, and each says what it counts.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('./support/repo');
const { leadsByRep, conversionOf } = require('../lib/leadFunnel');

test('the rate is converted ÷ the month\'s assigned leads, a whole percent, 0 with no leads', async () => {
  assert.deepEqual(conversionOf(220, 11), { received: 220, converted: 11, rate: 5 });
  assert.deepEqual(conversionOf(0, 0), { received: 0, converted: 0, rate: 0 });
  const db = { query: async () => [[{ id: 'donia', received: 220, converted: 11 }]] };
  assert.deepEqual((await leadsByRep(db, { tenantId: 't', startUtc: 'a', endUtc: 'b' })).get('donia'), { received: 220, converted: 11, rate: 5 });
});

test('the rep\'s home reads that function and names its basis; the HR card shows the same figure from the board', () => {
  const me = read('api/routes/hr/reports.js');
  assert.match(me, /leadsByRep\(pool, \{ tenantId: req\.tenantId, startUtc: cairoDayStartUtc\(periodStart\), endUtc: cairoDayStartUtc\(periodEnd\) \}\)/);
  assert.match(me, /conversion_rate: funnel\.rate/);
  const home = read('admin/pages/dashboard/tabs/StaffHomeTab.tsx');
  assert.match(home, /معدل التحويل — \$\{stats\.convertedThisMonth[^}]*\} من \$\{stats\.leadsThisMonth[^}]*\} ليد الشهر ده/);
  assert.match(home, /hrSnapshot\.kpi\.conversion_rate/);
  const card = read('admin/pages/dashboard/tabs/hr-sections/HrStaffCard.tsx');
  assert.match(card, /تحويل \{board\.extras\.conversionRate\}٪ \(\{board\.extras\.converted \?\? 0\} من \{board\.extras\.leads \?\? 0\} ليد\)/);
  assert.match(read('api/lib/staffTargetBoard.js'), /conversionRate: num\(f\.leads\) \? conversionOf\(f\.leads, f\.converted\)\.rate : null/);
});
