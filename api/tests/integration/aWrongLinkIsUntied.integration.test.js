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

function call(method, path, params, body, staffRecord = null) {
  const layer = router.stack.find(item => item.route?.path === path && item.route.methods[method]);
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; }, set() { return this; } };
  const req = {
    params, body, query: {}, headers: {}, tenantId: TENANT, user: { uid: 'u', email: 'boss@example.test' },
    staffRecord, isSuperAdmin: true, ip: '1', get: () => undefined,
  };
  return Promise.resolve(layer.route.stack.at(-1).handle(req, res)).then(() => res);
}
const approve = (paymentId, transferId) => call('patch', '/api/admin/payments/:id/status', { id: paymentId }, { status: 'paid', paymentMethod: 'فودافون كاش', transfer: { transferId } });
const unlink = (paymentId, staffRecord = null) => call('post', '/api/admin/payments/:id/unlink-transfer', { id: paymentId }, { reason: 'ربط غلط' }, staffRecord);

async function clean() {
  await pool.query('DELETE FROM journal_entry_lines WHERE entry_id IN (SELECT id FROM journal_entries WHERE tenant_id=?)', [TENANT]).catch(() => {});
  for (const table of ['journal_entries', 'payment_audit_log', 'financial_audit_log', 'crm_commissions', 'instructor_fees', 'financial_documents',
    'entitlement_events', 'enrollments', 'installment_entries', 'installment_plans', 'incoming_transfers', 'payments', 'subscribers', 'outbox']) {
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

// 10 Dec 2026, the owner: «ليه زر فك الربط بيرفض عشان الاقساط ؟؟؟ ... الادمن مينفعش توقفه او ترفض طلبه نهائيا» — the owner's powers untie a payment on an
// item with an instalment plan, and the instalment it paid is open again; anyone else is still sent to the accountant.
test('the owner\'s powers untie a payment that paid an instalment, and the instalment is open again', { skip }, async () => {
  await pool.query(
    `INSERT INTO installment_plans (id, tenant_id, subscriber_id, course_id, bundle_id, title, total_amount, currency, installments_count, paid_count,
       installment_amounts, due_dates, paid_dates, payment_ids, paid_amounts, status, created_at, created_by)
     VALUES ('plan-ul-1', ?, 'sub-ul-1', NULL, NULL, 'خطة', 3700, 'EGP', 2, 1, '[1850,1850]', '["2026-12-01","2027-01-01"]', '["2026-12-02",null]',
       '["pay-ul-1",null]', '[1850,0]', 'active', NOW(), 'it')`, [TENANT]);
  const accountant = await unlink('pay-ul-1');
  assert.equal(accountant.statusCode, 409, JSON.stringify(accountant.body));
  assert.equal(accountant.body.code, 'UNLINK_BY_HAND');
  const owner = await unlink('pay-ul-1', { id: 'st-ul-admin', name: 'وليد', role: 'ADMIN' });
  assert.equal(owner.statusCode, 200, JSON.stringify(owner.body));
  const [[plan]] = await pool.query("SELECT paid_dates, payment_ids, paid_amounts, paid_count FROM installment_plans WHERE id='plan-ul-1'");
  const arr = value => (typeof value === 'string' ? JSON.parse(value) : value);
  assert.deepEqual([arr(plan.paid_dates)[0], arr(plan.payment_ids)[0], Number(arr(plan.paid_amounts)[0]), Number(plan.paid_count)], [null, null, 0, 0]);
  const [[payment]] = await pool.query("SELECT status FROM payments WHERE id='pay-ul-1'");
  assert.equal(payment.status, 'pending');
});

// QA 26: a part of an instalment records no payment id on the plan, so untying the transfer that paid it left the part paid and the client owing less.
// Now the course's plan gives the money back by its amount, as a deleted or refunded payment does.
test('untying a payment that paid only part of a course instalment opens that part again', { skip }, async () => {
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp)
     VALUES ('co-ul-2', ?, 'كورس الأقساط', '', '', '', '', 'GENERAL', 'RECORDED', 3000)`, [TENANT]);
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, currency, payment_type, payment_method, status, date, branch)
     VALUES ('pay-ul-2', ?, 'sub-ul-1', 'co-ul-2', 500, 'EGP', 'COURSE', 'فودافون كاش', 'pending', CURDATE(), 'ONLINE_EGYPT')`, [TENANT]);
  await pool.query(
    `INSERT INTO incoming_transfers (id, tenant_id, amount, currency, method, reference, sender_name, received_on)
     VALUES ('tr-ul-2', ?, 500, 'EGP', 'فودافون كاش', '55443322', 'المحوِّل', CURDATE())`, [TENANT]);
  await pool.query(
    `INSERT INTO installment_plans (id, tenant_id, subscriber_id, course_id, bundle_id, title, total_amount, currency, installments_count, paid_count,
       installment_amounts, due_dates, paid_dates, payment_ids, paid_amounts, status, created_at, created_by)
     VALUES ('plan-ul-2', ?, 'sub-ul-1', 'co-ul-2', NULL, 'خطة الكورس', 3000, 'EGP', 2, 0, '[1500,1500]', '["2026-12-01","2027-01-01"]', '[null,null]',
       '[null,null]', '[null,null]', 'active', NOW(), 'it')`, [TENANT]);
  const linked = await approve('pay-ul-2', 'tr-ul-2');
  assert.equal(linked.statusCode, 200, JSON.stringify(linked.body));
  const arr = value => (typeof value === 'string' ? JSON.parse(value) : value);
  const [[part]] = await pool.query("SELECT paid_amounts, paid_dates FROM installment_plans WHERE id='plan-ul-2'");
  assert.equal(Number(arr(part.paid_amounts)[0]), 500, 'the 500 is a part of the first instalment');
  assert.equal(arr(part.paid_dates)[0], null);

  const owner = await unlink('pay-ul-2', { id: 'st-ul-admin', name: 'وليد', role: 'ADMIN' });
  assert.equal(owner.statusCode, 200, JSON.stringify(owner.body));
  const [[plan]] = await pool.query("SELECT paid_amounts, paid_count FROM installment_plans WHERE id='plan-ul-2'");
  assert.equal(arr(plan.paid_amounts).reduce((sum, value) => sum + (Number(value) || 0), 0), 0, 'nothing of the 500 is still counted on the plan');
  assert.equal(Number(plan.paid_count), 0);
});

// 17 Dec 2026, the owner: «ازاي موظف يقدر يعدل الفواتير بعد رفعها؟ دي صلاحيه الادارة فقط». Untying a confirmed payment takes its invoice back: the management's only.
test('a confirmed payment is not untied by someone who does not change recorded payments', { skip }, async () => {
  const { unlinkPaymentTransfers } = require('../../lib/unlinkPaymentTransfers');
  await pool.query(`INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, status, payment_type, payment_method, date, branch_id, linked_transfer_id, created_at)
    VALUES ('pay-ul-mg', ?, 'sub-ul-1', 300, 300, 'EGP', 'paid', 'OTHER', 'فودافون كاش', NOW(), 'branch-online-egypt', 'tr-ul-mg', NOW())`, [TENANT]);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await assert.rejects(() => unlinkPaymentTransfers(conn, { tenantId: TENANT, paymentId: 'pay-ul-mg', actor: { name: 'المحاسب' } }), error => error.code === 'MANAGEMENT_ONLY' && error.statusCode === 403);
    await conn.rollback();
  } finally { conn.release(); }
  const [[still]] = await pool.query("SELECT status FROM payments WHERE tenant_id=? AND id='pay-ul-mg'", [TENANT]);
  assert.equal(still.status, 'paid');
});
