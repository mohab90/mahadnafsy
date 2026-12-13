'use strict';
/**
 * QA report, 12 Dec 2026, item 4: over HTTP on a real MariaDB, two different certificates at one price on one day (the institute's at 700,
 * then the American board's at 700) were refused as one payment entered twice. The duplicate check now compares what the payment is for:
 * its type and its certificate type. The same certificate entered twice is still refused. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-twocerts-it';
const COURSE = 'co-twocerts-1';
let pool; let app; let admin;
const record = (subscriber, payment) => app.call('POST', '/api/admin/subscriber-payments', {
  session: admin,
  body: { subscriber_id: subscriber, payment: { amount: 700, currency: 'EGP', courseId: COURSE, paymentMethod: 'خزنة الدقي - كاش', status: 'pending',
    nameEn: 'Mona Ahmed Hassan', courseStartDate: '2026-09-01', courseEndDate: '2026-11-30', at: '2026-12-12', ...payment } },
});

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  // Every certificate has its price (13 Dec 2026, the owner: «كل الشهادات مسعره»): a payment on one with none is refused.
  await pool.query("REPLACE INTO tenant_settings (id, tenant_id, section, config_json) VALUES (UUID(), ?, 'content', ?)", [T, JSON.stringify({ extra_cert_pricing: JSON.stringify({ INSTITUTE: { egyptianEGP: 700 }, AMERICAN_BOARD: { egyptianEGP: 700 } }) })]);
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, title_en, description, short_description, instructor, thumbnail, category, type, price_egp)
     VALUES (?, ?, 'دبلومة', 'Diploma', '', '', '', '', 'GENERAL', 'RECORDED', 3000)`, [COURSE, T]);
  for (const [id, phone] of [['sub-twocerts-1', '01044410001'], ['sub-twocerts-2', '01044410002']]) {
    await pool.query(
      `INSERT INTO subscribers (id, tenant_id, name, name_en, phone, branch, branch_id, is_active, created_at)
       VALUES (?, ?, 'منى أحمد', 'Mona Ahmed Hassan', ?, 'ONLINE_EGYPT', 'branch-online-egypt', 1, UTC_TIMESTAMP())`, [id, T, phone]);
  }
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-twocerts-admin', role: 'ADMIN', name: 'المدير' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test("the institute's certificate and the American board's, both 700 on one day, are two payments", { skip }, async () => {
  const first = await record('sub-twocerts-1', { paymentType: 'CERTIFICATE', certType: 'institute' });
  assert.equal(first.status, 200, first.text);
  const second = await record('sub-twocerts-1', { paymentType: 'CERTIFICATE', certType: 'american_board' });
  assert.equal(second.status, 200, second.text);
  const [[row]] = await pool.query("SELECT COUNT(*) AS n FROM payments WHERE tenant_id=? AND subscriber_id='sub-twocerts-1' AND deleted_at IS NULL", [T]);
  assert.equal(Number(row.n), 2);
});

test('the same certificate entered twice is still refused', { skip }, async () => {
  const first = await record('sub-twocerts-2', { paymentType: 'CERTIFICATE', certType: 'institute' });
  assert.equal(first.status, 200, first.text);
  const again = await record('sub-twocerts-2', { paymentType: 'CERTIFICATE', certType: 'institute' });
  assert.equal(again.status, 409, again.text);
});
