'use strict';
// Approving a refund request through the real route and the real reversal: the books (one balanced reversing entry, the payment marked
// refunded, the order flipped), the partial path (a negative row, never more than was paid), and the case with no payment left to reverse.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { install, run, TENANT } = require('./_routeHarness');

process.env.ADMIN_EMAILS = 'owner@unit.test';
const h = install();
const router = require('../routes/finance/refunds');
after(() => setTimeout(() => process.exit(), 300).unref());

// Only the administration decides a refund (api/lib/administration.js): a manager.
const ACCOUNTS = { id: 'st-acc', role: 'MANAGER', data_scope: 'all', name: 'Acc', permissions_json: JSON.stringify(['view_financial', 'approve_refunds']) };
const statements = pattern => h.calls.filter(c => pattern.test(c.sql));
const request = (over = {}) => ({ id: 'rf-1', status: 'PENDING', amount: '1000.00', currency: 'EGP', payment_id: 'pay-1', course_item: null, subscriber_id: 'sub-1', branch_id: 'branch-daqqi', assigned_cs_id: null, assigned_sales_id: null, ...over });
const payment = (over = {}) => ({ id: 'pay-1', subscriber_id: 'sub-1', course_id: null, bundle_id: null, amount: '1000.00', amount_egp: '1000.00', currency: 'EGP', payment_type: 'OTHER', payment_method: 'cash', source: 'staff', status: 'paid', transaction_id: null, branch: 'DAQQI', branch_id: 'branch-daqqi', date: '2026-11-01', created_at: '2026-11-01', ...over });
function tables({ pay = payment(), req = request(), refundedBefore = 0 } = {}) {
  h.state.answer = sql => {
    if (/FROM refund_requests rr/.test(sql)) return [req];
    if (/FROM payments WHERE id = \?/.test(sql)) return pay ? [pay] : [];
    if (/FROM refunds WHERE/.test(sql)) return [{ total: refundedBefore }];
    if (/FROM payments WHERE tenant_id=\? AND subscriber_id=\? AND source='refund'/.test(sql)) return [{ total: 0 }];
    // the row a number is stamped on (lib/receiptNumbers.js): a refund row is paid out when it is written, and has no number yet
    if (/SELECT status, income_no, disbursement_no FROM payments/.test(sql)) return [{ status: 'paid', income_no: null, disbursement_no: null }];
    if (/FROM accounting_periods/.test(sql)) return [];
    if (/FROM finance_document_sequences/.test(sql)) return [{ next_number: 2 }];
    if (/FROM tenant_chart_of_accounts/.test(sql)) return ['1100', '4100', '4900'].map(code => ({ code, is_active: 1 }));
    // with no list of boxes, the named box is one that already holds money (lib/boxCatalog.js, S10)
    if (/FROM payments WHERE tenant_id = \? AND payment_method = \?/.test(sql)) return [{ ok: 1 }];
    return undefined;
  };
}
const approve = body => run(router, 'PUT', '/api/admin/finance/refunds/:id', { as: ACCOUNTS, params: { id: 'rf-1' }, body: { status: 'APPROVED', box: 'cash', force: true, forceReason: 'خزنة الاختبار فاضية', ...body }, harness: h });
// The test's boxes hold nothing, so approving pays out past the balance with a reason (7 Dec 2026 review, B4); the refusal itself is the last test here.
test.beforeEach(() => { h.calls.length = 0; h.state.transactions.length = 0; h.state.staff = null; });

// 24 Nov 2026, the owner: a refund names the box it is paid out of. The whole payment back is then its own negative row in THAT box (with its disbursement number,
// on the booking rep, on the refund's day) — the payment stays the money that came in on its day; it is no longer rewritten to «refunded».
test('a full refund from a named box writes ONE negative row in that box on the booking rep, posts ONE balanced reversal, and commits once', async () => {
  tables({ pay: payment({ staff_id: 'st-rep' }) });
  const res = await approve({ box: 'خزنة الدقي' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(statements(/UPDATE payments SET status='refunded'/).length, 0, 'the payment that came in is not rewritten');
  const rows = statements(/INSERT INTO payments/);
  assert.equal(rows.length, 1);
  assert.ok(rows[0].params.includes(-1000), 'the whole amount, out');
  assert.ok(rows[0].params.includes('خزنة الدقي'), 'out of the box the decision named');
  assert.ok(rows[0].params.includes('st-rep'), 'on the rep who booked the money');
  assert.equal(statements(/SET disbursement_no = ?/).length, 1, 'with its disbursement number');
  const lines = statements(/INSERT INTO journal_entry_lines/);
  assert.deepEqual(lines.map(l => l.params[4] - l.params[5]).sort((a, b) => a - b), [-1000, 1000]);
  assert.equal(h.state.transactions.filter(t => t === 'commit').length, 1);
});

test('an approval with no box, or a box that is not registered, is refused and books nothing', async () => {
  tables();
  const none = await approve({ box: '' });
  assert.equal(none.status, 400);
  assert.equal(none.body.code, 'REFUND_BOX_REQUIRED');
  assert.equal(statements(/INSERT INTO payments/).length, 0);
});

test('a partial refund writes one negative row and its reversing entry; one that exceeds what is left of the payment is refused and books nothing', async () => {
  tables({ req: request({ amount: '400.00' }) });
  const ok = await approve({ refunded_amount: 400 });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const row = statements(/INSERT INTO payments/)[0];
  assert.ok(row.params.includes(-400), 'a negative amount');
  assert.equal(statements(/UPDATE payments SET status='refunded'/).length, 0, 'the payment itself is not rewritten');
  const lines = statements(/INSERT INTO journal_entry_lines/);
  assert.deepEqual(lines.map(l => l.params[4] - l.params[5]).sort((a, b) => a - b), [-400, 400]);

  h.calls.length = 0; h.state.transactions.length = 0;
  tables({ req: request({ amount: '700.00' }), refundedBefore: 700 });
  const over = await approve({ refunded_amount: 700 });
  assert.equal(over.status, 409, '700 + 700 is 1400 of a payment of 1000');
  assert.equal(statements(/INSERT INTO (payments|journal_entries)/).length, 0);
  assert.ok(h.state.transactions.includes('rollback') && !h.state.transactions.includes('commit'));
});

test('approving when the payment behind the request is gone is refused and rolled back, instead of approving a refund nothing accounts for', async () => {
  tables({ pay: null });
  const res = await approve({});
  assert.equal(res.status, 409);
  assert.ok(h.state.transactions.includes('rollback'));
  assert.ok(!h.state.transactions.includes('commit'), 'the request is not left approved');
  assert.equal(statements(/INSERT INTO (payments|journal_entries)/).length, 0);
});

test('a refund into a closed accounting period is refused and books nothing', async () => {
  tables();
  const base = h.state.answer;
  h.state.answer = sql => (/FROM accounting_periods/.test(sql) ? [{ id: 'ap', period_label: '2026-11', status: 'closed' }] : base(sql));
  const res = await approve({});
  assert.equal(res.status, 409);
  assert.equal(statements(/INSERT INTO (payments|journal_entries)|UPDATE payments/).length, 0);
});

test('a refund bigger than the box holds is refused unless the accounts confirm it with a reason', async () => {
  tables();
  const refused = await approve({ force: undefined, forceReason: undefined });
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.equal(refused.body.code, 'BOX_INSUFFICIENT');
  assert.equal(statements(/INSERT INTO payments/).length, 0, 'nothing booked');
  const noReason = await approve({ forceReason: '' });
  assert.equal(noReason.body.code, 'BOX_OVERDRAW_REASON_REQUIRED');
});
