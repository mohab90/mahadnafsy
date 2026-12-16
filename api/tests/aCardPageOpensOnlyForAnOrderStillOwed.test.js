'use strict';
// QA report, 12 Dec 2026, items 22 and 23, through the real route handlers with an in-memory database (no network):
// - a card page (POST /api/payments/paymob-init) opens only for an order still waiting to be paid;
// - a refund or a void that Paymob calls back about is not read as a payment, and reaches lib/paymobReview.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const R = rel => path.join(__dirname, '..', rel);
const db = {
  calls: [], script: [],
  async query(sql, params = []) {
    const flat = String(sql).replace(/\s+/g, ' ').trim();
    db.calls.push({ sql: flat, params });
    for (const [pattern, answer] of db.script) if (pattern.test(flat)) return typeof answer === 'function' ? answer(params) : answer;
    return /^(INSERT|UPDATE|DELETE)/i.test(flat) ? [{ affectedRows: 1 }] : [[]];
  },
  reset(script = []) { db.calls = []; db.script = script; },
};
const conn = { query: (...a) => db.query(...a), async beginTransaction() {}, async commit() {}, async rollback() {}, release() {} };
const stub = (rel, exports) => { const file = require.resolve(R(rel)); require.cache[file] = { id: file, filename: file, loaded: true, exports }; };
stub('lib/db', {
  pool: { query: (...a) => db.query(...a), getConnection: async () => conn },
  cached: async (_k, _t, fn) => fn(), cacheInvalidate() {}, requireDb: (_q, _s, n) => n(), isDbDown: () => false,
});
stub('lib/notification', { createNotification: async () => {} });
const heard = [];
stub('lib/paymobReview', {
  PAYMOB_GATEWAY_ACTOR: 'paymob',
  holdCapturedMoney: async () => ({ held: true }),
  recordGatewayReversal: async args => { heard.push(args); return { recorded: true }; },
});
const hmac = require(R('lib/paymobHmac'));
stub('lib/paymobHmac', { ...hmac, verifyPaymobHmac: () => true });
const saas = require(R('lib/saasSettings'));
const GATEWAY = { enabled: true, mode: 'sandbox', paymob: { api_key: 'k', hmac_secret: 's', integration_id_card: '1', iframe_id: '42' } };
stub('lib/saasSettings', { ...saas, getPaymentGatewaySettings: async () => GATEWAY, isPaymobActive: () => true });
const finalised = [];
const realFinalise = require(R('lib/paymobFinalise'));
stub('lib/paymobFinalise', { ...realFinalise, finalisePaymobOrder: async (...args) => { finalised.push(args); return { found: true }; }, resolvePaymobMerchantOrder: async ({ merchantOrderId }) => merchantOrderId });
global.fetch = async url => ({ ok: true, status: 200, text: async () => JSON.stringify(url.includes('auth/tokens') ? { token: 'tok' } : url.includes('ecommerce/orders') ? { id: 555 } : { token: 'paykey' }) });

const router = require(R('routes/public-orders'));
const handler = p => { const l = router.stack.find(i => i.route && i.route.path === p); return l.route.stack[l.route.stack.length - 1].handle; };
async function call(p, body) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(x) { this.body = x; return this; } };
  await handler(p)({ body, query: {}, tenantId: 'tenant-default', headers: {}, ip: '127.0.0.1', get: () => undefined }, res);
  return res;
}
const reserved = status => [[{ id: 'ord-1', type: 'OTHER', item_id: 'x', amount: 500, currency: 'EGP', status, notes: '{}' }]];

test('a paid order gets no new card page', async () => {
  db.reset([[/FROM orders WHERE id=\? AND tenant_id=\? LIMIT 1/, reserved('PAID')]]);
  const res = await call('/api/payments/paymob-init', { orderId: 'ord-1' });
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.code, 'ORDER_ALREADY_PAID');
});

test('a failed or refunded order gets no card page', async () => {
  for (const status of ['FAILED', 'REFUNDED']) {
    db.reset([[/FROM orders WHERE id=\? AND tenant_id=\? LIMIT 1/, reserved(status)]]);
    const res = await call('/api/payments/paymob-init', { orderId: 'ord-1' });
    assert.equal(res.statusCode, 409, status);
    assert.equal(res.body.code, 'ORDER_NOT_PENDING');
  }
});

test('an order still owed gets its card page', async () => {
  db.reset([[/FROM orders WHERE id=\? AND tenant_id=\? LIMIT 1/, reserved('PENDING')]]);
  const res = await call('/api/payments/paymob-init', { orderId: 'ord-1' });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.match(res.body.iframeUrl, /paykey/);
});

test('a refund callback is heard as a refund, never credited as a payment', async () => {
  heard.length = 0; finalised.length = 0;
  const obj = { id: 77, success: true, is_refund: true, amount_cents: 20000, currency: 'EGP', parent_transaction: 66, order: { id: 9, merchant_order_id: 'ord-1' } };
  const res = await call('/api/webhooks/paymob', { obj });
  assert.equal(res.statusCode, 200);
  assert.equal(finalised.length, 0, 'nothing is credited');
  assert.equal(heard.length, 1);
  assert.deepEqual([heard[0].merchantOrderId, heard[0].reversal.kind, heard[0].reversal.amountCents, heard[0].reversal.parentTransactionId], ['ord-1', 'refund', 20000, '66']);
});

test('a void on the payment itself is heard; a failed refund moved no money and is left alone', async () => {
  heard.length = 0; finalised.length = 0;
  await call('/api/webhooks/paymob', { obj: { id: 66, success: true, is_voided: true, amount_cents: 50000, order: { id: 9, merchant_order_id: 'ord-1' } } });
  await call('/api/webhooks/paymob', { obj: { id: 78, success: false, is_refund: true, amount_cents: 50000, order: { id: 9, merchant_order_id: 'ord-1' } } });
  assert.equal(finalised.length, 0);
  assert.equal(heard.length, 1);
  assert.equal(heard[0].reversal.kind, 'void');
});

test('a payment callback is still credited', async () => {
  heard.length = 0; finalised.length = 0;
  await call('/api/webhooks/paymob', { obj: { id: 80, success: true, amount_cents: 50000, currency: 'EGP', order: { id: 9, merchant_order_id: 'ord-1' } } });
  assert.equal(finalised.length, 1);
  assert.equal(heard.length, 0);
});
