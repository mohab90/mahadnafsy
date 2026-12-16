'use strict';
/**
 * 14 Dec 2026, the owner: «عملاء ليها اكتر من حساب لازم يتقفل الحساب طبعا وكل كورسات ويبقي حساب واحد عليه كل حجوزاته ومدفوعاته». A course or a Dokki round
 * both files hold used to stay on the closed file (the merge moves rows with UPDATE IGNORE, and the kept file already held that course). Now it joins the
 * kept file's row: the better access, the most progress and attendance, the earliest start; nothing of it is left on the closed file; «تراجع» puts both back.
 * Real MariaDB, the real app. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-merge-same-course-it';
let pool; let app; let admin;

const enrollments = async id => (await pool.query('SELECT * FROM enrollments WHERE tenant_id=? AND subscriber_id=? ORDER BY course_id', [T, id]))[0];
const attendees = async id => (await pool.query('SELECT * FROM daqqi_attendees WHERE tenant_id=? AND subscriber_id=?', [T, id]))[0];

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-msc-admin', role: 'ADMIN', name: 'المدير' });
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('msc-c1', ?, 'دبلومة العلاج', '', '', '', '', 'GENERAL', 'RECORDED', 6000), ('msc-c2', ?, 'كورس الإرشاد', '', '', '', '', 'GENERAL', 'RECORDED', 3000)", [T, T]);
  await pool.query('INSERT INTO subscribers (id, tenant_id, client_code, name, phone, branch, is_active) VALUES ?', [[
    ['msc-a', T, 'MSC1', 'نهى سامي', '01011113333', 'DAQQI', 1],
    ['msc-b', T, 'MSC2', 'نهي سامي', '01022224444', 'DAQQI', 1],
  ]]);
  // The kept file has the diploma limited to 2 lectures and long expired; the other has it in full and open, with more progress. Only the other has the course.
  await pool.query(`INSERT INTO enrollments (id, tenant_id, subscriber_id, course_id, enrolled_at, expiry_date, status, access_type, lecture_limit, progress_percent, attended_lectures) VALUES
    ('msc-e1', ?, 'msc-a', 'msc-c1', '2026-10-01 10:00:00', '2026-10-15 10:00:00', 'active', 'limited', 2, 10, 1),
    ('msc-e2', ?, 'msc-b', 'msc-c1', '2026-09-01 10:00:00', NULL, 'active', 'full', NULL, 60, 4),
    ('msc-e3', ?, 'msc-b', 'msc-c2', '2026-11-01 10:00:00', NULL, 'active', 'full', NULL, 0, 0)`, [T, T, T]);
  await pool.query(`INSERT INTO daqqi_rounds (id, tenant_id, code, course_id, instructor_name, reception_name, day_of_week, start_date, time_slot) VALUES ('msc-r1', ?, 'R-MSC', 'msc-c1', 'د. أحمد', 'منى', 'SATURDAY', '2026-10-03 10:00:00', 'MORNING')`, [T]);
  await pool.query(`INSERT INTO daqqi_attendees (round_id, subscriber_id, tenant_id, name, phone, booked_at, amount_paid, attended_lectures) VALUES
    ('msc-r1', 'msc-a', ?, 'نهى سامي', '01011113333', '2026-10-02 10:00:00', 500, 2), ('msc-r1', 'msc-b', ?, 'نهي سامي', '01022224444', '2026-09-30 10:00:00', 1500, 5)`, [T, T]);
  await pool.query(`INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, payment_type, payment_method, status, date, course_id) VALUES
    ('msc-p1', ?, 'msc-a', 500, 500, 'EGP', 'COURSE', 'CASH', 'paid', '2026-10-02', 'msc-c1'), ('msc-p2', ?, 'msc-b', 1500, 1500, 'EGP', 'COURSE', 'CASH', 'paid', '2026-09-30', 'msc-c1')`, [T, T]);
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

let undoId;
test('a course and a round both files hold end on the kept file with the better of the two, and nothing stays on the closed one', { skip }, async () => {
  const r = await app.call('POST', '/api/admin/clients/merge', { session: admin, body: { keepId: 'msc-a', mergeId: 'msc-b' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  undoId = r.body.id;
  assert.deepEqual(await enrollments('msc-b'), [], 'no course left on the closed file');
  assert.deepEqual(await attendees('msc-b'), [], 'no Dokki booking left on the closed file');
  const [diploma, counselling] = await enrollments('msc-a');
  assert.equal(diploma.id, 'msc-e1', 'the kept file keeps its own row');
  assert.equal(diploma.access_type, 'full');
  assert.equal(diploma.lecture_limit, null);
  assert.equal(diploma.expiry_date, null);
  assert.equal(diploma.progress_percent, 60);
  assert.equal(diploma.attended_lectures, 4);
  assert.equal(new Date(diploma.enrolled_at).toISOString().slice(0, 10), '2026-09-01');
  assert.equal(counselling.id, 'msc-e3');
  const [round] = await attendees('msc-a');
  assert.equal(Number(round.amount_paid), 1500);
  assert.equal(round.attended_lectures, 5);
  const [[pay]] = await pool.query("SELECT COUNT(*) AS n, SUM(amount) AS total FROM payments WHERE tenant_id=? AND subscriber_id='msc-a'", [T]);
  assert.deepEqual([Number(pay.n), Number(pay.total)], [2, 2000]);
});

test('«تراجع» puts each file\'s course and round back as they were', { skip }, async () => {
  const r = await app.call('POST', `/api/admin/clients/merge/${undoId}/undo`, { session: admin });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const kept = await enrollments('msc-a');
  assert.deepEqual(kept.map(row => [row.id, row.access_type, row.lecture_limit, row.progress_percent]), [['msc-e1', 'limited', 2, 10]]);
  const other = await enrollments('msc-b');
  assert.deepEqual(other.map(row => [row.id, row.access_type, row.progress_percent]), [['msc-e2', 'full', 60], ['msc-e3', 'full', 0]]);
  assert.equal((await attendees('msc-a'))[0].attended_lectures, 2);
  assert.equal(Number((await attendees('msc-b'))[0].amount_paid), 1500);
});
