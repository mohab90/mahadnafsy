'use strict';
/**
 * 17 Dec 2026 review: a course whose money all went back read as owing its full price — in أرصدة مستحقة, the reminders, the collections lists and the
 * client's money card — because the refund leaves the booking's price on the item. Against a real MariaDB:
 *  - a 1,000 deposit on a 3,000 course, refunded in full: the course is closed and owes nothing, in every reader (clientMoney, itemBalances, the owing list);
 *  - a partial refund leaves the rest owed, as before;
 *  - a refunded course the client still holds (access given back by hand) is still owed.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-refund-owes-it';
const BOX = 'خزنة الدقي - كاش';
let pool;

async function inTx(fn) {
  const conn = await pool.getConnection();
  try { await conn.beginTransaction(); const out = await fn(conn); await conn.commit(); return out; } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
}

const CLIENTS = [['sub-ro-full', '01017300001', 'pay-ro-full'], ['sub-ro-part', '01017300002', 'pay-ro-part'], ['sub-ro-kept', '01017300003', 'pay-ro-kept']];

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp)
     VALUES ('co-ro', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 3000)`, [T]);
  for (const [id, phone, paymentId] of CLIENTS) {
    await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch) VALUES (?, ?, 'عميل', ?, 'ONLINE_EGYPT')", [id, T, phone]);
    await pool.query(
      `INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, currency, amount_egp, payment_type, payment_method, status, date, branch, course_expected)
       VALUES (?, ?, ?, 'co-ro', 1000, 'EGP', 1000, 'COURSE', ?, 'paid', CURDATE() - INTERVAL 3 DAY, 'ONLINE_EGYPT', 3000)`, [paymentId, T, id, BOX]);
    await pool.query(
      `INSERT INTO enrollments (id, tenant_id, subscriber_id, course_id, enrolled_at, status, entitlement_source)
       VALUES (?, ?, ?, 'co-ro', UTC_TIMESTAMP(), 'active', 'manual')`, [`en-${id}`, T, id]);
  }
});
after(async () => { if (ENABLED) await pool.end(); });

const refund = (subscriberId, paymentId, amount) => inTx(conn => require('../../lib/refunds').applyRefundReversal(
  { paymentId, subscriberId, refundAmount: amount, refundCurrency: 'EGP', tenantId: T, actor: 'test', box: BOX }, conn));

async function owes(subscriberId) {
  const { clientMoney } = require('../../lib/clientMoney');
  const { itemBalances } = require('../../lib/agreedPrice');
  const { loadOutstandingBalances } = require('../../lib/outstandingBalances');
  const card = (await clientMoney(pool, { tenantId: T, subscriberId })).items.find(line => line.item === 'co-ro');
  const sql = (await itemBalances(pool, { tenantId: T, subscriberId })).get('co-ro');
  const listed = (await loadOutstandingBalances(T, [subscriberId])).some(row => (row.id || row.subscriberId) === subscriberId);
  return { card: card?.remaining ?? 0, sql: sql?.remaining ?? 0, listed };
}

test('a deposit refunded in full: the course is closed and owes nothing anywhere', { skip }, async () => {
  await refund('sub-ro-full', 'pay-ro-full', 1000);
  const [[enrolment]] = await pool.query("SELECT status FROM enrollments WHERE id='en-sub-ro-full'");
  assert.equal(enrolment.status, 'revoked');
  assert.deepEqual(await owes('sub-ro-full'), { card: 0, sql: 0, listed: false });
});

test('a partial refund leaves the rest of the price owed', { skip }, async () => {
  await refund('sub-ro-part', 'pay-ro-part', 400);
  const now = await owes('sub-ro-part');
  assert.equal(now.card, 2400);
  assert.equal(now.sql, 2400);
  assert.equal(now.listed, true);
});

test('a refunded course the client was given back by hand is still owed', { skip }, async () => {
  await refund('sub-ro-kept', 'pay-ro-kept', 1000);
  await pool.query("UPDATE enrollments SET status='active' WHERE id='en-sub-ro-kept'");
  const now = await owes('sub-ro-kept');
  assert.equal(now.card, 3000);
  assert.equal(now.sql, 3000);
});
