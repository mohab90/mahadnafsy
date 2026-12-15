'use strict';
/** QA 46 and 47: a refund (its own negative payment row) shows on the management report's refunds line, not as a negative instalment, and comes off
 *  what the dashboard's figures say was taken. Real MariaDB. Only with DB_*. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-refund-figures-it';
let pool; let app; let admin; let today;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  const http = require('./support/http');
  await http.ensureTenant(pool, T);
  today = require('../../lib/dates').cairoToday();
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id, is_active, created_at) VALUES ('sub-rfg', ?, 'عميلة', '01066699551', 'ONLINE_EGYPT', 'branch-online-egypt', 1, NOW())", [T]);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('c-rfg', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 1000)", [T]);
  await pool.query("INSERT INTO payments (id, tenant_id, subscriber_id, course_id, date, payment_no, amount, currency, amount_egp, payment_type, payment_method, status, branch, branch_id, is_installment) VALUES ('p-rfg', ?, 'sub-rfg', 'c-rfg', ?, 898661, 1000, 'EGP', 1000, 'COURSE', 'خزنة', 'paid', 'ONLINE_EGYPT', 'branch-online-egypt', 0)", [T, today]);
  const conn = await pool.getConnection();
  try { await conn.beginTransaction(); await require('../../lib/refunds').applyRefundReversal({ paymentId: 'p-rfg', subscriberId: 'sub-rfg', refundAmount: 400, refundCurrency: 'EGP', tenantId: T, actor: 'a', box: 'خزنة' }, conn); await conn.commit(); } finally { conn.release(); }
  app = await http.startApp(pool);
  admin = await http.signInStaff(pool, app, { tenantId: T, id: 'st-rfg-admin', role: 'ADMIN' });
});
after(async () => { if (ENABLED) { await app?.close(); await pool.end().catch(() => {}); } });

test('the management report: the booking is whole, the refund is on its own line, the income is what was kept', { skip }, async () => {
  const report = await require('../../lib/managementReports').buildBranchReport({ tenantId: T, period: { period: 'custom', from: today, to: today }, today, withSeries: false });
  const { bookingsEgp, installmentsEgp, refundsEgp, incomeEgp } = report.total;
  assert.deepEqual({ bookingsEgp, installmentsEgp, refundsEgp, incomeEgp }, { bookingsEgp: 1000, installmentsEgp: 0, refundsEgp: 400, incomeEgp: 600 });
});

test('the dashboard figures: what was taken is net of the refund, and the refund is not an order', { skip }, async () => {
  const res = await app.call('GET', '/api/admin/analytics-summary?range=today', { session: admin, tenantId: T });
  assert.equal(res.status, 200, res.text);
  const egp = res.body.orders.inRange.filter(row => row.currency === 'EGP');
  assert.equal(egp.reduce((sum, row) => sum + row.amount, 0), 600);
  assert.equal(egp.reduce((sum, row) => sum + row.count, 0), 1);
  const course = res.body.orders.items.find(row => row.itemId === 'c-rfg');
  assert.equal(course.amount, 600);
});

test('one meaning of a booking (QA 48): the first payment on the course; a later one, a plan instalment and a refund are not', { skip }, async () => {
  const { BOOKING_COUNT_SQL, INSTALMENT_COUNT_SQL } = require('../../lib/managementReportsMoney');
  await pool.query("INSERT INTO payments (id, tenant_id, subscriber_id, course_id, date, payment_no, amount, currency, amount_egp, payment_type, payment_method, status, is_installment) VALUES ('p-rfg-later', ?, 'sub-rfg', 'c-rfg', ?, 898671, 300, 'EGP', 300, 'COURSE', 'خزنة', 'paid', 0), ('p-rfg-plan', ?, 'sub-rfg', 'c-rfg', ?, 898672, 200, 'EGP', 200, 'COURSE', 'خزنة', 'paid', 1)", [T, today, T, today]);
  const [[row]] = await pool.query(`SELECT SUM(${BOOKING_COUNT_SQL}) AS bookings, SUM(${INSTALMENT_COUNT_SQL}) AS instalments FROM payments p WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND p.status = 'paid'`, [T]);
  assert.deepEqual([Number(row.bookings), Number(row.instalments)], [1, 2]);
});
