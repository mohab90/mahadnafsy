'use strict';
/**
 * «طلبات الاسترداد» (FinancialRefundsPanel.tsx, 574 lines) kept its filtering, its counting and every action of a request inside the component. The pure parts are a module now
 * (tabs/financial/refunds/refundModel.ts) and the actions a hook (useRefundRequests.ts, the one place that calls the refunds routes). The module is pinned here.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { renderAdmin } = require('./_renderAdmin');

const load = () => renderAdmin('admin/pages/dashboard/tabs/financial/refunds/refundModel.ts');
const row = (over = {}) => ({ id: 'r', subscriber_id: 's', amount: 1000, currency: 'EGP', status: 'pending', created_at: '2026-11-01', ...over });
const none = { statusFilter: 'ALL', courseFilter: '', branchFilter: '', ownerFilter: '', salesFilter: '', search: '' };

test('a request is found by its status tab, the escalated tab, course, branch, owner, salesperson and words', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const rows = [
    row({ id: 'a', status: 'PENDING', course_title: 'دبلومة', subscriber_branch: 'DAQQI', handler_name: 'سما', assigned_sales_name: 'نور', subscriber_name: 'منى أحمد', subscriber_phone: '0100' }),
    row({ id: 'b', status: 'approved', course_title: 'ورشة', subscriber_branch: 'online-egypt', assigned_cs_name: 'هدى', escalated_at: '2026-11-02', client_code: 'C-9' }),
    row({ id: 'c', status: 'REFUNDED', course_title: 'دبلومة' }),
  ];
  const ids = filters => r.module.filterRefunds(rows, { ...none, ...filters }).map(x => x.id);
  assert.deepEqual(ids({}), ['a', 'b', 'c']);
  assert.deepEqual(ids({ statusFilter: 'PENDING' }), ['a'], 'a status is read in any case');
  assert.deepEqual(ids({ statusFilter: 'APPROVED' }), ['b']);
  assert.deepEqual(ids({ statusFilter: 'ESCALATED' }), ['b']);
  assert.deepEqual(ids({ courseFilter: 'دبلومة' }), ['a', 'c']);
  assert.deepEqual(ids({ branchFilter: 'ONLINE_EGYPT' }), ['b'], 'a branch is read in any spelling');
  assert.deepEqual(ids({ ownerFilter: 'هدى' }), ['b'], 'the owner is the handler, else the client\'s customer-service rep');
  assert.deepEqual(ids({ salesFilter: 'نور' }), ['a']);
  assert.deepEqual(ids({ search: ' منى ' }), ['a']);
  assert.deepEqual(ids({ search: 'c-9' }), ['b']);
  assert.deepEqual(ids({ search: 'مفيش' }), []);
});

test('the tabs count each status and the escalated, and the filters offer what the list holds', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const rows = [row({ id: 'a', status: 'pending', course_title: 'ب' }), row({ id: 'b', status: 'PENDING', course_title: 'أ', escalated_at: 'x', handler_name: 'سما' }), row({ id: 'c', status: 'rejected', course_title: 'أ' })];
  assert.deepEqual(r.module.refundCounts(rows), { ALL: 3, ESCALATED: 1, PENDING: 2, REJECTED: 1 });
  const options = r.module.refundOptions(rows);
  assert.deepEqual(options.course, ['أ', 'ب']);
  assert.deepEqual(options.owner, ['سما']);
  assert.deepEqual(r.module.refundOptions([]).course, []);
});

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
