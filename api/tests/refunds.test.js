'use strict';
/**
 * Behavioral tests for lib/refunds.js#applyRefundReversal — the function
 * that replaced two duplicated, drifted copies of the same ~60 lines (one in
 * finance.js, actually called by the frontend; one dead in admin-utils.js,
 * removed). Neither copy called assertWritable (PAY-04: a refund could
 * silently mutate a financially closed accounting period) or updated
 * orders.status (PAY-05: a refunded order stayed marked "paid" forever).
 * Uses a mock connection — no real DB.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

// periodLock and finance both touch the DB internally in ways that are
// awkward to fully re-mock here, so this suite focuses on what
// applyRefundReversal itself is responsible for: which queries it issues,
// in what order, and that it surfaces the period-lock check before mutating
// anything. lib/periodLock.js and lib/finance.js already have their own
// direct unit tests (periodLock.test.js, journal.test.js).
const { applyRefundReversal } = require('../lib/refunds');

function mockConn(paymentRow, { periodClosed = false, leadId = null, ledgerClosed = false } = {}) {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql.includes('FROM payments WHERE id')) return [[paymentRow]];
      if (sql.includes('FROM accounting_periods')) {
        return periodClosed ? [[{ id: 'p1', period_label: '2026-01', status: 'closed' }]] : [[]];
      }
      if (sql.includes('SELECT code,is_active FROM tenant_chart_of_accounts')) {
        return [params.slice(1).map(code => ({ code, is_active: ledgerClosed ? 0 : 1 }))];
      }
      if (sql.includes('FROM financial_documents')) return [[]];
      if (sql.includes('SELECT next_number FROM finance_document_sequences')) {
        return [[{ next_number: 2 }]];
      }
      if (sql.includes('SELECT id,status FROM enrollments')) return [[{ id: 'enr-1', status: 'active' }]];
      if (sql.includes('SELECT id FROM course_completions')) {
        return paymentRow?.course_id ? [[{ id: 'cc-1' }]] : [[]];
      }
      if (sql.includes('SELECT id,certificate_code,status,version FROM course_completions')) {
        return [[{ id: 'cc-1', certificate_code: 'MHAD-TEST', status: 'active', version: 1 }]];
      }
      if (sql.includes('UPDATE orders SET status')) return [{ affectedRows: 1 }];
      if (sql.includes('SELECT lead_id FROM subscribers')) return [[leadId ? { lead_id: leadId } : undefined]];
      if (sql.includes('INSERT INTO journal_entries') || sql.includes('journal')) return [{ insertId: 1 }];
      return [[]];
    },
  };
}

test('applyRefundReversal: returns null when the refund request has no linked payment', async () => {
  const conn = mockConn(null);
  const result = await applyRefundReversal({ paymentId: null, tenantId: 't1', actor: 'admin', box: 'خزنة الدقي' }, conn);
  assert.equal(result, null);
  assert.equal(conn.calls.length, 0, 'must not issue any query when there is nothing to reverse');
});

test('applyRefundReversal: refuses to mutate a payment in a closed accounting period', async () => {
  const conn = mockConn(
    { id: 'pay-1', subscriber_id: 's1', course_id: 'c1', bundle_id: null, amount: 500, amount_egp: 500, currency: 'EGP', payment_type: 'COURSE', status: 'paid', transaction_id: null },
    { periodClosed: true }
  );
  await assert.rejects(() => applyRefundReversal({ paymentId: 'pay-1', refundAmount: 500, refundCurrency: 'EGP', tenantId: 't1', actor: 'admin', box: 'خزنة الدقي' }, conn), (err) => {
    assert.equal(err.status, 409);
    return true;
  });
  assert.ok(!conn.calls.some(c => c.sql.includes('INSERT INTO payments')), 'must write nothing once the period-lock check rejects it');
});

test('applyRefundReversal: the whole payment back is its own row out of the box; the payment stays what came in, and the commission, the course and the order follow', async () => {
  const conn = mockConn({
    id: 'pay-1', subscriber_id: 's1', course_id: 'c1', bundle_id: null,
    amount: 500, amount_egp: 500, currency: 'EGP', payment_type: 'COURSE', status: 'paid', transaction_id: 'txn-abc',
  });
  const result = await applyRefundReversal({ paymentId: 'pay-1', refundAmount: 500, refundCurrency: 'EGP', tenantId: 't1', actor: 'admin@x.com', box: 'خزنة الدقي' }, conn);

  const inserted = conn.calls.find(c => c.sql.includes('INSERT INTO payments'));
  assert.ok(inserted && inserted.params.includes(-500) && inserted.params.includes('خزنة الدقي') && inserted.params.includes('pay-1'), 'a negative row out of the box, naming its payment');
  assert.ok(!conn.calls.some(c => c.sql.includes("SET status='refunded'") && c.sql.includes('UPDATE payments')), 'the payment itself is never rewritten');
  assert.ok(conn.calls.some(c => c.sql.includes('payment_audit_log')), 'must write an audit trail row');
  assert.ok(conn.calls.some(c => c.sql.includes("SET status='CANCELLED'") && c.sql.includes('crm_commissions')), 'must cancel any pending commission on the refunded payment');
  assert.ok(conn.calls.some(c => c.sql.includes("UPDATE enrollments SET status='revoked'")), 'must auditably revoke the course entitlement');
  const orderUpdateCall = conn.calls.find(c => c.sql.includes('UPDATE orders SET status'));
  assert.ok(orderUpdateCall, 'must update the linked order (PAY-05)');
  assert.deepEqual(orderUpdateCall.params, ['t1', 'pay-1', 'txn-abc']);
  assert.ok(conn.calls.some(c => c.sql.includes('UPDATE consultations')), 'a consultation paid by it is not paid any more');
  assert.equal(result.fullyRefunded, true);
});

test('applyRefundReversal: a refund whose journal cannot post is refused, so the caller rolls it back (17 Dec 2026 review)', async () => {
  const conn = mockConn({
    id: 'pay-7', subscriber_id: 's1', course_id: 'c1', bundle_id: null,
    amount: 500, amount_egp: 500, currency: 'EGP', payment_type: 'COURSE', status: 'paid', transaction_id: null,
  }, { ledgerClosed: true });
  await assert.rejects(() => applyRefundReversal({ paymentId: 'pay-7', refundAmount: 500, refundCurrency: 'EGP', tenantId: 't1', actor: 'admin', box: 'خزنة الدقي' }, conn),
    error => error.code === 'REFUND_JOURNAL_FAILED' && error.status === 409);
  assert.ok(!conn.calls.some(c => c.sql.includes("UPDATE enrollments SET status='revoked'")), 'nothing after the refund row runs');
});

test('applyRefundReversal: a refund that names no box is refused (one refund model, 7 Dec 2026 review A9)', async () => {
  const conn = mockConn({ id: 'pay-9', subscriber_id: 's1', course_id: null, bundle_id: null, amount: 200, amount_egp: 200, currency: 'EGP', payment_type: 'OTHER', status: 'paid' });
  await assert.rejects(() => applyRefundReversal({ paymentId: 'pay-9', refundAmount: 200, refundCurrency: 'EGP', tenantId: 't1', actor: 'admin' }, conn),
    error => error.status === 400 && error.code === 'REFUND_BOX_REQUIRED');
  assert.ok(!conn.calls.some(c => c.sql.includes('INSERT INTO payments')));
});

test('applyRefundReversal: skips enrollment removal for a non-course payment (e.g. consultation)', async () => {
  const conn = mockConn({
    id: 'pay-2', subscriber_id: 's1', course_id: null, bundle_id: null,
    amount: 300, amount_egp: 300, currency: 'EGP', payment_type: 'CONSULTATION', status: 'paid', transaction_id: null,
  });
  await applyRefundReversal({ paymentId: 'pay-2', refundAmount: 300, refundCurrency: 'EGP', tenantId: 't1', actor: 'admin', box: 'خزنة الدقي' }, conn);
  assert.ok(!conn.calls.some(c => c.sql.includes("UPDATE enrollments SET status='revoked'")), 'a consultation payment has no entitlement to revoke');
});

test('applyRefundReversal: logs a lead_timeline entry when the subscriber has a linked lead (FIN-02)', async () => {
  const conn = mockConn(
    { id: 'pay-3', subscriber_id: 's1', course_id: 'c1', bundle_id: null, amount: 400, amount_egp: 400, currency: 'EGP', payment_type: 'COURSE', status: 'paid', transaction_id: null },
    { leadId: 'lead-42' }
  );
  await applyRefundReversal({ paymentId: 'pay-3', refundAmount: 400, refundCurrency: 'EGP', tenantId: 't1', actor: 'admin', box: 'خزنة الدقي' }, conn);
  const timelineCall = conn.calls.find(c => c.sql.includes('INSERT INTO lead_timeline'));
  assert.ok(timelineCall, 'must record the refund on the linked lead\'s timeline so CRM/sales staff see it');
  assert.equal(timelineCall.params[2], 'lead-42');
  assert.equal(timelineCall.params[3], 'payment_refunded');
});

test('applyRefundReversal: does not error when the subscriber has no linked lead', async () => {
  const conn = mockConn(
    { id: 'pay-4', subscriber_id: 's1', course_id: null, bundle_id: null, amount: 200, amount_egp: 200, currency: 'EGP', payment_type: 'OTHER', status: 'paid', transaction_id: null },
    { leadId: null }
  );
  await assert.doesNotReject(() => applyRefundReversal({ paymentId: 'pay-4', refundAmount: 200, refundCurrency: 'EGP', tenantId: 't1', actor: 'admin', box: 'خزنة الدقي' }, conn));
  assert.ok(!conn.calls.some(c => c.sql.includes('INSERT INTO lead_timeline')));
});

test('applyRefundReversal: rejects an already-refunded payment before writing another reversal', async () => {
  const conn = mockConn({
    id: 'pay-5', subscriber_id: 's1', course_id: null, bundle_id: null,
    amount: 200, amount_egp: 200, currency: 'EGP', payment_type: 'OTHER', status: 'refunded',
  });
  await assert.rejects(
    () => applyRefundReversal({ paymentId: 'pay-5', refundAmount: 200, refundCurrency: 'EGP', tenantId: 't1', actor: 'admin', box: 'خزنة الدقي' }, conn),
    /already refunded/,
  );
  assert.ok(!conn.calls.some(c => c.sql.includes('INSERT INTO journal_entries')));
});

// Partial refunds were refused here until the desk asked for them. A part of
// the money coming back is not "the payment did not happen", so it is not
// recorded by rewriting the payment that did: it is its own negative row
// against the same box, and the customer keeps the course they part-paid for.
test('applyRefundReversal: a partial refund is a negative row, and the enrolment stays', async () => {
  const conn = mockConn({
    id: 'pay-6', subscriber_id: 's1', course_id: 'c1', bundle_id: null,
    amount: 500, amount_egp: 500, currency: 'EGP', payment_type: 'COURSE', status: 'paid',
    payment_method: 'خزنة الدقي', branch: 'DAQQI', branch_id: 'branch-daqqi',
  });
  const result = await applyRefundReversal(
    { paymentId: 'pay-6', refundAmount: 100, refundCurrency: 'EGP', tenantId: 't1', actor: 'admin', box: 'خزنة الدقي' }, conn);

  assert.equal(result.partial, true);
  assert.equal(result.refunded, 100);
  assert.equal(result.remaining, 400);

  const inserted = conn.calls.find(c => c.sql.includes('INSERT INTO payments'));
  assert.ok(inserted, 'the money leaving gets a row of its own');
  assert.ok(inserted.params.includes(-100), 'negative, so every total that sums this column is right');
  assert.ok(inserted.params.includes('خزنة الدقي'), 'out of the box the money was taken into');

  assert.ok(!conn.calls.some(c => c.sql.includes("SET status='refunded'")),
    'the original payment still says what was actually paid');
  assert.ok(!conn.calls.some(c => c.sql.includes("UPDATE enrollments SET status='revoked'")),
    'they paid for part of the course and keep it');
  assert.ok(conn.calls.some(c => c.sql.includes('UPDATE crm_commissions') && c.sql.includes('ROUND(commission_amount')),
    'the commission follows the money that stayed, rather than being cancelled');
});

test('applyRefundReversal: more than was paid is still refused', async () => {
  const conn = mockConn({
    id: 'pay-6b', subscriber_id: 's1', course_id: null, bundle_id: null,
    amount: 500, amount_egp: 500, currency: 'EGP', payment_type: 'OTHER', status: 'paid',
  });
  await assert.rejects(
    () => applyRefundReversal({ paymentId: 'pay-6b', refundAmount: 600, refundCurrency: 'EGP', tenantId: 't1', actor: 'admin', box: 'خزنة الدقي' }, conn),
    /أكبر من المدفوع/,
  );
  assert.ok(!conn.calls.some(c => c.sql.includes('INSERT INTO payments')));
});

test('applyRefundReversal: Paymob refunds stay suspended', async () => {
  const paymobConn = mockConn({
    id: 'pay-7', subscriber_id: 's1', course_id: null, bundle_id: null,
    amount: 500, amount_egp: 500, currency: 'EGP', payment_type: 'OTHER',
    payment_method: 'paymob_card', source: 'paymob', status: 'paid',
  });
  await assert.rejects(
    () => applyRefundReversal({ paymentId: 'pay-7', refundAmount: 500, refundCurrency: 'EGP', tenantId: 't1', actor: 'admin', box: 'خزنة الدقي' }, paymobConn),
    /Paymob refunds are suspended/,
  );
});

// ── Paymob double-webhook guard ─────────────────────────────────────────────
// The payments INSERT in finalisePaymobOrder is the only thing standing between
// a retried webhook and a second journal posting for the same money. The two
// idempotency checks before it are reads outside the transaction, so a
// concurrent pair can pass both. If that INSERT ever starts swallowing
// duplicates, the same revenue gets booked twice with no error anywhere.
test('the paymob payments insert must not swallow duplicate keys', () => {
  const source = require('node:fs').readFileSync(
    require('node:path').join(__dirname, '..', 'lib', 'paymobFinalise.js'), 'utf8');
  const start = source.indexOf('insertPayment(conn, {');
  assert.ok(start > 0, 'the payments insert must exist');
  const statement = source.slice(start, source.indexOf('});', start) + 3);
  const writer = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'lib', 'paymentRows.js'), 'utf8');
  assert.ok(!/ON DUPLICATE KEY/i.test(writer),
    'ON DUPLICATE KEY UPDATE here would let postPaymentJournal book the same payment twice');
  assert.ok(statement.endsWith('});') && !/onceByReference/.test(statement),
    'onceByReference (INSERT IGNORE) here would have the same effect as ON DUPLICATE KEY UPDATE');
});

test('the paymob in-flight guard must work across processes, not just one', () => {
  // A Set lives in one Node process. The API runs behind a process manager, so
  // a second worker has its own empty Set and walks straight past it — two
  // workers could then finalise the same order at once. Only a lock the workers
  // share (the database) actually guards this.
  const source = require('node:fs').readFileSync(
    require('node:path').join(__dirname, '..', 'lib', 'paymobFinalise.js'), 'utf8');
  const start = source.indexOf('async function finalisePaymobOrder');
  const guard = source.slice(start, source.indexOf('async function _finalisePaymobOrderInner'));
  assert.match(guard, /GET_LOCK/, 'the guard must take a database-level lock');
  assert.match(guard, /RELEASE_LOCK/, 'and release it');
  assert.ok(/finally\s*\{[\s\S]*RELEASE_LOCK/.test(guard),
    'the release must be in a finally, or a thrown error strands the lock until the session ends');
  assert.ok(/finally\s*\{[\s\S]*lockConn\.release\(\)/.test(guard),
    'the lock connection must be returned to the pool in a finally');
});
