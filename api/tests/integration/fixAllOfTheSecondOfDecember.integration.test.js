'use strict';
/**
 * What the 2 Dec 2026 live test found after the money guards (moneyGuardsOfTheSecondOfDecember), each over HTTP on a real MariaDB.
 * Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-fixall-it';
let pool; let app; let admin; let accountant; let support;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at)
     VALUES ('sub-fa-1', ?, 'عميل الاسترداد', '01099990011', 'fa1@example.test', 'ONLINE_EGYPT', 'branch-online-egypt', 1, UTC_TIMESTAMP())`, [T]);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-fa-admin', role: 'ADMIN', name: 'الأدمن' });
  accountant = await signInStaff(pool, app, { tenantId: T, id: 'st-fa-acc', role: 'ACCOUNTANT', name: 'المحاسب' });
  support = await signInStaff(pool, app, { tenantId: T, id: 'st-fa-support', role: 'SUPPORT', name: 'خدمة العملاء' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

// A3 — live: 300 asked on a 300 payment of which 60 had gone back; only the approval refused it.
test('a refund request above what is still refundable on the payment is refused when it is opened', { skip }, async () => {
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, currency, payment_type, payment_method, status, date, branch, branch_id)
     VALUES ('pay-fa-300', ?, 'sub-fa-1', 300, 'EGP', 'OTHER', 'كاش', 'paid', CURDATE(), 'ONLINE_EGYPT', 'branch-online-egypt'),
            ('pay-fa-ref', ?, 'sub-fa-1', -60, 'EGP', 'OTHER', 'كاش', 'paid', CURDATE(), 'ONLINE_EGYPT', 'branch-online-egypt')`, [T, T]);
  await pool.query("UPDATE payments SET source='refund', note='استرداد جزئي من دفعة pay-fa-300' WHERE id='pay-fa-ref'");
  const ask = amount => app.call('POST', '/api/admin/refund-requests/by-admin', {
    session: support, body: { subscriber_id: 'sub-fa-1', payment_id: 'pay-fa-300', amount, currency: 'EGP', reason: 'العميل طلب' },
  });
  const tooMuch = await ask(300);
  assert.equal(tooMuch.status, 409, tooMuch.text);
  assert.match(tooMuch.body.error, /\(240\)/);
  assert.match(tooMuch.body.error, /اتسترد 60 من 300/);
  const fits = await ask(240);
  assert.equal(fits.status, 200, fits.text);
});
