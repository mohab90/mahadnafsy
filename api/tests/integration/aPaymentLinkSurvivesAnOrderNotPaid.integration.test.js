'use strict';
/**
 * A payment link is one-time, but it is spent by a payment, not by opening the checkout: when the card fails or the customer leaves for a transfer the
 * order stays unpaid and the same link opens again on that same order (never a second order for one link). Once the order is paid, or a receipt for it
 * is waiting or approved, the link is used. Against a real MariaDB; runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const TENANT = 'tenant-paylink-it';
let pool; let checkout; let links;

const handler = (router, path, method) => router.stack.find(item => item.route?.path === path && item.route.methods[method]).route.stack.at(-1).handle;
async function call(router, path, { body = {}, params = {}, method = 'post', user = null } = {}) {
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; }, set() { return this; } };
  await handler(router, path, method)({
    body, params, query: {}, tenantId: TENANT, headers: {}, ip: '127.0.0.1', socket: {}, get: () => undefined, ...(user ? { user } : {}),
  }, res);
  return res;
}
const user = { uid: 'uid-pl-1' };
const intent = token => call(checkout, '/api/public/checkout-intent', { user, body: { itemType: 'course', itemId: 'co-pl-1', paymentLinkToken: token, customerName: 'عميلة', customerPhone: '01017000001' } });

async function clean() {
  for (const table of ['payment_proofs', 'payment_links', 'orders', 'lead_events', 'leads', 'subscribers', 'courses', 'tenant_settings', 'notifications', 'client_code_counter']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [TENANT]).catch(() => {});
  }
  await pool.query('DELETE FROM tenants WHERE id=?', [TENANT]).catch(() => {});
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await clean();
  checkout = require('../../routes/lead-capture-crm');
  links = require('../../routes/finance/paymentLinks');
  await pool.query("INSERT INTO tenants (id, slug, name, status) VALUES (?, ?, 'Link IT', 'active')", [TENANT, TENANT]);
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES
       ('co-pl-1', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 1000)`, [TENANT]);
  await pool.query(
    "INSERT INTO subscribers (id, tenant_id, name, phone, branch, firebase_uid) VALUES ('sub-pl-1', ?, 'عميلة', '1017000001', 'ONLINE_EGYPT', 'uid-pl-1')", [TENANT]);
  for (const token of ['tok-pl-a', 'tok-pl-b', 'tok-pl-c']) {
    await pool.query(
      "INSERT INTO payment_links (id, tenant_id, token, item_type, item_id, amount, currency, expires_at) VALUES (?, ?, ?, 'course', 'co-pl-1', 700, 'EGP', DATE_ADD(NOW(), INTERVAL 7 DAY))", [`pl-${token}`, TENANT, token]);
  }
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('a link whose order was only opened (the card failed) opens again on the same order, once', { skip }, async () => {
  const first = await intent('tok-pl-a');
  assert.equal(first.statusCode, 200, JSON.stringify(first.body));
  assert.equal(first.body.amount, 700, 'the link\'s agreed amount');
  const shown = await call(links, '/api/payment-links/:token', { method: 'get', params: { token: 'tok-pl-a' } });
  assert.equal(shown.statusCode, 200, 'the link page still opens');

  const again = await intent('tok-pl-a');
  assert.equal(again.statusCode, 200, JSON.stringify(again.body));
  assert.equal(again.body.orderId, first.body.orderId, 'the same order, not a second one for the link');
  assert.equal((await pool.query("SELECT id FROM orders WHERE tenant_id=? AND item_id='co-pl-1'", [TENANT]))[0].length, 1);

  await pool.query("UPDATE orders SET status='paid' WHERE id=? AND tenant_id=?", [first.body.orderId, TENANT]);
  const spent = await intent('tok-pl-a');
  assert.equal(spent.statusCode, 409, 'paid: the link is used');
  assert.equal((await call(links, '/api/payment-links/:token', { method: 'get', params: { token: 'tok-pl-a' } })).statusCode, 409);
});

test('a receipt waiting for approval spends the link too', { skip }, async () => {
  const first = await intent('tok-pl-b');
  assert.equal(first.statusCode, 200, JSON.stringify(first.body));
  await pool.query(
    `INSERT INTO payment_proofs (id, tenant_id, order_id, subscriber_id, course_id, item_type, amount, currency, payment_method, status)
     VALUES ('pp-pl-1', ?, ?, 'sub-pl-1', 'co-pl-1', 'course', 700, 'EGP', 'instapay', 'PENDING')`, [TENANT, first.body.orderId]);
  const spent = await intent('tok-pl-b');
  assert.equal(spent.statusCode, 409, JSON.stringify(spent.body));
});
