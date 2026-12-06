'use strict';
// 6 Dec 2026, X3: the collection role held approve_refunds by default, and «اترد» (the money has left the account) asks for nothing more — an officer could confirm
// their own client's refund. The default is gone, and the route refuses the collection desk even when an old permission list still carries it.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { install, run } = require('./_routeHarness');

const h = install();
const router = require('../routes/finance/refunds');
after(() => setTimeout(() => process.exit(), 300).unref());

const officer = role => ({ id: `st-${role}`, role, data_scope: 'assigned_cs', name: role, permissions_json: JSON.stringify(['view_financial', 'manage_payments', 'approve_refunds']) });
const confirm = as => run(router, 'POST', '/api/admin/finance/refunds/:id/mark-refunded', { as, params: { id: 'rf-1' }, harness: h });

test('a collection officer, or a sales-and-collection one, cannot mark a refund as paid back, even holding approve_refunds', async () => {
  h.state.answer = () => [{ status: 'APPROVED', branch_id: null, assigned_cs_id: 'st-collection', assigned_sales_id: null }];
  for (const role of ['COLLECTION', 'SALES_COLLECTION']) {
    h.calls.length = 0;
    const res = await confirm(officer(role));
    assert.equal(res.status, 403, `${role}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.code, 'COLLECTION_CANNOT_CONFIRM_REFUND');
    assert.equal(h.calls.filter(call => /UPDATE refund_requests/.test(call.sql)).length, 0, 'nothing written');
  }
});

test('the collection role no longer carries approve_refunds by default, here and on the panel', () => {
  const { ROLE_PERMS: ROLE_PERMS_BASE, ROLES } = require('../constants/permissions');
  for (const role of [ROLES.COLLECTION, ROLES.SALES_COLLECTION]) assert.ok(!ROLE_PERMS_BASE[role].includes('approve_refunds'), role);
  assert.ok(ROLE_PERMS_BASE[ROLES.COLLECTION].includes('manage_payments'), 'asking for a refund is still theirs');
  const panel = require('node:fs').readFileSync(require('node:path').join(__dirname, '../../admin/constants/permissions.ts'), 'utf8');
  const block = panel.slice(panel.indexOf('  collection: ['), panel.indexOf('],', panel.indexOf('  collection: [')));
  assert.ok(!block.includes("'approve_refunds'"), 'the panel mirrors it');
});
