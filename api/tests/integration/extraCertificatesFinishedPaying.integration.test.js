'use strict';
/**
 * 19 Nov 2026, the owner: «الشهادات الإضافية» — two buttons beside the filters: the clients who finished paying the certificate, and those who finished paying both
 * the certificate and the course. Filtered and counted by the server over every request, not the page on screen.
 * Real MariaDB, over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-cert-finished-it';
let pool; let app; let desk;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp)
     VALUES ('co-cf-1', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 2000)`, [T]);
  for (const [id, phone] of [['sub-cf-both', '01077700001'], ['sub-cf-fee', '01077700002'], ['sub-cf-none', '01077700003']]) {
    await pool.query(
      `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at)
       VALUES (?, ?, ?, ?, ?, 'ONLINE_EGYPT', 'branch-online-egypt', 1, UTC_TIMESTAMP())`, [id, T, id, phone, `${id}@example.test`]);
  }
  const request = (id, sub, paid) => pool.query(
    `INSERT INTO certificate_requests (id, certificate_code, subscriber_id, course_id, type, status, price, paid_amount, currency, tenant_id, requested_at)
     VALUES (?, ?, ?, 'co-cf-1', 'AMERICAN_BOARD', ?, 1000, ?, 'EGP', ?, '2026-11-10')`, [id, `C-${id}`, sub, paid >= 1000 ? 'PAID' : 'PRICED', paid, T]);
  const coursePay = (id, sub, amount) => pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, amount_egp, currency, payment_type, payment_method, status, date, branch, branch_id, course_expected)
     VALUES (?, ?, ?, 'co-cf-1', ?, ?, 'EGP', 'COURSE', 'كاش', 'paid', CURDATE(), 'ONLINE_EGYPT', 'branch-online-egypt', 2000)`, [id, T, sub, amount, amount]);
  await request('cr-cf-both', 'sub-cf-both', 1000); await coursePay('p-cf-both', 'sub-cf-both', 2000);
  await request('cr-cf-fee', 'sub-cf-fee', 1000); await coursePay('p-cf-fee', 'sub-cf-fee', 900);
  await request('cr-cf-none', 'sub-cf-none', 300); await coursePay('p-cf-none', 'sub-cf-none', 2000);
  app = await startApp(pool);
  desk = await signInStaff(pool, app, { tenantId: T, id: 'st-cf-desk', role: 'SUPPORT', name: 'خدمة العملاء' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

const list = query => app.call('GET', `/api/admin/certificate-requests?page=1&era=new${query}`, { session: desk });

test('the counts of the two buttons are over every request', { skip }, async () => {
  const res = await list('');
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(res.body.finished, { fee: 2, both: 1 });
});

test('«خلص فلوس الشهادة» keeps those whose certificate is paid; «خلص الشهادة والكورس» those whose course is paid too', { skip }, async () => {
  const fee = await list('&done=fee');
  assert.deepEqual(fee.body.rows.map(row => row.id).sort(), ['cr-cf-both', 'cr-cf-fee']);
  assert.equal(fee.body.total, 2);
  const both = await list('&done=both');
  assert.deepEqual(both.body.rows.map(row => row.id), ['cr-cf-both']);
  assert.equal(both.body.total, 1);
});

test('the old requests and the new ones are counted apart: one era never answers for the other', { skip }, async () => {
  await pool.query(
    `INSERT INTO certificate_requests (id, certificate_code, subscriber_id, course_id, type, status, price, paid_amount, currency, tenant_id, requested_at)
     VALUES ('cr-cf-old', 'C-cr-cf-old', 'sub-cf-fee', 'co-cf-1', 'AIN_SHAMS', 'PAID', 1000, 1000, 'EGP', ?, '2026-08-01')`, [T]);
  require('../../lib/db').cacheInvalidateLocal('figures:');
  const old = await app.call('GET', '/api/admin/certificate-requests?page=1&era=old&done=fee', { session: desk });
  assert.deepEqual(old.body.rows.map(row => row.id), ['cr-cf-old']);
  assert.equal(old.body.finished.fee, 1);
  const fresh = await list('&done=fee');
  assert.deepEqual(fresh.body.rows.map(row => row.id).sort(), ['cr-cf-both', 'cr-cf-fee'], 'asked right after the old era, the new one is still its own');
  assert.equal(fresh.body.finished.fee, 2);
});

test('the filter prices a certificate as its card does: what the card calls complete is in it, and nothing else', { skip }, async () => {
  await require('../../lib/tenantSettings').setTenantSetting('content', { extra_cert_pricing: JSON.stringify({ AMERICAN_BOARD: { egyptianEGP: 300, residentEGP: 300 } }) }, { tenantId: T, actorId: 'it' });
  require('../../lib/db').cacheInvalidateLocal('figures:');
  const cards = await list('');
  const complete = cards.body.rows.filter(row => row.complete).map(row => row.id).sort();
  assert.deepEqual(complete, ['cr-cf-both', 'cr-cf-fee', 'cr-cf-none'], 'the list asks 300 for it now');
  assert.deepEqual((await list('&done=fee')).body.rows.map(row => row.id).sort(), complete);
});
