'use strict';
/**
 * 1 Dec 2026, the owner: the site asks for what is LEFT of a certificate, priced as the desk prices it, with what waits for the accounts (a payment recorded, a receipt sent)
 * taken off; and an order made before other money reached the certificate is not paid as it was. Over HTTP, real MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInCustomer, ensureTenant } = require('./support/http');
const T = 'tenant-cert-ask-it';
let pool; let app; let customer; let no = 890000;
const intent = () => app.call('POST', '/api/public/checkout-intent', { session: customer, body: {
  itemId: 'cr-ask', itemType: 'certificate', itemTitle: 'شهادة', customerName: 'مشترية', customerEmail: customer.email, customerPhone: '01012345678', payMode: 'cash', amount: 1, currency: 'EGP' } });
const pay = (id, amount, status) => pool.query(
  `INSERT INTO payments (id, tenant_id, subscriber_id, date, payment_no, amount, currency, amount_egp, payment_type, payment_method, status, certificate_request_id)
   VALUES (?, ?, ?, NOW(), ?, ?, 'EGP', ?, 'CERTIFICATE', 'خزنة', ?, 'cr-ask')`, [id, T, customer.subscriberId, no++, amount, amount, status]);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  customer = await signInCustomer(pool, app, { tenantId: T, id: 'sub-ask', email: 'buyer.ask@example.test' });
  await require('../../lib/tenantSettings').setTenantSetting('content', { extra_cert_pricing: JSON.stringify({ AIN_SHAMS: { egyptianEGP: 1000, residentEGP: 1000, residentSAR: 0, foreignUSD: 0 } }) }, { tenantId: T, actorId: 'it' });
  await pool.query("INSERT INTO certificate_requests (id, certificate_code, subscriber_id, type, status, price, paid_amount, currency, tenant_id, requested_at) VALUES ('cr-ask', 'CODE-ASK', ?, 'AIN_SHAMS', 'PRICED', 800, 0, 'EGP', ?, NOW())", [customer.subscriberId, T]);
});
after(async () => { if (!ENABLED) return; if (app) await app.close(); await pool.end().catch(() => {}); });

test('the price is the desk\'s, less what is paid and what waits', { skip }, async () => {
  const whole = await intent();
  assert.equal(whole.status, 200, whole.text);
  assert.equal(Number(whole.body.amount), 1000, 'the list\'s price, as every screen of the desk');
  await pay('p-ask-1', 300, 'paid');
  await pool.query("UPDATE certificate_requests SET paid_amount=300 WHERE id='cr-ask'");
  await pay('p-ask-2', 200, 'pending');

  const stale = await app.call('POST', '/api/me/payment-proof', { session: customer, body: { order_id: whole.body.orderId, payment_method: 'instapay' } });
  assert.deepEqual([stale.status, stale.body.code], [409, 'CERTIFICATE_AMOUNT_CHANGED'], stale.text);

  const left = await intent();
  assert.equal(Number(left.body.amount), 500, left.text);
  const account = await app.call('GET', '/api/me/subscriber', { session: customer });
  const shown = account.body.extraCertificateRequests.find(r => r.id === 'cr-ask');
  assert.deepEqual([shown.price, shown.paidAmount, shown.pendingAmount], [1000, 300, 200]);

  const sent = await app.call('POST', '/api/me/payment-proof', { session: customer, body: { order_id: left.body.orderId, payment_method: 'instapay' } });
  assert.equal(sent.status, 200, sent.text);
  const again = await intent();
  assert.deepEqual([again.status, again.body.code], [409, 'CERTIFICATE_NOTHING_OWED'], 'the receipt waiting is the rest of it');
});

test('a card is not charged for an order the certificate no longer owes', { skip }, async () => {
  const { assertCertificateOrderStillOwed } = require('../../lib/certificatePayments');
  await assert.rejects(assertCertificateOrderStillOwed(pool, { tenantId: T, order: { id: 'other', type: 'CERTIFICATE', item_id: 'cr-ask', amount: 500 } }), e => e.code === 'CERTIFICATE_AMOUNT_CHANGED');
  await assertCertificateOrderStillOwed(pool, { tenantId: T, order: { id: 'other', type: 'COURSE', item_id: 'x', amount: 500 } });
});
