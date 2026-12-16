'use strict';
/**
 * 14 Dec 2026, the owner: «اتاكد ان باي موب شغال كويس». Paymob Egypt charges in pounds, so a riyal price is sent to it in pounds at the day's rate
 * (lib/paymobGateway.js paymobCharge) and the pounds are what reach Paymob and, later, the bank. The payment was booked as riyals at the rate of the day it
 * was finalised, and the riyals were read in «أخرى» — the Paymob box never saw them, and the settlement of the same pounds took the box below zero. Now the
 * payment keeps its riyal price, its pounds value is the pounds charged (fx_source 'paymob_charge'), and it is pounds in the Paymob box, where the
 * settlement (net to the bank, the rest Paymob's fee) brings the box back to where it was. Real MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-paymob-riyal-it';
const BANK = 'تحويل بنكي';
let pool; let boxes;

const one = async (sql, params = []) => (await pool.query(sql, params))[0][0];
const balance = async key => (await boxes.currentBalances(pool, { tenantId: T })).get(key)?.balance ?? 0;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  boxes = require('../../lib/boxBalances');
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  // The day's rate is 13; the card page was opened at 13.05 — the pounds charged, not today's rate, are the money.
  await require('../../lib/tenantSettings').setTenantSetting('content', {
    'finance.payment_methods': 'كاش||تحويل بنكي', 'exchange.sar_to_egp': '13', 'exchange.usd_to_egp': '48', 'exchange.source': 'test', 'exchange.updated_at': new Date().toISOString(),
  }, { tenantId: T, db: pool });
  require('../../lib/finance').invalidateFxCache(T);
  await pool.query(
    `INSERT INTO orders (id, tenant_id, type, item_id, item_title, amount, currency, payment_method, customer_name, customer_phone, status, charge_amount, charge_currency, charge_fx_rate, created_at)
     VALUES ('ord-pr-1', ?, 'OTHER', 'item-pr', 'خدمة', 100, 'SAR', 'card', 'عميلة السعودية', '966551234567', 'pending', 1305, 'EGP', 13.05, UTC_TIMESTAMP())`, [T]);
});
after(async () => { if (!ENABLED) return; await pool.end().catch(() => {}); });

test('a riyal order charged in pounds is the pounds Paymob took: in the accounts and in the Paymob box, not in «أخرى»', { skip }, async () => {
  const paymobBefore = await balance('Paymob|EGP');
  const done = await require('../../lib/paymobFinalise').finalisePaymobOrder('ord-pr-1', 'TX-PR-1', { amountCents: 130500, currency: 'EGP' }, T);
  assert.ok(!done.heldForReview, JSON.stringify(done));
  const pay = await one("SELECT amount, currency, amount_egp, fx_source FROM payments WHERE tenant_id=? AND transaction_id='TX-PR-1'", [T]);
  assert.deepEqual([Number(pay.amount), pay.currency, Number(pay.amount_egp), pay.fx_source], [100, 'SAR', 1305, 'paymob_charge']);
  const line = await one("SELECT l.debit FROM journal_entry_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.tenant_id=? AND e.ref_type='payment' AND l.account_code='1100' AND l.debit > 0", [T]);
  assert.equal(Number(line.debit), 1305);
  assert.equal(await balance('Paymob|EGP'), paymobBefore + 1305);
  assert.equal(await balance('أخرى|SAR'), 0);
});

test('its settlement takes the same pounds out: the net to the bank, the rest Paymob\'s fee, and the Paymob box is back where it was', { skip }, async () => {
  const settle = require('../../lib/paymobSettlements');
  await settle.saveSettings(T, { bank_box: BANK });
  const before = await balance('Paymob|EGP');
  const { settlements } = settle.parseSettlementTable([['Settlement ID', 'Settlement Date', 'Gross Amount', 'Net Amount', 'Currency'], ['ST-PR-1', new Date().toISOString().slice(0, 10), '1305', '1280', 'EGP']]);
  const done = await settle.recordSettlements(T, settlements, { actor: 'tester' });
  assert.deepEqual([done.recorded, done.fees], [1, 25]);
  assert.equal(await balance('Paymob|EGP'), before - 1305);
  assert.equal(await balance(`${BANK}|EGP`), 1280);
});

test('a refund out of it leaves the Paymob box in the same pounds, in proportion, not at today\'s rate', { skip }, async () => {
  const { applyRefundReversal } = require('../../lib/refunds');
  const pay = await one("SELECT id, subscriber_id FROM payments WHERE tenant_id=? AND transaction_id='TX-PR-1'", [T]);
  const before = await balance('Paymob|EGP');
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await applyRefundReversal({ paymentId: pay.id, refundAmount: 40, refundCurrency: 'SAR', tenantId: T, actor: 'tester', reason: 'استرداد من Paymob', box: 'Paymob', gatewayConfirmed: true }, conn);
    await conn.commit();
  } catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
  const { id: refundId } = await one('SELECT id FROM payments WHERE tenant_id=? AND refund_of_payment_id=?', [T, pay.id]);
  const refund = await one('SELECT amount, amount_egp, fx_source FROM payments WHERE tenant_id=? AND id=?', [T, refundId]);
  // 40 of the 100 riyals is 40% of the 1,305 pounds charged: 522, not 40 × 13 = 520.
  assert.deepEqual([Number(refund.amount), Number(refund.amount_egp), refund.fx_source], [-40, -522, 'paymob_charge']);
  assert.equal(await balance('Paymob|EGP'), before - 522);
  assert.equal(await balance('أخرى|SAR'), 0);
});
