'use strict';
/**
 * «طلبات الاسترداد» (FinancialRefundsPanel.tsx, 574 lines) kept its filtering, its counting and every action of a request inside the component. The filtering, counting and paging are the server's now (GET /api/admin/finance/refunds), the pure helpers are a module
 * (tabs/financial/refunds/refundModel.ts) and the actions a hook (useRefundRequests.ts, the one place that calls the refunds routes). The module is pinned here.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { renderAdmin } = require('./_renderAdmin');

const load = () => renderAdmin('admin/pages/dashboard/tabs/financial/refunds/refundModel.ts');

test('money and dates read the way the table prints them', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  assert.equal(r.module.money(1500, 'SAR'), '1,500 SAR');
  assert.equal(r.module.money('x'), '0 EGP');
  assert.equal(r.module.num(undefined), 0);
  assert.equal(r.module.day('2026-11-17T10:00:00Z'), '2026-11-17');
  assert.equal(r.module.day(undefined), '—');
  assert.equal(r.module.normalizeStatus('refunded'), 'REFUNDED');
  assert.match(r.module.branchName('DAQQI'), /الدقي/);
  assert.equal(r.module.branchName(undefined), '—');
});
