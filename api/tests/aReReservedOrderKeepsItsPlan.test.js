'use strict';
// QA item 21: /api/orders/reserve is public. Sent with the id of an order the
// checkout made, it rewrote that order's notes, and the instalment plan in them
// went with it: Paymob then confirmed a 25% instalment as the whole course.
// Re-reserving is for the same order only.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const R = rel => path.join(__dirname, '..', rel);
const db = {
  calls: [], script: [],
  async query(sql, params = []) {
    const flat = String(sql).replace(/\s+/g, ' ').trim();
    db.calls.push({ sql: flat, params });
    for (const [pattern, answer] of db.script) if (pattern.test(flat)) return answer;
    return /^(INSERT|UPDATE|DELETE)/i.test(flat) ? [{ affectedRows: 1 }] : [[]];
  },
  reset(script = []) { db.calls = []; db.script = script; },
  wrote: re => db.calls.filter(c => re.test(c.sql)),
};
const conn = { query: (...a) => db.query(...a), async beginTransaction() {}, async commit() {}, async rollback() {}, release() {} };
const stub = (rel, exports) => { const file = require.resolve(R(rel)); require.cache[file] = { id: file, filename: file, loaded: true, exports }; };
stub('lib/db', {
  pool: { query: (...a) => db.query(...a), getConnection: async () => conn },
  cached: async (_k, _t, fn) => fn(), cacheInvalidate() {}, requireDb: (_q, _s, n) => n(), isDbDown: () => false,
});
const saas = require(R('lib/saasSettings'));
stub('lib/saasSettings', { ...saas, getPaymentGatewaySettings: async () => ({ enabled: true }), isPaymobActive: () => true });

const router = require(R('routes/public-orders'));
const layer = router.stack.find(l => l.route && l.route.path === '/api/orders/reserve');
const reserve = layer.route.stack[layer.route.stack.length - 1].handle;
async function call(body) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(x) { this.body = x; return this; } };
  await reserve({ body, query: {}, tenantId: 'tenant-default', headers: {}, ip: '127.0.0.1', get: () => undefined }, res);
  return res;
}
const existingOrder = row => [/^SELECT status, tenant_id, customer_email\b.* FROM orders WHERE id=\?/, [[{ status: 'pending', tenant_id: 'tenant-default', customer_email: 'me@x.test', ...row }]]];

test("the checkout's instalment order cannot be reserved again and lose its plan", async () => {
  db.reset([existingOrder({ type: 'COURSE', item_id: 'c1', amount: 1976, notes: JSON.stringify({ payMode: 'installment', planTotal: 7905 }) })]);
  const res = await call({ orderId: 'ord-inst-1', type: 'standalone', itemTitle: 'قسط شهادة', amount: 5, customerEmail: 'me@x.test' });
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.code, 'ORDER_ID_TAKEN');
  assert.equal(db.wrote(/^INSERT INTO orders/).length, 0, 'the notes were rewritten');
});

test('one entry of a plan, paid from the dashboard, keeps its entry', async () => {
  db.reset([existingOrder({ type: 'COURSE', item_id: 'c1', amount: 1000, notes: JSON.stringify({ checkout: 'plan_entry', payMode: 'plan_entry', planId: 'plan-1', entryIndex: 1 }) })]);
  const res = await call({ orderId: 'ord-plan-1', type: 'standalone', itemTitle: 'قسط شهادة', amount: 1, customerEmail: 'me@x.test' });
  assert.equal(res.statusCode, 409);
  assert.equal(db.wrote(/^INSERT INTO orders/).length, 0);
});

test('an order of another type or amount is not this one', async () => {
  db.reset([existingOrder({ type: 'STANDALONE_PAYMENT', item_id: '', amount: 300, notes: '{}' })]);
  const res = await call({ orderId: 'STND-1', type: 'standalone', itemTitle: 'قسط شهادة', amount: 5, customerEmail: 'me@x.test' });
  assert.equal(res.statusCode, 409);
});

test('the standalone page still reserves a new order, and the same one again', async () => {
  db.reset();
  const fresh = await call({ orderId: 'STND-2', type: 'standalone', itemTitle: 'قسط شهادة', amount: 300, customerEmail: 'me@x.test' });
  assert.equal(fresh.statusCode, 200, JSON.stringify(fresh.body));
  assert.equal(db.wrote(/^INSERT INTO orders/).length, 1);
  const type = db.wrote(/^INSERT INTO orders/)[0].params[3];
  db.reset([existingOrder({ type, item_id: '', amount: 300, notes: '{"subscriberEmail":null}' })]);
  const again = await call({ orderId: 'STND-2', type: 'standalone', itemTitle: 'قسط شهادة', amount: 300, customerEmail: 'me@x.test' });
  assert.equal(again.statusCode, 200, JSON.stringify(again.body));
  assert.equal(db.wrote(/^INSERT INTO orders/).length, 1);
});
