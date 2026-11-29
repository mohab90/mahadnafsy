'use strict';
/**
 * 29 Nov 2026, the owner: an instalment of a client's certificate was refused with «المسار ليه شهادة واحدة». A payment that names no request pays the track's open
 * request; a second certificate of a track already paid up is still refused. Over HTTP, real MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');
const T = 'tenant-cert-instal-it';
let pool; let app; let admin; let n = 0;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('co-ci', ?, 'ك', '', '', '', '', 'GENERAL', 'RECORDED', 1000)", [T]);
  await pool.query("INSERT INTO bundles (id, tenant_id, title, description, price_egp) VALUES ('bu-ci', ?, 'مسار', '', 2000)", [T]);
  await pool.query("INSERT INTO bundle_courses (bundle_id, course_id, tenant_id) VALUES ('bu-ci', 'co-ci', ?)", [T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, name_en, phone, email, branch, branch_id, is_active, created_at) VALUES ('sub-ci', ?, 'عميلة المسار هنا', 'Hana Ali Omar', '01066611001', 'ci@example.test', 'ONLINE_EGYPT', 'branch-online-egypt', 1, UTC_TIMESTAMP())", [T]);
  await pool.query("INSERT INTO payments (id, tenant_id, subscriber_id, bundle_id, amount, amount_egp, currency, payment_type, payment_method, status, date) VALUES ('p-ci', ?, 'sub-ci', 'bu-ci', 2000, 2000, 'EGP', 'BUNDLE', 'كاش', 'paid', CURDATE())", [T]);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-ci', role: 'ADMIN', permissions: null });
});
after(async () => { if (!ENABLED) return; if (app) await app.close(); await pool.end().catch(() => {}); });

const pay = (amount, target, extra = {}) => app.call('POST', '/api/admin/subscriber-payments', {
  session: admin,
  body: { subscriberId: 'sub-ci', subscriber_id: 'sub-ci', payment: { paymentType: 'certificate', certType: 'INSTITUTE', amount, currency: 'EGP', paymentMethod: 'كاش', date: '2026-11-0' + (++n), courseExpected: 1000, nameEn: 'Hana Ali Omar', courseStartDate: '2026-01-01', courseEndDate: '2026-02-01', note: `قسط ${n}`, ...target, ...extra } },
});

test('the instalments of a track\'s certificate land on its one request, named or not', { skip }, async () => {
  const first = await pay(400, { courseId: 'co-ci' });
  assert.equal(first.status, 200, first.text);
  const second = await pay(300, { courseId: 'co-ci' });
  assert.equal(second.status, 200, second.text);
  const third = await pay(300, { bundleId: 'bu-ci' });
  assert.equal(third.status, 200, third.text);
  const [requests] = await pool.query('SELECT id, bundle_id FROM certificate_requests WHERE tenant_id=?', [T]);
  assert.equal(requests.length, 1, 'one certificate');
  const [payments] = await pool.query("SELECT certificate_request_id AS id, amount FROM payments WHERE tenant_id=? AND payment_type='CERTIFICATE'", [T]);
  assert.deepEqual([...new Set(payments.map(p => p.id))], [requests[0].id]);
  assert.equal(payments.reduce((sum, p) => sum + Number(p.amount), 0), 1000);
});

test('once it is paid up, another certificate of the track is still refused', { skip }, async () => {
  await pool.query("UPDATE certificate_requests SET status='PAID', paid_amount=1000 WHERE tenant_id=?", [T]);
  const again = await pay(200, { courseId: 'co-ci' });
  assert.equal(again.status, 409, again.text);
});
