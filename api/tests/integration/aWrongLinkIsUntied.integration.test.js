'use strict';
/**
 * «لما بيحصل ربط مدفوعة بتحويل وهيا خطأ … نعمل فك ربط … ويرجع التحويل ويرجع الدفع انتظار مراجعة» (23 Nov 2026).
 * Real MariaDB: a payment confirmed by linking a 3,000 transfer that was cut to 1,850 is untied — the transfer is whole and
 * free again, the payment is pending, its journal is mirrored, and untying twice is refused.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const TENANT = 'tenant-unlink-it';
let pool; let router;

function call(method, path, params, body) {
  const layer = router.stack.find(item => item.route?.path === path && item.route.methods[method]);
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; }, set() { return this; } };
  const req = {
    params, body, query: {}, headers: {}, tenantId: TENANT, user: { uid: 'u', email: 'boss@example.test' },
    staffRecord: null, isSuperAdmin: true, ip: '1', get: () => undefined,
  };
  return Promise.resolve(layer.route.stack.at(-1).handle(req, res)).then(() => res);
}
const approve = (paymentId, transferId) => call('patch', '/api/admin/payments/:id/status', { id: paymentId }, { status: 'paid', paymentMethod: 'فودافون كاش', transfer: { transferId } });
const unlink = paymentId => call('post', '/api/admin/payments/:id/unlink-transfer', { id: paymentId }, { reason: 'ربط غلط' });

async function clean() {
  await pool.query('DELETE FROM journal_entry_lines WHERE entry_id IN (SELECT id FROM journal_entries WHERE tenant_id=?)', [TENANT]).catch(() => {});
  for (const table of ['journal_entries', 'payment_audit_log', 'financial_audit_log', 'crm_commissions', 'instructor_fees', 'financial_documents',
    'entitlement_events', 'enrollments', 'incoming_transfers', 'payments', 'subscribers', 'outbox']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [TENANT]).catch(() => {});
  }
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  router = require('../../routes/core/financepay');
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [TENANT, TENANT]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch) VALUES ('sub-ul-1', ?, 'عميل', '1017100001', 'ONLINE_EGYPT')", [TENANT]);
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, currency, payment_type, payment_method, status, date)
     VALUES ('pay-ul-1', ?, 'sub-ul-1', 1850, 'EGP', 'OTHER', 'فودافون كاش', 'pending', CURDATE())`, [TENANT]);
  await pool.query(
    `INSERT INTO incoming_transfers (id, tenant_id, amount, currency, method, reference, sender_name, received_on)
     VALUES ('tr-ul-big', ?, 3000, 'EGP', 'فودافون كاش', '99887766', 'المحوِّل', CURDATE())`, [TENANT]);
});
after(async () => { if (!ENABLED) return; await clean(); await pool.end(); });

test('a wrong link is untied: the transfer is whole and free, the payment waits for review, the journal is mirrored', { skip }, async () => {
  const linked = await approve('pay-ul-1', 'tr-ul-big');
  assert.equal(linked.statusCode, 200, JSON.stringify(linked.body));
  const [[paid]] = await pool.query("SELECT status, linked_transfer_id FROM payments WHERE id='pay-ul-1'");
  assert.equal(paid.status, 'paid');
  const [split] = await pool.query('SELECT id, amount, payment_id FROM incoming_transfers WHERE tenant_id=? ORDER BY amount DESC', [TENANT]);
  assert.equal(split.length, 2, 'the 3,000 was cut to 1,850 and a 1,150 rest');

  const res = await unlink('pay-ul-1');
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(res.body.returnedToReview, true);
  const [[payment]] = await pool.query("SELECT status, linked_transfer_id, note FROM payments WHERE id='pay-ul-1'");
  assert.equal(payment.status, 'pending');
  assert.equal(payment.linked_transfer_id, null);
  assert.match(payment.note, /فك ربط التحويل/);
  const [rows] = await pool.query('SELECT id, amount, payment_id FROM incoming_transfers WHERE tenant_id=?', [TENANT]);
  assert.deepEqual(rows.map(row => [row.id, Number(row.amount), row.payment_id]), [['tr-ul-big', 3000, null]], 'whole and free again');
  const [net] = await pool.query(
    `SELECT jel.account_code, SUM(jel.debit) - SUM(jel.credit) AS net FROM journal_entries je JOIN journal_entry_lines jel ON jel.entry_id = je.id
      WHERE je.tenant_id=? AND je.ref_id='pay-ul-1' GROUP BY jel.account_code`, [TENANT]);
  assert.ok(net.length > 0, 'the payment had a journal');
  for (const row of net) assert.equal(Math.abs(Number(row.net)) < 0.005, true, `account ${row.account_code} nets to zero`);
  const [[audit]] = await pool.query("SELECT COUNT(*) AS n FROM financial_audit_log WHERE tenant_id=? AND action='unlink_transfer'", [TENANT]);
  assert.equal(Number(audit.n), 1);
});

test('untying a payment with no transfer is refused in Arabic, and the transfer can be linked again', { skip }, async () => {
  const again = await unlink('pay-ul-1');
  assert.equal(again.statusCode, 409);
  assert.equal(again.body.code, 'NOT_LINKED');
  assert.match(again.body.error, /مش مربوطة/);
  const relinked = await approve('pay-ul-1', 'tr-ul-big');
  assert.equal(relinked.statusCode, 200, JSON.stringify(relinked.body));
});
