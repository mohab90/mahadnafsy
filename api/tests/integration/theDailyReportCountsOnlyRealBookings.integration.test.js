'use strict';
/**
 * 17 Dec 2026 review: the owner's daily report counted as «حجوزات جديدة» any course payment that was not an instalment — a refund row and the
 * second payment on a course booked weeks ago included. A booking is the client's first paid payment on a course (lib/sellerPayments.js, the rule
 * the bonuses count by; the owner, 15 Dec: booking from the first payment). Real MariaDB.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-daily-bookings-it';
let pool;

const { cairoToday, cairoDayStartUtc } = require('../../lib/dates');
const TODAY = cairoToday();
const noon = new Date(new Date(cairoDayStartUtc(TODAY)).getTime() + 12 * 3600 * 1000);
const weeksAgo = new Date(noon.getTime() - 20 * 86400 * 1000);
let seq = 0;
const payment = (sub, amount, at, { refundOf = null, branch = 'ONLINE_EGYPT' } = {}) => pool.query(
  `INSERT INTO payments (id, tenant_id, subscriber_id, date, amount, currency, fx_rate_to_egp, amount_egp, payment_type, course_id, status, branch, payment_method,
                         is_installment, refund_of_payment_id, source, created_at)
   VALUES (?, ?, ?, ?, ?, 'EGP', 1, ?, 'COURSE', 'co-db-1', 'paid', ?, 'كاش', 0, ?, ?, ?)`,
  [`pay-db-${++seq}`, T, sub, at, amount, amount, branch, refundOf, refundOf ? 'refund' : null, at]);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query("INSERT INTO courses (id, tenant_id, slug, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('co-db-1', ?, 'co-db-1', 'دورة', '', '', '', '', 'GENERAL', 'RECORDED', 3000)", [T]);
  for (const n of [1, 2, 3]) await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch) VALUES (?, ?, 'عميل', ?, 'DAQQI')", [`sub-db-${n}`, T, `0101990000${n}`]);
  await payment('sub-db-1', 1000, noon, { branch: 'DAQQI' });           // booked today: one booking
  await payment('sub-db-2', 1000, weeksAgo, { branch: 'DAQQI' });       // booked weeks ago ...
  await payment('sub-db-2', 500, noon, { branch: 'DAQQI' });            // ... and paid more today: not a new booking
  await payment('sub-db-3', 1000, weeksAgo, { branch: 'DAQQI' });       // booked weeks ago ...
  await payment('sub-db-3', -1000, noon, { refundOf: 'pay-db-4', branch: 'DAQQI' }); // ... and refunded today: not a booking
});
after(async () => { if (ENABLED) await pool.end(); });

test('the daily report counts the one real booking of the day, not a later payment or a refund', { skip }, async () => {
  const report = await require('../../lib/dailyIncomeReport').buildDailyIncomeReport({ tenantId: T, date: TODAY });
  assert.equal(report.counts.newBookings, 1);
});

test('the Dokki part of the owner\'s report counts the same way', { skip }, async () => {
  const { buildDailyIncomeReport } = require('../../lib/dailyIncomeReport');
  const report = await buildDailyIncomeReport({ tenantId: T, date: TODAY });
  const { extrasOf } = require('../../lib/ownerDailyReport');
  const extras = await extrasOf({ tenantId: T, report, parts: ['dokki'] });
  assert.equal(extras.dokki.bookings, 1);
});
