'use strict';
/**
 * 5 Dec 2026, the owner: in «المحاضرات» of a Dokki round, each lecture with how many came and how much was collected. GET /api/admin/daqqi-rounds/:roundId/collected gives the
 * round's clients' confirmed money by day, the round's course apart from the rest; a pending, deleted or other client's payment is not in it. Real MariaDB.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-lecture-money-it';
let pool; let app; let admin;
const pay = (id, sub, amount, day, extra = {}) => pool.query(
  `INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, amount_egp, currency, payment_type, payment_method, status, date, branch, deleted_at)
   VALUES (?, ?, ?, ?, ?, ?, 'EGP', ?, 'كاش', ?, ?, 'DAQQI', ?)`,
  [id, T, sub, extra.course === undefined ? 'co-lm' : extra.course, amount, amount, extra.type || 'COURSE', extra.status || 'paid', day, extra.deleted || null]);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('co-lm', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 1000)", [T]);
  await pool.query("INSERT INTO daqqi_rounds (id, tenant_id, code, course_id, instructor_name, reception_name, day_of_week, start_date, time_slot, status, branch) VALUES ('rd-lm', ?, '7201', 'co-lm', '', '', 'السبت', '2026-11-07', 'EVENING', 'ACTIVE', 'DAQQI')", [T]);
  for (const n of [1, 2]) await pool.query("INSERT INTO subscribers (id, tenant_id, client_code, name, phone, branch, branch_id, is_active) VALUES (?, ?, ?, 'عميل', ?, 'DAQQI', 'branch-daqqi', 1)", [`sub-lm-${n}`, T, `LM${n}`, `0106668800${n}`]);
  await pool.query("INSERT INTO daqqi_attendees (round_id, subscriber_id, tenant_id, name, phone, booked_at, amount_paid, attended_lectures) VALUES ('rd-lm', 'sub-lm-1', ?, 'عميل', '', NOW(), 0, 0)", [T]);
  await pay('p-lm-1', 'sub-lm-1', 500, '2026-11-07');
  await pay('p-lm-2', 'sub-lm-1', 300, '2026-11-07', { type: 'CERTIFICATE', course: null });
  await pay('p-lm-3', 'sub-lm-1', 200, '2026-11-14');
  await pay('p-lm-4', 'sub-lm-1', 999, '2026-11-14', { status: 'pending' });
  await pay('p-lm-5', 'sub-lm-1', 999, '2026-11-14', { deleted: '2026-11-15' });
  await pay('p-lm-6', 'sub-lm-2', 999, '2026-11-14');
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-lm-admin', role: 'ADMIN', name: 'مديرة' });
});
after(async () => { if (!ENABLED) return; await app?.close(); await pool.end().catch(() => {}); });

test('each day the round\'s clients paid, the course apart from the rest, confirmed money only', { skip }, async () => {
  const res = await app.call('GET', '/api/admin/daqqi-rounds/rd-lm/collected', { session: admin });
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(res.body.days, [{ day: '2026-11-07', course: 500, other: 300 }, { day: '2026-11-14', course: 200, other: 0 }]);
});
