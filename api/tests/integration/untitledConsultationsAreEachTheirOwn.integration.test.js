'use strict';
/**
 * QA 30: a consultation paid by card had no title, and the client's extras grouped by title ran every one of them together: three consultations of 500 read
 * as one priced 500 and paid 1,500. Each untitled consultation is its own service now, and a card payment carries the order's title. Real MariaDB; DB_* only.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-untitled-consult-it';
let pool; let clientMoney;
let no = 771000;
const pay = (id, amount, title = null, status = 'paid') => pool.query(
  `INSERT INTO payments (id, tenant_id, subscriber_id, date, payment_no, amount, currency, amount_egp, payment_type, payment_method, status, item_title, course_expected)
   VALUES (?, ?, 'sub-uc', NOW(), ?, ?, 'EGP', ?, 'CONSULTATION', 'online_paymob', ?, ?, ?)`, [id, T, no++, amount, amount, status, title, amount]);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  ({ clientMoney } = require('../../lib/clientMoney'));
  await pool.query('DELETE FROM payments WHERE tenant_id=?', [T]);
  await pool.query('DELETE FROM subscribers WHERE tenant_id=?', [T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id, is_active, created_at) VALUES ('sub-uc', ?, 'عميل', '01066633771', 'ONLINE_EGYPT', 'branch-online-egypt', 1, NOW())", [T]);
});
after(async () => { if (!ENABLED) return; await pool.query('DELETE FROM payments WHERE tenant_id=?', [T]); await pool.query('DELETE FROM subscribers WHERE tenant_id=?', [T]); await pool.end().catch(() => {}); });

test('three untitled consultations are three services, each paid; a titled one paid in two parts stays one', { skip }, async () => {
  await pay('p-uc1', 500); await pay('p-uc2', 500); await pay('p-uc3', 500);
  await pay('p-uc4', 400, 'استشارة د. سارة'); await pay('p-uc5', 400, 'استشارة د. سارة');
  await pool.query("UPDATE payments SET course_expected=800 WHERE id IN ('p-uc4','p-uc5')");
  const money = await clientMoney(pool, { tenantId: T, subscriberId: 'sub-uc' });
  const untitled = money.extras.filter(line => line.title === 'consultation');
  assert.deepEqual(untitled.map(line => [line.agreed, line.paid, line.remaining]), [[500, 500, 0], [500, 500, 0], [500, 500, 0]]);
  const titled = money.extras.filter(line => line.title === 'استشارة د. سارة');
  assert.deepEqual(titled.map(line => [line.agreed, line.paid, line.remaining]), [[800, 800, 0]]);
  assert.equal(money.totals.EGP.remaining, 0);
});
