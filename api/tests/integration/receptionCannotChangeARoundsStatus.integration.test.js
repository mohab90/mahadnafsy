'use strict';
/**
 * The reception desk edits a round (room, day, instructor) but does not start or finish it:
 * the status is the manager's (stage-2 report, suggestion 15). Against a real MariaDB.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const TENANT = 'tenant-reception-status-it';
let pool; let router;

const RECEPTION = { id: 'st-rs-rc', name: 'ريسبشن', role: 'reception_daqqi', permissions: '["manage_daqqi"]' };
const MANAGER = { id: 'st-rs-mg', name: 'مدير', role: 'MANAGER', permissions: '["manage_daqqi"]' };

async function save(body, staff) {
  const layer = router.stack.find(item => item.route?.path === '/api/admin/daqqi-rounds' && item.route.methods.post);
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; } };
  const req = { params: {}, body, query: {}, headers: {}, tenantId: TENANT, user: { uid: 'u', email: 'x@example.test' }, staffRecord: staff, isSuperAdmin: false, ip: '127.0.0.1', get: () => undefined };
  const handlers = layer.route.stack.map(entry => entry.handle).filter(fn => !['requireAuth', 'requireAdminOrStaff'].includes(fn.name));
  for (const handle of handlers) {
    let advanced = false;
    await handle(req, res, () => { advanced = true; });
    if (!advanced) break;
  }
  return res;
}
const clean = async () => {
  for (const table of ['daqqi_attendees', 'daqqi_rounds', 'courses', 'activity_logs', 'audit_events']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [TENANT]).catch(() => {});
};
before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await clean();
  router = require('../../routes/daqqi-rounds');
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [TENANT, TENANT]).catch(() => {});
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type)
     VALUES ('co-rs-1', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED')`, [TENANT]);
  await pool.query(
    `INSERT INTO daqqi_rounds (id, tenant_id, code, course_id, instructor_name, reception_name, day_of_week, start_date, time_slot, status, branch)
     VALUES ('rd-rs-1', ?, '9101', 'co-rs-1', '', '', 'السبت', '2099-10-10', 'EVENING', 'ACTIVE', 'DAQQI')`, [TENANT]);
});
after(async () => { if (!ENABLED) return; await clean(); await pool.end(); });

const round = extra => ({ id: 'rd-rs-1', branch: 'DAQQI', courseId: 'co-rs-1', startDate: '2099-10-10', dayOfWeek: 'السبت', timeSlot: 'مساءً', ...extra });

test('the reception desk cannot finish a round', { skip }, async () => {
  const res = await save(round({ status: 'finished' }), RECEPTION);
  assert.equal(res.statusCode, 403, JSON.stringify(res.body));
  const [[row]] = await pool.query("SELECT status FROM daqqi_rounds WHERE id='rd-rs-1'");
  assert.equal(row.status, 'ACTIVE');
});

test('the reception desk can still edit the round with its status as it is', { skip }, async () => {
  const res = await save(round({ status: 'active', room: 'قاعة 7' }), RECEPTION);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const [[row]] = await pool.query("SELECT room FROM daqqi_rounds WHERE id='rd-rs-1'");
  assert.equal(row.room, 'قاعة 7');
});

test('the manager still finishes a round', { skip }, async () => {
  const res = await save(round({ status: 'finished' }), MANAGER);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const [[row]] = await pool.query("SELECT status FROM daqqi_rounds WHERE id='rd-rs-1'");
  assert.equal(row.status, 'FINISHED');
});
