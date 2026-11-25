'use strict';
/**
 * Review of 25 Nov 2026, F19 / C4: correcting a payment read it without a lock, recorded the new one in one transaction and voided the old in another, so a
 * second correction (or a confirmation) landing in between left two live payments for one sum, or none. The correction is now one transaction that locks the original
 * first: two corrections at the same moment give one new payment and one 409. Real app and MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-pay-correct-lock-it';
let pool; let app; let manager;

const live = async () => (await pool.query(
  "SELECT id, amount, status FROM payments WHERE tenant_id=? AND subscriber_id='sub-pcl-1' AND deleted_at IS NULL ORDER BY created_at", [T]))[0];
async function payment(id, status = 'pending') {
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, status, payment_type, payment_method, date, branch_id, created_at)
     VALUES (?, ?, 'sub-pcl-1', 500, 500, 'EGP', ?, 'OTHER', 'instapay', NOW(), 'branch-online-egypt', NOW())`, [id, T, status]);
}
const correct = (id, amount) => app.call('PATCH', `/api/admin/payments/${id}`, { session: manager, body: { reason: 'المبلغ غلط', amount } });

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at)
     VALUES ('sub-pcl-1', ?, 'عميلة', '01066600777', 'pcl1@example.test', 'ONLINE_EGYPT', 'branch-online-egypt', 1, UTC_TIMESTAMP())`, [T]);
  app = await startApp(pool);
  manager = await signInStaff(pool, app, { tenantId: T, id: 'st-pcl-mgr', role: 'MANAGER', name: 'مهاب المدير' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('two corrections of one payment at the same moment leave exactly one live payment', { skip }, async () => {
  await payment('pcl-a');
  const [first, second] = await Promise.all([correct('pcl-a', 400), correct('pcl-a', 300)]);
  const statuses = [first.status, second.status].sort();
  assert.deepEqual(statuses, [200, 409], `one wins, one is told the payment changed: ${first.text} / ${second.text}`);
  const rows = await live();
  assert.equal(rows.length, 1, 'never two live payments for one sum');
  assert.ok([400, 300].includes(Number(rows[0].amount)));
});

test('a correction made after a change to the payment is refused, and a plain correction still replaces it', { skip }, async () => {
  await pool.query("UPDATE payments SET deleted_at=NOW() WHERE tenant_id=?", [T]);
  await payment('pcl-b');
  const ok = await correct('pcl-b', 450);
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.body.mode, 'replaced');
  const rows = await live();
  assert.equal(rows.length, 1);
  assert.equal(Number(rows[0].amount), 450);
  const again = await correct('pcl-b', 100);
  assert.ok([404, 409].includes(again.status), 'the old id is gone');
});
