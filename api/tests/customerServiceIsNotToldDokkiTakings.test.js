'use strict';

// Logic sweep #17, 26 Nov 2026: «تقارير الدقي» answered customer service (manage_daqqi) the branch's expected and actual collection in pounds. The owner's
// rule: customer service never sees revenue totals. The amounts answer at 0 for it (the counts stay); the Dokki manager and the accounts keep them.

const test = require('node:test');
const assert = require('node:assert/strict');
const { hideRevenueFromSupport } = require('../lib/supportRevenue');
const { read } = require('./support/repo');

const body = { expectedCollection: { amount: 7407000, instalments: 7407 }, actualCollection: { amount: 3600, payments: 4 }, certificates: { count: 1, amount: 500 },
  lateCollection: { clients: 2, amountDue: 900, overdueInstalments: 3, overdueInstalmentsAmount: 900 } };
const paths = ['expectedCollection.amount', 'actualCollection.amount', 'certificates.amount', 'lateCollection.amountDue', 'lateCollection.overdueInstalmentsAmount'];
const answer = staffRecord => new Promise(resolve => {
  const res = { json: resolve };
  hideRevenueFromSupport(paths)({ staffRecord }, res, () => res.json(body));
});

test('customer service reads the counts and no money', async () => {
  const cs = await answer({ role: 'SUPPORT', permissions_json: '["manage_daqqi"]' });
  for (const path of paths) assert.equal(path.split('.').reduce((node, key) => node[key], cs), 0, path);
  assert.equal(cs.expectedCollection.instalments, 7407);
  assert.equal(cs.revenueHidden, true);
  const manager = await answer({ role: 'DAQQI_MANAGER' });
  assert.equal(manager.actualCollection.amount, 3600);
});

test('the route wears it', () => {
  assert.match(read('api/routes/dokkiReports.js'), /'\/api\/admin\/dokki\/reports', [^\n]*requirePermission\('view_branch_reports'\)[^\n]*, hideRevenueFromSupport\(\['expectedCollection\.amount'/);
});
