'use strict';
/** Review of 15 Nov 2026, finding 7: a held Dokki week is keyed by its Monday and the fee took that Monday as the lecture's date, so a Saturday lecture of the week of 28 Sep (3 Oct) was paid in September. The fee's day is the round's weekday inside the held week. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-lecture-day-it';
let pool; let pay;
async function clean() {
  for (const table of ['instructor_fees', 'instructor_rates', 'daqqi_rounds', 'courses', 'staff']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
}
before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  pay = require('../../lib/instructorPay');
  await clean();
  await pool.query("INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at) VALUES ('ld-a', ?, 'أمل', 'ld@x.t', '1019700001', 'INSTRUCTOR', 1, '2025-01-01')", [T]);
  await pool.query("INSERT INTO instructor_rates (id, tenant_id, staff_id, pay_basis, lecture_rate, currency) VALUES (UUID(), ?, 'ld-a', 'per_lecture', 500, 'EGP')", [T]);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, instructor_id, price_egp) VALUES ('ld-c', ?, 'د', '', '', '', '', 'GENERAL', 'RECORDED', 'ld-a', 100)", [T]);
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });
test('the fee is filed on the lecture day, in that day\'s month', { skip }, async () => {
  for (const [id, day] of [['ld-sat', 'السبت'], ['ld-mon', 'الاثنين']]) {
    await pool.query(
      `INSERT INTO daqqi_rounds (id, code, course_id, instructor_id, instructor_name, reception_name, day_of_week, start_date, time_slot, status, held_weeks_json, tenant_id, branch)
       VALUES (?, ?, 'ld-c', 'ld-a', 'أمل', '', ?, '2026-09-01 18:00:00', 'EVENING', 'ACTIVE', '["2026-09-28"]', ?, 'DAQQI')`, [id, id, day, T]);
    const [[row]] = await pool.query('SELECT * FROM daqqi_rounds WHERE id=?', [id]);
    await pay.syncRoundLectures(pool, { tenantId: T, round: row, previousHeld: '[]', actor: null });
  }
  const fee = async id => (await pool.query('SELECT period_month, DATE_FORMAT(lecture_date, "%Y-%m-%d") AS day FROM instructor_fees WHERE tenant_id=? AND source_key=?', [T, `daqqi:${id}:2026-09-28`]))[0][0];
  assert.deepEqual({ ...(await fee('ld-sat')) }, { period_month: 10, day: '2026-10-03' });
  assert.deepEqual({ ...(await fee('ld-mon')) }, { period_month: 9, day: '2026-09-28' });
});
