'use strict';
/**
 * 10 Dec 2026, the owner: «فلوس الشهاده عميل دفع قسط للشهاده اتسجل كل قسط لوحدة بدل ما يتجمعو مع بعض» — two requests of one certificate (1,500 then 500 of a 2,900
 * certificate) become one owing 900; a pair whose money passes one certificate's price is left for the owner (tools/merge-duplicate-certificate-requests.cjs).
 * Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-certjoin-it';
let pool;

const request = (id, sub, status, price, paid, day) => pool.query(
  `INSERT INTO certificate_requests (id, certificate_code, subscriber_id, bundle_id, type, status, price, paid_amount, currency, tenant_id, requested_at, active_request_marker)
   VALUES (?, ?, ?, 'bu-cj', '014', ?, ?, ?, 'EGP', ?, ?, NULL)`, [id, `CJ-${id}`, sub, status, price, paid, T, day]);
const pay = (id, sub, requestId, amount) => pool.query(
  `INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, payment_type, payment_method, status, date, certificate_request_id)
   VALUES (?, ?, ?, ?, ?, 'EGP', 'CERTIFICATE', 'cash', 'paid', NOW(), ?)`, [id, T, sub, amount, amount, requestId]);

async function clean() {
  for (const table of ['payments', 'client_item_money', 'certificate_requests', 'subscribers', 'bundles']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
}
before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'Cert join IT', 'active')", [T, T]);
  await pool.query("INSERT INTO bundles (id, tenant_id, title, description, price_egp) VALUES ('bu-cj', ?, 'مسار', '', 5000)", [T]);
  for (const sub of ['sub-cj-1', 'sub-cj-2']) await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch) VALUES (?, ?, 'عميلة', ?, 'ONLINE_EGYPT')", [sub, T, `0105557${sub.slice(-1)}000`]);
  // One certificate in two instalments, each on a request of its own.
  await request('cr-a1', 'sub-cj-1', 'PRICED', 2900, 1500, '2026-11-03'); await pay('pay-cj-1', 'sub-cj-1', 'cr-a1', 1500);
  await request('cr-a2', 'sub-cj-1', 'PRICED', 2900, 500, '2026-11-18'); await pay('pay-cj-2', 'sub-cj-1', 'cr-a2', 500);
  await pool.query("INSERT INTO client_item_money (tenant_id, subscriber_id, item_key, agreed_price) VALUES (?, 'sub-cj-1', 'cert:cr-a2', 2900)", [T]);
  // Two whole certificates paid: not joined.
  await request('cr-b1', 'sub-cj-2', 'PAID', 2800, 2800, '2026-10-26');
  await request('cr-b2', 'sub-cj-2', 'PAID', 2800, 2800, '2026-11-02');
});
after(async () => { if (!ENABLED) return; await clean(); await pool.end(); });

test('one certificate\'s two instalment requests become one owing the rest; two paid-up certificates are left for the owner', { skip }, async () => {
  const { planCertificateJoins, joinCertificateGroup } = require('../../tools/merge-duplicate-certificate-requests.cjs');
  const plans = await planCertificateJoins(pool, { tenantId: T });
  const one = plans.find(plan => plan.subscriberId === 'sub-cj-1');
  const two = plans.find(plan => plan.subscriberId === 'sub-cj-2');
  assert.deepEqual([one.keep, one.gone, one.paid, one.skipped], ['cr-a1', ['cr-a2'], 2000, undefined]);
  assert.match(two.skipped, /أكتر من سعر شهادة واحدة/);
  const conn = await pool.getConnection();
  try { await conn.beginTransaction(); await joinCertificateGroup(conn, { tenantId: T, plan: one }); await conn.commit(); } finally { conn.release(); }
  const [requests] = await pool.query("SELECT id, status, price, paid_amount FROM certificate_requests WHERE tenant_id=? AND subscriber_id='sub-cj-1'", [T]);
  assert.deepEqual(requests.map(row => [row.id, row.status, Number(row.price), Number(row.paid_amount)]), [['cr-a1', 'PRICED', 2900, 2000]], 'one certificate: 2,000 paid, 900 left');
  const [payments] = await pool.query("SELECT certificate_request_id AS r FROM payments WHERE tenant_id=? AND subscriber_id='sub-cj-1'", [T]);
  assert.deepEqual(payments.map(row => row.r), ['cr-a1', 'cr-a1'], 'both instalments on it');
  const [money] = await pool.query("SELECT item_key FROM client_item_money WHERE tenant_id=? AND subscriber_id='sub-cj-1'", [T]);
  assert.deepEqual(money.map(row => row.item_key), ['cert:cr-a1'], 'its agreed price moved with it');
  assert.equal((await pool.query("SELECT COUNT(*) AS n FROM certificate_requests WHERE tenant_id=? AND subscriber_id='sub-cj-2'", [T]))[0][0].n, 2);
});
