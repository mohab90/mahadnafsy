'use strict';
/**
 * 28 Nov 2026, Nashwa (the Dokki manager, a custom permission grid): «تعذر» on every round action. Each thing she does on the schedule, driven over HTTP as a
 * DAQQI_MANAGER holding exactly the boxes the routes ask for — so a screen that calls a route behind a box the grid does not carry shows up here, by name.
 * Real app and MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-dokki-grid-it';
let pool; let app; let nashwa;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp)
     VALUES ('co-dg-1', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 1000)`, [T]);
  await pool.query(
    `INSERT INTO daqqi_rounds (id, code, course_id, instructor_name, reception_name, day_of_week, start_date, time_slot, status, tenant_id, branch, room)
     VALUES ('dr-dg-1', '9301', 'co-dg-1', 'م', '', 'الأحد', '2099-09-06 18:00:00', 'EVENING', 'ACTIVE', ?, 'DAQQI', 'قاعة 3'),
            ('dr-dg-2', '9302', 'co-dg-1', 'م', '', 'الاثنين', '2099-09-07 18:00:00', 'EVENING', 'ACTIVE', ?, 'DAQQI', NULL)`, [T, T]);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at) VALUES
       ('sub-dg-1', ?, 'عميلة 1', '01077710001', 'dg1@example.test', 'DAQQI', 'branch-daqqi', 1, UTC_TIMESTAMP()),
       ('sub-dg-2', ?, 'عميلة 2', '01077710002', 'dg2@example.test', 'DAQQI', 'branch-daqqi', 1, UTC_TIMESTAMP())`, [T, T]);
  await pool.query("INSERT INTO daqqi_attendees (round_id, subscriber_id, tenant_id, name, phone, booked_at) VALUES ('dr-dg-1', 'sub-dg-2', ?, 'عميلة 2', '0100', NOW())", [T]);
  // A seat needs the round's course booked (lib/daqqiHousing.js seatRefusal, 2 Dec 2026): hers waits for review.
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, amount_egp, currency, status, payment_type, payment_method, date, branch, branch_id, created_at)
     VALUES ('dg-p0', ?, 'sub-dg-1', 'co-dg-1', 100, 100, 'EGP', 'pending', 'COURSE', 'cash', NOW(), 'DAQQI', 'branch-daqqi', NOW())`, [T]);
  app = await startApp(pool);
  // Her grid: the Dokki box and the dashboard — what the schedule itself is opened with.
  nashwa = await signInStaff(pool, app, { tenantId: T, id: 'st-dg-nashwa', role: 'DAQQI_MANAGER', name: 'نشوى', branchId: 'branch-daqqi', permissions: ['view_dashboard', 'manage_daqqi'] });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('on the Dokki box alone she lists the rounds, seats a client, moves one between rounds, and changes a round\'s start date', { skip }, async () => {
  assert.equal((await app.call('GET', '/api/admin/daqqi-rounds', { session: nashwa })).status, 200);
  const seat = await app.call('POST', '/api/admin/daqqi-rounds/dr-dg-2/attendees', { session: nashwa, body: { subscriberId: 'sub-dg-1' } });
  assert.equal(seat.status, 200, seat.text);
  const move = await app.call('POST', '/api/admin/daqqi-rounds/transfer-attendee', { session: nashwa, body: { subscriberId: 'sub-dg-2', fromRoundId: 'dr-dg-1', toRoundId: 'dr-dg-2' } });
  assert.equal(move.status, 200, move.text);
  const round = { id: 'dr-dg-1', branch: 'DAQQI', courseId: 'co-dg-1', dayOfWeek: 'الأحد', timeSlot: 'مساءً', room: 'قاعة 3', status: 'active', startDate: '2099-09-13' };
  const dated = await app.call('POST', '/api/admin/daqqi-rounds', { session: nashwa, body: round });
  assert.equal(dated.status, 200, dated.text);
  assert.equal((await pool.query("SELECT DATE_FORMAT(start_date, '%Y-%m-%d') AS d FROM daqqi_rounds WHERE id='dr-dg-1'"))[0][0].d, '2099-09-13');
});

test('the add-clients and the housing screens read the picked clients by id — behind the Dokki box too, not behind another one', { skip }, async () => {
  const read = await app.call('GET', '/api/staff/subscribers?ids=sub-dg-1,sub-dg-2&limit=50', { session: nashwa });
  assert.equal(read.status, 200, read.text);
  assert.deepEqual(read.body.map(row => row.id).sort(), ['sub-dg-1', 'sub-dg-2']);
});

test('she asks for a round\'s certificates with the days the course ran', { skip }, async () => {
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, amount_egp, currency, status, payment_type, payment_method, date, branch_id, created_at)
     VALUES ('dg-p1', ?, 'sub-dg-1', 'co-dg-1', 1000, 1000, 'EGP', 'paid', 'COURSE', 'cash', NOW(), 'branch-daqqi', NOW())`, [T]);
  const asked = await app.call('POST', '/api/admin/dokki-certificate-requests', {
    session: nashwa, body: { roundId: 'dr-dg-2', subscriberIds: ['sub-dg-1'], names: { 'sub-dg-1': 'Mona Ali' }, startDate: '2099-09-07', endDate: '2099-10-19' },
  });
  assert.equal(asked.status, 200, asked.text);
});

test('29 Nov 2026: she moves a running round to another day and slot, and marks and reads its attendance', { skip }, async () => {
  await pool.query(
    `INSERT INTO daqqi_rounds (id, code, course_id, instructor_name, reception_name, day_of_week, start_date, time_slot, status, tenant_id, branch, room)
     VALUES ('dr-dg-3', '9303', 'co-dg-1', 'م', '', 'الثلاثاء', DATE_SUB(NOW(), INTERVAL 15 DAY), 'EVENING', 'ACTIVE', ?, 'DAQQI', 'قاعة 4')`, [T]);
  await pool.query("INSERT INTO daqqi_attendees (round_id, subscriber_id, tenant_id, name, phone, booked_at) VALUES ('dr-dg-3', 'sub-dg-1', ?, 'عميلة 1', '0100', NOW())", [T]);
  const [[{ d: started }]] = await pool.query("SELECT DATE_FORMAT(start_date, '%Y-%m-%d') AS d FROM daqqi_rounds WHERE id='dr-dg-3'");
  const moved = await app.call('POST', '/api/admin/daqqi-rounds', {
    session: nashwa, body: { id: 'dr-dg-3', branch: 'DAQQI', courseId: 'co-dg-1', dayOfWeek: 'الخميس', timeSlot: 'صباحاً', room: 'قاعة 4', status: 'active', startDate: started },
  });
  assert.equal(moved.status, 200, moved.text);
  const [[round]] = await pool.query("SELECT day_of_week FROM daqqi_rounds WHERE id='dr-dg-3'");
  assert.equal(round.day_of_week, 'الخميس');
  const mark = await app.call('POST', '/api/admin/daqqi-rounds/dr-dg-3/attendance', { session: nashwa, body: { subscriberId: 'sub-dg-1', sessionNumber: 1 } });
  assert.equal(mark.status, 201, mark.text);
  const list = await app.call('GET', '/api/admin/daqqi-rounds/dr-dg-3/attendance', { session: nashwa });
  assert.equal(list.status, 200, list.text);
  const undo = await app.call('DELETE', '/api/admin/daqqi-rounds/dr-dg-3/attendance/sub-dg-1/1', { session: nashwa });
  assert.equal(undo.status, 200, undo.text);
});
