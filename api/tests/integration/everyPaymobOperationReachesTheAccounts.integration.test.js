'use strict';
/**
 * QA report, 12 Dec 2026, items 22 and 23; the owner, 13 Dec 2026: «لازم تسمع عندنا اي عمليه تبع باي موب».
 * - Money the card took that could not pay its order (another amount or currency, an order already paid by another transaction, a
 *   cancelled order, an order whose amount changed under an open card page) was a log line only. It is held on the incoming transfers
 *   ledger, on the Paymob box, and the accounts are told — once, however often Paymob calls.
 * - A pounds order fixes the figure its card page charges, as a foreign one does.
 * - A refund or a void made from Paymob's dashboard reached nothing. It is a refund request on the payment it returned, which the
 *   accounts can approve (a refund the desk opens on a card payment stays refused).
 * Real MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-paymob-hears-it';
const MANAGER = { id: 'st-ph-mgr', name: 'المدير', role: 'manager', permissions_json: '["manage_payments","manage_financial","approve_refunds"]' };
let pool;

const statusOf = async id => String((await one('SELECT status FROM orders WHERE id=?', [id])).status).toLowerCase();
const one = async (sql, params = []) => (await pool.query(sql, params))[0][0];
const rows = async (sql, params = []) => (await pool.query(sql, params))[0];
const order = (id, amount, status = 'pending', extra = {}) => pool.query(
  `INSERT INTO orders (id, tenant_id, type, item_id, item_title, amount, currency, payment_method, customer_name, customer_phone, status, charge_amount, charge_currency, charge_fx_rate, created_at)
   VALUES (?, ?, 'OTHER', 'item-ph', 'خدمة', ?, 'EGP', 'card', 'عميلة', '01066600011', ?, ?, ?, ?, UTC_TIMESTAMP())`,
  [id, T, amount, status, extra.chargeAmount ?? null, extra.chargeAmount ? 'EGP' : null, extra.chargeAmount ? 1 : null]);
const held = ref => rows("SELECT amount, currency, method, note, payment_id FROM incoming_transfers WHERE tenant_id=? AND reference=?", [T, ref]);
const told = async () => Number((await one("SELECT COUNT(*) AS n FROM notifications WHERE tenant_id=? AND title LIKE '%Paymob%' OR (tenant_id=? AND title LIKE '%بالكارت%')", [T, T])).n);
const finalise = (...args) => require('../../lib/paymobFinalise').finalisePaymobOrder(...args);

async function call(router, method, route, { params = {}, body = {}, staff }) {
  const layer = router.stack.find(item => item.route?.path === route && item.route.methods[method]);
  assert.ok(layer, `${method} ${route}`);
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; }, set() { return this; } };
  const req = { params, body, query: {}, headers: {}, tenantId: T, user: { uid: staff.id, email: `${staff.id}@example.test` }, staffRecord: staff, isSuperAdmin: false, ip: '127.0.0.1', get: () => undefined };
  for (const handle of layer.route.stack.map(entry => entry.handle).filter(fn => !['requireAuth', 'requireAdminOrStaff'].includes(fn.name))) {
    let advanced = false;
    await handle(req, res, () => { advanced = true; });
    if (!advanced) break;
  }
  return res;
}

async function clean() {
  await pool.query('DELETE FROM journal_entry_lines WHERE entry_id IN (SELECT id FROM journal_entries WHERE tenant_id=?)', [T]).catch(() => {});
  for (const table of ['journal_entries', 'payment_audit_log', 'financial_audit_log', 'outbox', 'finance_outbox', 'orders', 'refund_requests', 'payments',
    'incoming_transfers', 'notifications', 'subscribers', 'leads', 'staff', 'tenant_settings']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  }
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  // The institute's own list of boxes (the built-in Paymob box comes with any list).
  await require('../../lib/tenantSettings').setTenantSetting('content', { 'finance.payment_methods': 'كاش' }, { tenantId: T, db: pool });
});
after(async () => { if (!ENABLED) return; await clean(); await pool.end().catch(() => {}); });

test('a pounds order fixes the figure its card page charges', { skip }, async () => {
  const { paymobCharge } = require('../../lib/paymobGateway');
  await order('ord-ph-fix', 1500);
  const row = await one('SELECT * FROM orders WHERE id=?', ['ord-ph-fix']);
  assert.deepEqual(await paymobCharge('ord-ph-fix', T, row), { amount: 1500, currency: 'EGP' });
  const fixed = await one('SELECT charge_amount, charge_currency, charge_fx_rate FROM orders WHERE id=?', ['ord-ph-fix']);
  assert.deepEqual([Number(fixed.charge_amount), fixed.charge_currency, Number(fixed.charge_fx_rate)], [1500, 'EGP', 1]);
});

test('a capture of another amount is held for the accounts, once, and the order stays unpaid', { skip }, async () => {
  await order('ord-ph-amt', 1976);
  const before = await told();
  const first = await finalise('ord-ph-amt', 'TX-PH-AMT', { amountCents: 722500, currency: 'EGP' }, T);
  await finalise('ord-ph-amt', 'TX-PH-AMT', { amountCents: 722500, currency: 'EGP' }, T);
  assert.equal(first.amountMismatch, true);
  assert.equal(first.heldForReview, true);
  const lines = await held('TX-PH-AMT');
  assert.equal(lines.length, 1, 'one row for one transaction');
  assert.deepEqual([Number(lines[0].amount), lines[0].currency, lines[0].method, lines[0].payment_id], [7225, 'EGP', 'Paymob', null]);
  assert.match(lines[0].note, /ord-ph-amt/);
  assert.equal(await told(), before + 1, 'the accounts are told once');
  assert.equal(await statusOf('ord-ph-amt'), 'pending');
});

test('a second capture on an order already paid is held; the same transaction told again is not', { skip }, async () => {
  await order('ord-ph-paid', 500);
  await finalise('ord-ph-paid', 'TX-PH-P1', { amountCents: 50000, currency: 'EGP' }, T);
  assert.equal(await statusOf('ord-ph-paid'), 'paid');
  const again = await finalise('ord-ph-paid', 'TX-PH-P1', { amountCents: 50000, currency: 'EGP' }, T);
  assert.equal(again.alreadyProcessed, true);
  assert.equal((await held('TX-PH-P1')).length, 0);
  const second = await finalise('ord-ph-paid', 'TX-PH-P2', { amountCents: 50000, currency: 'EGP' }, T);
  assert.equal(second.heldForReview, true);
  assert.equal((await held('TX-PH-P2')).length, 1);
  assert.equal(Number((await one("SELECT COUNT(*) AS n FROM payments WHERE tenant_id=? AND id='paymob-ord-ph-paid'", [T])).n), 1);
});

test('a capture on a failed order is held, not booked as paid', { skip }, async () => {
  await order('ord-ph-cancel', 300, 'FAILED');
  const result = await finalise('ord-ph-cancel', 'TX-PH-C', { amountCents: 30000, currency: 'EGP' }, T);
  assert.equal(result.heldForReview, true);
  assert.equal(await statusOf('ord-ph-cancel'), 'failed');
  assert.equal((await held('TX-PH-C')).length, 1);
  assert.equal(Number((await one("SELECT COUNT(*) AS n FROM payments WHERE tenant_id=? AND id='paymob-ord-ph-cancel'", [T])).n), 0);
});

test('a pounds order whose amount changed under an open card page is held, not credited at the new amount', { skip }, async () => {
  await order('ord-ph-moved', 1200, 'pending', { chargeAmount: 1000 });
  const result = await finalise('ord-ph-moved', 'TX-PH-M', { amountCents: 100000, currency: 'EGP' }, T);
  assert.equal(result.amountMismatch, true);
  assert.equal(await statusOf('ord-ph-moved'), 'pending');
  assert.equal(Number((await held('TX-PH-M'))[0].amount), 1000);
});

test('a refund made on Paymob\'s dashboard becomes a refund request the accounts can approve, once', { skip }, async () => {
  const { recordGatewayReversal } = require('../../lib/paymobReview');
  const { paymobReversal, paymobSuccess } = require('../../lib/paymobGateway');
  await order('ord-ph-ref', 800);
  await finalise('ord-ph-ref', 'TX-PH-R1', { amountCents: 80000, currency: 'EGP' }, T);
  // What Paymob sends for the refund: a new transaction, successful, that names the payment as its parent.
  const callback = { id: 'TX-PH-R1-REFUND', success: 'true', is_refund: 'true', amount_cents: '30000', currency: 'EGP', parent_transaction: 'TX-PH-R1' };
  assert.equal(paymobSuccess(callback), false, 'a refund is not a payment');
  const reversal = paymobReversal(callback);
  const first = await recordGatewayReversal({ tenantId: T, merchantOrderId: 'ord-ph-ref', transactionId: callback.id, reversal });
  const again = await recordGatewayReversal({ tenantId: T, merchantOrderId: 'ord-ph-ref', transactionId: callback.id, reversal });
  assert.equal(first.recorded, true);
  assert.equal(again.duplicate, true);
  const requests = await rows("SELECT id, payment_id, amount, status, created_by FROM refund_requests WHERE tenant_id=?", [T]);
  assert.equal(requests.length, 1);
  assert.deepEqual([requests[0].payment_id, Number(requests[0].amount), requests[0].status, requests[0].created_by], ['paymob-ord-ph-ref', 300, 'PENDING', 'paymob']);

  const refunds = require('../../routes/finance/refunds');
  const approved = await call(refunds, 'put', '/api/admin/finance/refunds/:id', {
    params: { id: requests[0].id }, staff: MANAGER,
    body: { status: 'APPROVED', box: 'Paymob', force: true, forceReason: 'رجعت من Paymob نفسه' },
  });
  assert.equal(approved.statusCode, 200, JSON.stringify(approved.body));
  const back = await one("SELECT COALESCE(SUM(amount),0) AS total FROM payments WHERE tenant_id=? AND amount < 0", [T]);
  assert.equal(Number(back.total), -300, 'the 300 that went back is in the books');
});

test('a refund the desk opens on a card payment is still refused', { skip }, async () => {
  await order('ord-ph-desk', 400);
  await finalise('ord-ph-desk', 'TX-PH-D1', { amountCents: 40000, currency: 'EGP' }, T);
  const sub = (await one("SELECT subscriber_id FROM payments WHERE id='paymob-ord-ph-desk'")).subscriber_id;
  await pool.query("INSERT INTO refund_requests (id, tenant_id, subscriber_id, payment_id, amount, currency, reason, created_by) VALUES ('rf-ph-desk', ?, ?, 'paymob-ord-ph-desk', 400, 'EGP', 'طلب العميل', 'st-other')", [T, sub || '']);
  const refunds = require('../../routes/finance/refunds');
  const res = await call(refunds, 'put', '/api/admin/finance/refunds/:id', {
    params: { id: 'rf-ph-desk' }, staff: MANAGER, body: { status: 'APPROVED', box: 'Paymob', force: true, forceReason: 'تجربة' },
  });
  assert.equal(res.statusCode, 409, JSON.stringify(res.body));
  assert.match(res.body.error, /Paymob refunds are suspended/);
});

test('one refund that Paymob tells twice (the returning transaction, then the payment itself) is booked once', { skip }, async () => {
  const { recordGatewayReversal } = require('../../lib/paymobReview');
  const { paymobReversal } = require('../../lib/paymobGateway');
  await order('ord-ph-twice', 600);
  await finalise('ord-ph-twice', 'TX-PH-T1', { amountCents: 60000, currency: 'EGP' }, T);
  const returning = { id: 'TX-PH-T1-BACK', success: 'true', is_refund: 'true', amount_cents: '60000', currency: 'EGP', parent_transaction: 'TX-PH-T1' };
  const payment = { id: 'TX-PH-T1', success: 'true', is_refunded: 'true', amount_cents: '60000', refunded_amount_cents: '60000', currency: 'EGP' };
  await recordGatewayReversal({ tenantId: T, merchantOrderId: 'ord-ph-twice', transactionId: returning.id, reversal: paymobReversal(returning) });
  const second = await recordGatewayReversal({ tenantId: T, merchantOrderId: 'ord-ph-twice', transactionId: payment.id, reversal: paymobReversal(payment) });
  assert.equal(second.duplicate, true);
  const requests = await rows("SELECT amount FROM refund_requests WHERE tenant_id=? AND payment_id='paymob-ord-ph-twice'", [T]);
  assert.deepEqual(requests.map(r => Number(r.amount)), [600], 'the 600 that went back is asked once');
});

test('told the other way round (the payment first), one refund is still booked once', { skip }, async () => {
  const { recordGatewayReversal } = require('../../lib/paymobReview');
  const { paymobReversal } = require('../../lib/paymobGateway');
  await order('ord-ph-rev', 700);
  await finalise('ord-ph-rev', 'TX-PH-V1', { amountCents: 70000, currency: 'EGP' }, T);
  const payment = { id: 'TX-PH-V1', success: 'true', is_refunded: 'true', amount_cents: '70000', refunded_amount_cents: '70000', currency: 'EGP' };
  const returning = { id: 'TX-PH-V1-BACK', success: 'true', is_refund: 'true', amount_cents: '70000', currency: 'EGP', parent_transaction: 'TX-PH-V1' };
  await recordGatewayReversal({ tenantId: T, merchantOrderId: 'ord-ph-rev', transactionId: payment.id, reversal: paymobReversal(payment) });
  const second = await recordGatewayReversal({ tenantId: T, merchantOrderId: 'ord-ph-rev', transactionId: returning.id, reversal: paymobReversal(returning) });
  assert.equal(second.duplicate, true);
  const requests = await rows("SELECT amount FROM refund_requests WHERE tenant_id=? AND payment_id='paymob-ord-ph-rev'", [T]);
  assert.deepEqual(requests.map(r => Number(r.amount)), [700]);
});

test('a second partial refund on one payment is its own request; transaction 9 is not found inside transaction 99', { skip }, async () => {
  const { recordGatewayReversal } = require('../../lib/paymobReview');
  const { paymobReversal } = require('../../lib/paymobGateway');
  await order('ord-ph-two', 1000);
  await finalise('ord-ph-two', 'TX-PH-W1', { amountCents: 100000, currency: 'EGP' }, T);
  const back = (id, cents, total) => ({ id, success: 'true', is_refund: 'true', amount_cents: String(cents), refunded_amount_cents: String(total), currency: 'EGP', parent_transaction: 'TX-PH-W1' });
  await recordGatewayReversal({ tenantId: T, merchantOrderId: 'ord-ph-two', transactionId: '99', reversal: paymobReversal(back('99', 30000, 30000)) });
  const second = await recordGatewayReversal({ tenantId: T, merchantOrderId: 'ord-ph-two', transactionId: '9', reversal: paymobReversal(back('9', 20000, 50000)) });
  assert.equal(second.recorded, true, 'a refund of 200 after one of 300 is new money back');
  const requests = await rows("SELECT amount FROM refund_requests WHERE tenant_id=? AND payment_id='paymob-ord-ph-two' ORDER BY amount", [T]);
  assert.deepEqual(requests.map(r => Number(r.amount)), [200, 300], 'each refund its own amount, not the total returned so far');
});

test('a refund Paymob made is booked on the Paymob box, not a cash box', { skip }, async () => {
  const { recordGatewayReversal } = require('../../lib/paymobReview');
  const { paymobReversal } = require('../../lib/paymobGateway');
  await order('ord-ph-box', 500);
  await finalise('ord-ph-box', 'TX-PH-B1', { amountCents: 50000, currency: 'EGP' }, T);
  const callback = { id: 'TX-PH-B1-BACK', success: 'true', is_refund: 'true', amount_cents: '50000', currency: 'EGP', parent_transaction: 'TX-PH-B1' };
  const { refundRequestId } = await recordGatewayReversal({ tenantId: T, merchantOrderId: 'ord-ph-box', transactionId: callback.id, reversal: paymobReversal(callback) });
  const refunds = require('../../routes/finance/refunds');
  const res = await call(refunds, 'put', '/api/admin/finance/refunds/:id', {
    params: { id: refundRequestId }, staff: MANAGER, body: { status: 'APPROVED', box: 'كاش', force: true, forceReason: 'تجربة' },
  });
  assert.equal(res.statusCode, 409, JSON.stringify(res.body));
  assert.equal(res.body.code, 'PAYMOB_REFUND_BOX');
  assert.equal(String((await one('SELECT status FROM refund_requests WHERE id=?', [refundRequestId])).status).toUpperCase(), 'PENDING');
});
