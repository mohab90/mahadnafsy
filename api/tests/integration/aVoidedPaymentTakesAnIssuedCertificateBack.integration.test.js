'use strict';
/**
 * Review of 15 Nov 2026, finding 4: voiding a certificate's payment lowered its paid amount (lib/certificatePayments.js syncCertificateRequest) and left the request in
 * the stage it had reached, so a certificate «موجودة في الشركة» (or under review) stood with nothing paid for it, a stage the desk cannot reach by hand. A certificate still
 * in the institute (paid, in progress, issued) now goes back to «في انتظار تأكيد الدفعة» when the payments left no longer cover its price; one that has left it (shipped, at the
 * branch, delivered) keeps its stage — it is the managers' to take back. Real app and MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-cert-void-it';
let pool; let app; let manager; let admin;

const one = async (sql, params) => (await pool.query(sql, params))[0][0];
const request = id => one('SELECT status, paid_amount FROM certificate_requests WHERE id=?', [id]);
async function certificate(id, status, payments) {
  await pool.query(
    `INSERT INTO certificate_requests (id, certificate_code, subscriber_id, type, status, price, paid_amount, currency, tenant_id, requested_at)
     VALUES (?, ?, 'sub-cv-1', 'AIN_SHAMS', ?, 800, ?, 'EGP', ?, NOW())`, [id, `CODE-${id}`, status, payments.reduce((sum, amount) => sum + amount, 0), T]);
  for (const [index, amount] of payments.entries()) {
    await pool.query(
      `INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, status, payment_type, payment_method, date, branch_id, certificate_request_id, created_at)
       VALUES (?, ?, 'sub-cv-1', ?, ?, 'EGP', 'paid', 'CERTIFICATE', 'instapay', NOW(), 'branch-online-egypt', ?, NOW())`, [`${id}-p${index}`, T, amount, amount, id]);
  }
}
// Voiding a receipt is the owner's and the admin's (16 Nov 2026, lib/deleteRights.js canDeleteMoneyRecords): a manager is refused, so the admin voids.
const voidPayment = id => app.call('DELETE', `/api/admin/payments/${id}`, { session: admin, body: { reason: 'اتسجلت بالغلط' } });

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at)
     VALUES ('sub-cv-1', ?, 'عميلة', '01066600101', 'cv1@example.test', 'ONLINE_EGYPT', 'branch-online-egypt', 1, UTC_TIMESTAMP())`, [T]);
  app = await startApp(pool);
  manager = await signInStaff(pool, app, { tenantId: T, id: 'st-cv-mgr', role: 'MANAGER', name: 'مهاب المدير' });
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-cv-adm', role: 'ADMIN', name: 'الأدمن' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('a certificate still under review or with the responsible body goes back to waiting for payment when its only payment is voided', { skip }, async () => {
  await certificate('cv-review', 'NOT_SENT', [800]);
  assert.equal((await voidPayment('cv-review-p0')).status, 200);
  const row = await request('cv-review');
  assert.equal(Number(row.paid_amount), 0);
  assert.equal(String(row.status).toUpperCase(), 'PRICED');
});

test('voiding one of two payments takes a paid or issued certificate back; a payment that leaves it covered changes nothing', { skip }, async () => {
  await certificate('cv-half', 'PAID', [500, 300]);
  assert.equal((await voidPayment('cv-half-p1')).status, 200);
  const row = await request('cv-half');
  assert.equal(Number(row.paid_amount), 500);
  assert.equal(String(row.status).toUpperCase(), 'PRICED', '500 of 800 is not a paid certificate');

  await certificate('cv-prog', 'IN_PROGRESS', [800]);
  assert.equal((await voidPayment('cv-prog-p0')).status, 200);
  assert.equal(String((await request('cv-prog')).status).toUpperCase(), 'PRICED', 'in the responsible body with nothing paid: back too');

  await certificate('cv-over', 'IN_PROGRESS', [800, 100]);
  assert.equal((await voidPayment('cv-over-p1')).status, 200);
  assert.equal(String((await request('cv-over')).status).toUpperCase(), 'IN_PROGRESS', '800 of 800 still covers it');
});

test('a certificate already issued, printed or shipped keeps its stage', { skip }, async () => {
  await certificate('cv-issued', 'ISSUED', [800]);
  assert.equal((await voidPayment('cv-issued-p0')).status, 200);
  assert.equal(String((await request('cv-issued')).status).toUpperCase(), 'ISSUED', 'printed: the manager answers for it');
  await certificate('cv-shipped', 'SHIPPED', [800]);
  assert.equal((await voidPayment('cv-shipped-p0')).status, 200);
  const row = await request('cv-shipped');
  assert.equal(Number(row.paid_amount), 0);
  assert.equal(String(row.status).toUpperCase(), 'SHIPPED', 'it is on its way: the managers decide');
});

test('a manager cannot void a receipt: only the owner and the admin do', { skip }, async () => {
  await pool.query("INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, status, payment_type, payment_method, date, branch_id, created_at) VALUES ('p-mgr-1', ?, 'sub-cv-1', 100, 100, 'EGP', 'paid', 'OTHER', 'كاش', NOW(), 'branch-online-egypt', NOW())", [T]);
  const res = await app.call('DELETE', '/api/admin/payments/p-mgr-1', { session: manager, body: { reason: 'تجربة' } });
  assert.equal(res.status, 403, res.text);
  assert.equal(res.body.code, 'MONEY_DELETE_ADMIN_ONLY');
});
