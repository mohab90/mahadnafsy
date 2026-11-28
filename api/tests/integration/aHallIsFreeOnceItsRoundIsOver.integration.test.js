'use strict';
/**
 * 28 Nov 2026, Nashwa: a round whose course had ended still kept its hall («القاعة محجوزة»), a booking from months ago kept it too, and
 * saving a round that already held the hall — adding clients to it, moving its start date — was refused over its own booking. Against a real MariaDB.
 *   - a new round is refused in a hall a running round holds at that day and slot
 *   - ... but not in one whose round is marked finished
 *   - ... and not because of a booking in the hall diary that is already over; one still to come does hold it
 *   - the round that holds the hall is saved again (clients, start date) without being refused over it
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const TENANT = 'tenant-hall-free-it';
let pool; let router;
const MANAGER = { id: 'st-hf-mg', name: 'مدير', role: 'DAQQI_MANAGER', permissions_json: '["manage_daqqi"]' };

async function save(body) {
  const layer = router.stack.find(item => item.route?.path === '/api/admin/daqqi-rounds' && item.route.methods.post);
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; } };
  const req = { params: {}, body, query: {}, headers: {}, tenantId: TENANT, user: { uid: 'u', email: 'x@example.test' }, staffRecord: MANAGER, isSuperAdmin: false, ip: '127.0.0.1', get: () => undefined };
  for (const handle of layer.route.stack.map(entry => entry.handle).filter(fn => !['requireAuth', 'requireAdminOrStaff'].includes(fn.name))) {
    let advanced = false;
    await handle(req, res, () => { advanced = true; });
    if (!advanced) break;
  }
  return res;
}
const clean = async () => {
  for (const table of ['daqqi_attendees', 'daqqi_rounds', 'classroom_bookings', 'physical_classrooms', 'courses', 'activity_logs', 'audit_events']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [TENANT]).catch(() => {});
  }
};
before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await clean();
  router = require('../../routes/daqqi-rounds');
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [TENANT, TENANT]).catch(() => {});
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type)
     VALUES ('co-hf-1', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED')`, [TENANT]);
  await pool.query("INSERT INTO physical_classrooms (id, tenant_id, name, capacity) VALUES ('pc-hf-1', ?, 'قاعة 4', 20), ('pc-hf-2', ?, 'قاعة 5', 20)", [TENANT, TENANT]);
  await pool.query(
    `INSERT INTO daqqi_rounds (id, tenant_id, code, course_id, instructor_name, reception_name, day_of_week, start_date, time_slot, status, branch, room)
     VALUES ('rd-hf-run', ?, '9201', 'co-hf-1', '', '', 'السبت', '2099-10-10', 'EVENING', 'ACTIVE', 'DAQQI', 'قاعة 1'),
            ('rd-hf-old', ?, '9202', 'co-hf-1', '', '', 'السبت', '2026-01-03', 'EVENING', 'FINISHED', 'DAQQI', 'قاعة 2')`, [TENANT, TENANT]);
  // Saturdays: one long gone, one far ahead.
  await pool.query(
    `INSERT INTO classroom_bookings (id, tenant_id, classroom_id, start_time, end_time) VALUES
       ('cb-hf-past', ?, 'pc-hf-1', '2020-01-04 18:00:00', '2020-01-04 20:00:00'),
       ('cb-hf-next', ?, 'pc-hf-2', '2099-10-10 18:00:00', '2099-10-10 20:00:00')`, [TENANT, TENANT]);
});
after(async () => { if (!ENABLED) return; await clean(); await pool.end(); });

const round = extra => ({ branch: 'DAQQI', courseId: 'co-hf-1', startDate: '2099-11-07', dayOfWeek: 'السبت', timeSlot: 'مساءً', status: 'new', ...extra });

test('a hall a running round holds at that day and slot is refused to a new round', { skip }, async () => {
  const res = await save(round({ room: 'قاعة 1' }));
  assert.equal(res.statusCode, 409, JSON.stringify(res.body));
  assert.match(res.body.error, /محجوزة/);
});

test('a hall whose round is finished is free for a new one', { skip }, async () => {
  const res = await save(round({ room: 'قاعة 2' }));
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
});

test('a booking in the hall diary that is over holds nothing; one still to come does', { skip }, async () => {
  assert.equal((await save(round({ room: 'قاعة 4' }))).statusCode, 200, 'the 2020 booking is over');
  const taken = await save(round({ room: 'قاعة 5' }));
  assert.equal(taken.statusCode, 409, JSON.stringify(taken.body));
  assert.match(taken.body.error, /نظام حجز القاعات/);
});

test('the round that holds the hall is saved again — clients, a new start date — without being refused over its own hall', { skip }, async () => {
  // The diary now has a booking to come on the same Saturday in that hall.
  await pool.query("INSERT INTO physical_classrooms (id, tenant_id, name, capacity) VALUES ('pc-hf-3', ?, 'قاعة 1', 20)", [TENANT]);
  await pool.query("INSERT INTO classroom_bookings (id, tenant_id, classroom_id, start_time, end_time) VALUES ('cb-hf-own', ?, 'pc-hf-3', '2099-10-10 18:00:00', '2099-10-10 20:00:00')", [TENANT]);
  const edited = await save(round({ id: 'rd-hf-run', room: 'قاعة 1', startDate: '2099-10-17', status: 'active' }));
  assert.equal(edited.statusCode, 200, JSON.stringify(edited.body));
  const [[row]] = await pool.query("SELECT DATE_FORMAT(start_date, '%Y-%m-%d') AS d FROM daqqi_rounds WHERE id='rd-hf-run'");
  assert.equal(row.d, '2099-10-17');
  // Taking the hall at another slot is still checked.
  const moved = await save(round({ id: 'rd-hf-run', room: 'قاعة 1', status: 'active', dayOfWeek: 'السبت', timeSlot: 'صباحاً', startDate: '2099-10-17' }));
  assert.equal(moved.statusCode, 409, JSON.stringify(moved.body));
});
