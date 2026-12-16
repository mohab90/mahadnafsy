'use strict';
/**
 * QA 28: a code limited to N uses is not given to more people than that while
 * their checkouts wait for payment (lib/effectivePrice.js findPromoRow). A
 * checkout opened with the code in the last hour and not paid yet holds one use;
 * the customer who opened it is not blocked by their own checkout; an abandoned
 * one lets its use go after the hour. Against a real MariaDB; runs only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const TENANT = 'tenant-promo-hold-it';
let pool; let findPromoRow;

async function clean() {
  for (const table of ['orders', 'promo_codes']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [TENANT]).catch(() => {});
  await pool.query('DELETE FROM tenants WHERE id=?', [TENANT]).catch(() => {});
}
const openCheckout = (id, phone, email, minutesAgo = 5) => pool.query(
  `INSERT INTO orders (id, tenant_id, type, item_id, item_title, amount, currency, payment_method, customer_name, customer_email, customer_phone, coupon_code, status, created_at)
   VALUES (?, ?, 'COURSE', 'co-x', 'كورس', 100, 'EGP', 'TRANSFER', 'عميل', ?, ?, 'ONE', 'pending', NOW() - INTERVAL ? MINUTE)`,
  [id, TENANT, email, phone, minutesAgo]);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  ({ findPromoRow } = require('../../lib/effectivePrice'));
  await clean();
  await pool.query("INSERT INTO tenants (id, slug, name, status) VALUES (?, ?, 'Promo hold IT', 'suspended')", [TENANT, TENANT]);
  await pool.query(
    `INSERT INTO promo_codes (id, tenant_id, code, discount_type, discount_value, max_uses, active)
     VALUES ('pc-hold-1', ?, 'ONE', 'percent', 20, 1, 1)`, [TENANT]);
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('a code with one use left is held by an open checkout for others, not for the customer who opened it', { skip }, async () => {
  assert.ok(await findPromoRow(pool, { tenantId: TENANT, code: 'ONE' }), 'free before any checkout');
  await openCheckout('ord-hold-1', '01011111111', 'a@example.com');
  assert.equal(await findPromoRow(pool, { tenantId: TENANT, code: 'ONE', holder: { phone: '01022222222', email: 'b@example.com' } }), null);
  assert.ok(await findPromoRow(pool, { tenantId: TENANT, code: 'ONE', holder: { phone: '01011111111', email: '' } }), 'same phone');
  assert.ok(await findPromoRow(pool, { tenantId: TENANT, code: 'ONE', holder: { phone: '', email: 'A@example.com' } }), 'same email');
});

test('a checkout left unpaid for more than an hour lets its use go', { skip }, async () => {
  await pool.query("UPDATE orders SET created_at = NOW() - INTERVAL 61 MINUTE WHERE id='ord-hold-1'");
  assert.ok(await findPromoRow(pool, { tenantId: TENANT, code: 'ONE', holder: { phone: '01022222222' } }));
});

test('a paid order spends the use for everyone', { skip }, async () => {
  await pool.query("UPDATE orders SET status='paid' WHERE id='ord-hold-1'");
  assert.equal(await findPromoRow(pool, { tenantId: TENANT, code: 'ONE', holder: { phone: '01011111111' } }), null);
});
