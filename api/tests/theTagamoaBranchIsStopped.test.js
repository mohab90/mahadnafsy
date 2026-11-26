'use strict';

// 26 Nov 2026, the owner, for the fourth time: «التجمع حاليا واقف … الفرع واقف حاليا ممنوع تبعتله عملاء ولا تخليه اصلا شغال». Stopped on the server whatever
// الإعدادات ← الفروع says: no booking, branch price, converted lead, course move, expense, round, brief or weekly line puts anything on it or treats it as working.

const test = require('node:test');
const assert = require('node:assert/strict');
const harness = require('./_routeHarness');
const { read } = require('./support/repo');

const h = harness.install({ answer: sql => (/FROM branches/.test(sql) ? [{ branch_key: 'TAGAMOA', branch_type: 'physical', is_active: 1 }, { branch_key: 'DAQQI', branch_type: 'physical', is_active: 1 }] : []) });
const { disabledBranchKeys, isStoppedBranch } = require('../lib/enabledBranches');
const pricing = require('../routes/catalog-pricing');
const admincfg = require('../routes/misc/admincfg');

test('a settings row switched on does not reopen the stopped branch', async () => {
  const off = await disabledBranchKeys('tenant-default', h.pool);
  assert.ok(off.has('TAGAMOA'));
  assert.ok(!off.has('DAQQI'));
  assert.equal(isStoppedBranch('التجمع'), true);
  assert.equal(isStoppedBranch('DAQQI'), false);
});

test('the booking dialog is not offered the stopped branch\'s price, and the branch list says it is off', async () => {
  const sales = { id: 'st-s', role: 'SALES', permissions_json: JSON.stringify(['manage_payments']) };
  const tiers = await harness.run(pricing, 'GET', '/api/admin/catalog-pricing', { as: sales, harness: h });
  assert.equal(tiers.status, 200);
  assert.ok(tiers.body.tiers.length > 0);
  assert.ok(tiers.body.tiers.every(tier => tier.branch !== 'TAGAMOA'));
  const cfg = await harness.run(admincfg, 'GET', '/api/admin/sys-config/public', { harness: h });
  const tagamoa = cfg.body.branches.find(branch => branch.key === 'TAGAMOA');
  assert.equal(tagamoa.is_active, false);
  assert.equal(cfg.body.branches.find(branch => branch.key === 'DAQQI').is_active, true);
});

test('every path that files a client, a payment, a course or an expense under a branch refuses the stopped one', () => {
  assert.match(read('api/routes/subscriber-payments.js'), /placed\.some\(branch => off\.has\(normalizeBranch\(branch, null\)\)\)[\s\S]{0,120}BRANCH_DISABLED/);
  assert.match(read('api/routes/admin/leads/convert.js'), /lead\.branch && await isBranchDisabled\(lead\.branch, req\.tenantId, conn\)/);
  assert.match(read('api/routes/admin/stafflists.js'), /req\.body\?\.branch && await isBranchDisabled\(req\.body\.branch, req\.tenantId\)/);
  assert.match(read('api/routes/admin-operations.js'), /if \(isStoppedBranch\(branchCode\)\) return res\.status\(400\)/);
});

test('the stopped branch gets no daily brief, no weekly report and no line in the week', () => {
  for (const file of ['api/lib/dokkiDailyBrief.js', 'api/lib/dokkiWeeklyReport.js']) assert.match(read(file), /if \(isStoppedBranch\(branch\)\) continue;/, file);
  assert.match(read('api/lib/weeklyBranchReport.js'), /BRANCHES\.filter\(branch => !isStoppedBranch\(branch\)\)/);
  assert.doesNotMatch(read('admin/pages/dashboard/tabs/financial/FinancialExpensesPanel.tsx'), /EXPENSE_BRANCHES = \[[^\]]*TAGAMOA/);
  assert.match(read('admin/pages/dashboard/tabs/CoursePlacementForm.tsx'), /PLACEABLE_BRANCHES\.filter/);
});
