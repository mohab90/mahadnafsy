'use strict';
// 3 Dec 2026, the owner: «يبعتلي كل يوم تقرير بالاخطاء لو عميل مثلا حجز بسعر غير منطقي عميل غير مصري دخل بسعر مصري شهاده بردو مش بسعرها … ايضا يبعتلي تقرير المتاخرات».
// lib/dailyChecks.js against a real MariaDB: a course booked under half its price, a Saudi number booked in pounds, a certificate under its list price are found; a booking
// at its price is not; and the report text names them.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-daily-checks-it';
let pool;
const today = '2026-12-03';

async function clean() {
  for (const t of ['notifications', 'payments', 'certificate_requests', 'client_item_money', 'enrollments', 'subscribers', 'courses', 'tenant_settings']) await pool.query(`DELETE FROM ${t} WHERE tenant_id=?`, [T]).catch(() => {});
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await require('../../lib/tenantSettings').setTenantSetting('content', { extra_cert_pricing: JSON.stringify({ '001': { egyptianEGP: 1500, residentEGP: 1800, residentSAR: 300, foreignUSD: 80 } }) }, { tenantId: T, actorId: 'it' });
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp, price_sar) VALUES ('dc-course', ?, 'دبلومة', '', '', '', '', 'GENERAL', 'RECORDED', 6000, 900)", [T]);
  await pool.query(`INSERT INTO subscribers (id, tenant_id, client_code, name, phone, branch, is_active) VALUES
    ('dc-low', ?, 'DC1', 'عميل رخيص', '1017770301', 'ONLINE_EGYPT', 1),
    ('dc-sa', ?, 'DC2', 'عميل سعودي', '966551234567', 'ONLINE_EGYPT', 1),
    ('dc-ok', ?, 'DC3', 'عميل سليم', '1017770303', 'ONLINE_EGYPT', 1),
    ('dc-cert', ?, 'DC4', 'عميل شهادة', '1017770304', 'ONLINE_EGYPT', 1)`, [T, T, T, T]);
  await pool.query(`INSERT INTO certificate_requests (id, tenant_id, subscriber_id, type, status, price, paid_amount, currency, nationality) VALUES ('dc-req', ?, 'dc-cert', '001', 'PRICED', 900, 900, 'EGP', 'EGYPTIAN')`, [T]);
  await pool.query("INSERT INTO client_item_money (tenant_id, subscriber_id, item_key, agreed_price) VALUES (?, 'dc-cert', 'cert:dc-req', 900)", [T]);
  const pay = (id, sub, amount, expected, extra = {}) => [id, T, sub, amount, amount, 'EGP', extra.type || 'COURSE', 'CASH', 'paid', today, extra.cert ? null : 'dc-course', expected, extra.cert || null];
  await pool.query('INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, payment_type, payment_method, status, date, course_id, course_expected, certificate_request_id) VALUES ?',
    [[pay('dc-p1', 'dc-low', 1000, 2000), pay('dc-p2', 'dc-sa', 3000, 6000), pay('dc-p3', 'dc-ok', 3000, 6000), pay('dc-p4', 'dc-cert', 900, null, { type: 'CERTIFICATE', cert: 'dc-req' })]]);
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('the odd bookings of the day are found, and a booking at its price is not', { skip }, async () => {
  const { dailyChecks, composeDailyChecks } = require('../../lib/dailyChecks');
  const report = await dailyChecks(pool, { tenantId: T, today });
  const found = report.problems.map(problem => `${problem.kind}:${problem.clientId}`).sort();
  assert.deepEqual(found, ['certificate_below_price:dc-cert', 'foreign_at_egyptian_price:dc-sa', 'price_low:dc-low']);
  const text = composeDailyChecks(report);
  assert.match(text, /عميل رخيص/);
  assert.match(text, /رقمه مش مصري/);
  assert.match(text, /الشهادة متسجلة بـ 900 وسعرها 1,500/);
  assert.match(text, /أونلاين متأخرين \(مدفعوش من أكتر من 28 يوم\): 0 عميل/);
});

test('the report reaches the bell once a day, from ten in the morning', { skip }, async () => {
  const { runDailyChecksIfDue, TITLE } = require('../../lib/dailyChecksJob');
  assert.equal(await runDailyChecksIfDue({ tenantId: T, now: new Date('2026-12-03T06:00:00Z') }, pool), null, '08:00 Cairo: not yet');
  assert.ok(await runDailyChecksIfDue({ tenantId: T, now: new Date('2026-12-03T09:00:00Z') }, pool), '11:00 Cairo: sent');
  assert.equal(await runDailyChecksIfDue({ tenantId: T, now: new Date('2026-12-03T12:00:00Z') }, pool), null, 'once a day');
  const [rows] = await pool.query('SELECT message FROM notifications WHERE tenant_id=? AND title=?', [T, TITLE]);
  assert.equal(rows.length, 1);
  assert.match(rows[0].message, /3 حجز محتاج مراجعة/);
});
