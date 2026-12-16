'use strict';
/**
 * Migration 493 (16 Dec 2026, architecture check F-02): a client file with a payment cannot be deleted by the database any more (it used to
 * take the payment with it); a client with nothing on file still can. Real MariaDB. Only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-client-keys-it';
let pool;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await require('./support/http').ensureTenant(pool, T);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, is_active, created_at) VALUES ('ck-paid', ?, 'عميلة دفعت', '01055500011', 1, NOW()), ('ck-empty', ?, 'ملف فاضي', '01055500012', 1, NOW())", [T, T]);
  await pool.query("INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, payment_type, payment_method, status, date) VALUES ('ck-pay', ?, 'ck-paid', 500, 500, 'EGP', 'COURSE', 'CASH', 'paid', '2026-12-01')", [T]);
});
after(async () => {
  if (!ENABLED) return;
  await pool.query('DELETE FROM payments WHERE tenant_id=?', [T]).catch(() => {});
  await pool.query('DELETE FROM subscribers WHERE tenant_id=?', [T]).catch(() => {});
  await pool.end().catch(() => {});
});

test('the nine keys on the database the server builds are RESTRICT', { skip }, async () => {
  const [rows] = await pool.query(
    "SELECT TABLE_NAME AS t, DELETE_RULE AS d FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME = 'subscribers' AND DELETE_RULE = 'CASCADE'");
  assert.deepEqual(rows, [], 'no key deletes rows along with a client');
});

test('a client with a payment is refused; the payment stays; an empty file can go', { skip }, async () => {
  await assert.rejects(pool.query("DELETE FROM subscribers WHERE tenant_id=? AND id='ck-paid'", [T]), error => error.code === 'ER_ROW_IS_REFERENCED_2');
  const [[pay]] = await pool.query("SELECT subscriber_id FROM payments WHERE tenant_id=? AND id='ck-pay'", [T]);
  assert.equal(pay.subscriber_id, 'ck-paid');
  await pool.query("DELETE FROM subscribers WHERE tenant_id=? AND id='ck-empty'", [T]);
  const [left] = await pool.query("SELECT id FROM subscribers WHERE tenant_id=? AND id='ck-empty'", [T]);
  assert.equal(left.length, 0);
});
