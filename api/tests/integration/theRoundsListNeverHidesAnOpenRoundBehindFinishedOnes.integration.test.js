'use strict';
/**
 * GET /api/admin/daqqi-rounds sent the newest 500 rounds, finished or not: a branch with enough old rounds would push a running one off the schedule.
 * Now every open round is sent, and the finished ones in steps (?finished=N, default 100, newest first). Against a real MariaDB.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const TENANT = 'tenant-rounds-paging-it';
let pool; let router;

async function list(query = {}) {
  const layer = router.stack.find(item => item.route?.path === '/api/admin/daqqi-rounds' && item.route.methods.get);
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; } };
  const req = { params: {}, body: {}, query, headers: {}, tenantId: TENANT, user: { uid: 'u', email: 'x@example.test' }, staffRecord: null, isSuperAdmin: true, ip: '127.0.0.1', get: () => undefined };
  const handlers = layer.route.stack.map(entry => entry.handle).filter(fn => !['requireAuth', 'requireAdminOrStaff'].includes(fn.name));
  for (const handle of handlers) {
    let advanced = false;
    await handle(req, res, () => { advanced = true; });
    if (!advanced) break;
  }
  return res;
}
const clean = async () => {
  for (const table of ['daqqi_attendees', 'daqqi_rounds', 'courses', 'staff']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [TENANT]).catch(() => {});
};
before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await clean();
  router = require('../../routes/daqqi-rounds');
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [TENANT, TENANT]).catch(() => {});
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type)
     VALUES ('co-rp-1', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED')`, [TENANT]);
  // 3 running rounds made FIRST (oldest), then 150 finished ones made after: the old query's newest-first cut would have dropped the running ones.
  for (let i = 0; i < 3; i += 1) {
    await pool.query(
      `INSERT INTO daqqi_rounds (id, tenant_id, code, course_id, instructor_name, reception_name, day_of_week, start_date, time_slot, status, branch, created_at)
       VALUES (?, ?, ?, 'co-rp-1', '', '', 'السبت', '2099-10-10', 'EVENING', 'ACTIVE', 'DAQQI', '2020-01-0${i + 1} 10:00:00')`, [`rp-open-${i}`, TENANT, `7${i}`]);
  }
  const rows = []; const marks = [];
  for (let i = 0; i < 150; i += 1) {
    marks.push("(?, ?, ?, 'co-rp-1', '', '', 'السبت', '2019-10-10', 'EVENING', 'FINISHED', 'DAQQI', ?)");
    rows.push(`rp-fin-${i}`, TENANT, `8${i}`, `2021-01-01 10:${String(i % 60).padStart(2, '0')}:${String(Math.floor(i / 60)).padStart(2, '0')}`);
  }
  await pool.query(
    `INSERT INTO daqqi_rounds (id, tenant_id, code, course_id, instructor_name, reception_name, day_of_week, start_date, time_slot, status, branch, created_at) VALUES ${marks.join(',')}`, rows);
});
after(async () => { if (!ENABLED) return; await clean(); await pool.end(); });

const count = (res, status) => res.body.filter(round => round.status === status).length;

test('every open round is sent, and the finished ones 100 at a time by default', { skip }, async () => {
  const res = await list();
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(count(res, 'active'), 3, 'the running rounds are not pushed off by newer finished ones');
  assert.equal(count(res, 'finished'), 100);
});

test('more finished rounds are asked for in steps, and none can be asked for', { skip }, async () => {
  assert.equal(count(await list({ finished: '120' }), 'finished'), 120);
  assert.equal(count(await list({ finished: '5000' }), 'finished'), 150, 'asked for more than there is');
  const none = await list({ finished: '0' });
  assert.equal(count(none, 'finished'), 0);
  assert.equal(count(none, 'active'), 3);
});

// 6 Dec 2026, R2: one account read «donia hassan», «donia» and «mai» on three rounds — each round kept the name its form had typed. The list reads the name from the
// staff list, and marks a round whose reception is no active member of staff, so it is given one.
test('a round shows its reception as the staff list names them, and says when that is nobody on the staff', { skip }, async () => {
  await pool.query(`INSERT INTO staff (id, tenant_id, name, email, phone, role, joined_at, is_active, deleted_at) VALUES
    ('rs-live', ?, 'مريم جمال', 'rs-live@example.test', '', 'RECEPTION_DAQQI', CURDATE(), 1, NULL),
    ('rs-gone', ?, 'donia hassan', 'rs-gone@example.test', '', 'RECEPTION_DAQQI', CURDATE(), 0, NOW())`, [TENANT, TENANT]);
  await pool.query("UPDATE daqqi_rounds SET reception_id='rs-live', reception_name='mai' WHERE id='rp-open-0'");
  await pool.query("UPDATE daqqi_rounds SET reception_id='rs-gone', reception_name='donia' WHERE id='rp-open-1'");
  const rows = (await list({ finished: '0' })).body;
  const of = id => rows.find(round => round.id === id);
  assert.deepEqual([of('rp-open-0').receptionName, of('rp-open-0').receptionMissing], ['مريم جمال', false], 'the name of today, not the copy');
  assert.deepEqual([of('rp-open-1').receptionName, of('rp-open-1').receptionMissing], ['donia', true], 'a reception who left is named as filed, and flagged');
  assert.equal(of('rp-open-2').receptionMissing, false, 'a round with no reception is not flagged');
});
