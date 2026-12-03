'use strict';
/**
 * 25 Nov 2026, the owner: «حساب المحاضرين مش بيتحسب، والسيستم مش بيعد المحاضرات اللي المحاضر اداها». A Dokki lecture earned its fee only when the desk pressed ✓ for the current
 * week; since 24 Nov the schedule counts every session up to today that was not postponed as held. The fee now follows that count (lib/instructorPay.js
 * syncRoundFeesFromDates): each held session earns it once at the lecturer's rate, a postponed week earns nothing, and a week postponed later takes its unapproved fee back.
 * The branch's «حسابات المحاضرين» and the lecturer's own portal read it. Real MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-held-lectures-it';
const TODAY = '2026-11-25';
let pool; let pay;

const fees = async round => (await pool.query(
  "SELECT source_key, CAST(lecture_date AS CHAR) AS day, total_amount, status FROM instructor_fees WHERE tenant_id = ? AND daqqi_round_id = ? AND fee_type = 'lecture' ORDER BY lecture_date", [T, round]))[0]
  .map(row => [row.day.slice(0, 10), Number(row.total_amount), row.status]);
const round = async (id, extra = {}) => {
  const row = { id, code: id, branch: 'DAQQI', course_id: null, instructor_id: 'st-hl-a', start_date: '2026-11-02', status: 'ACTIVE', current_lecture: 1, postponed_weeks_json: '[]', ...extra };
  await pool.query(
    `INSERT INTO daqqi_rounds (id, code, course_id, instructor_id, instructor_name, reception_name, day_of_week, start_date, time_slot, status, current_lecture, postponed_weeks_json, held_weeks_json, tenant_id, branch)
     VALUES (?, ?, 'hl-course', ?, 'أمل', '', 'الاثنين', ?, 'EVENING', ?, ?, ?, '[]', ?, 'DAQQI')`,
    [row.id, row.code, row.instructor_id, row.start_date, row.status, row.current_lecture, row.postponed_weeks_json, T]);
  return row;
};

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  pay = require('../../lib/instructorPay');
  for (const table of ['instructor_fees', 'instructor_rates', 'daqqi_rounds', 'courses', 'staff']) await pool.query(`DELETE FROM ${table} WHERE tenant_id = ?`, [T]);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('hl-course', ?, 'دورة', '', '', '', '', 'GENERAL', 'RECORDED', 1000)", [T]);
  await pool.query("INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at) VALUES ('st-hl-a', ?, 'أمل', 'hl-a@x.t', '1017333001', 'INSTRUCTOR', 1, '2025-01-01'), ('st-hl-b', ?, 'بلا سعر', 'hl-b@x.t', '1017333002', 'INSTRUCTOR', 1, '2025-01-01')", [T, T]);
  await pool.query("INSERT INTO instructor_rates (id, tenant_id, staff_id, pay_basis, lecture_rate, training_rate_per_hour, lecture_hours, currency) VALUES (UUID(), ?, 'st-hl-a', 'per_lecture', 500, NULL, NULL, 'EGP')", [T]);
});
after(async () => { if (ENABLED) await pool.end().catch(() => {}); });

test('every held session earns one fee at the rate; a postponed week earns none; running it again adds nothing', { skip }, async () => {
  // Mondays 2, 9, 16, 23 Nov; the week of 9 Nov postponed; 30 Nov is after today.
  const r = await round('hl-1', { postponed_weeks_json: JSON.stringify(['2026-11-09']) });
  const first = await pay.syncRoundFeesFromDates(pool, { tenantId: T, rounds: [r], today: TODAY });
  assert.equal(first.recorded, 3);
  assert.deepEqual(await fees('hl-1'), [['2026-11-02', 500, 'pending'], ['2026-11-16', 500, 'pending'], ['2026-11-23', 500, 'pending']]);
  const again = await pay.syncRoundFeesFromDates(pool, { tenantId: T, rounds: [r], today: TODAY });
  assert.equal(again.recorded, 0, 'once per lecture');
  assert.equal((await fees('hl-1')).length, 3);
});

test('a week postponed after its fee was written takes the fee back while nobody approved it; an approved one stays', { skip }, async () => {
  await pool.query("UPDATE instructor_fees SET status = 'approved' WHERE tenant_id = ? AND source_key = 'daqqi:hl-1:2026-11-02'", [T]);
  const r = { id: 'hl-1', branch: 'DAQQI', instructor_id: 'st-hl-a', start_date: '2026-11-02', status: 'ACTIVE', postponed_weeks_json: JSON.stringify(['2026-11-09', '2026-11-16', '2026-11-02']) };
  await pool.query('UPDATE daqqi_rounds SET postponed_weeks_json = ? WHERE id = ?', [r.postponed_weeks_json, 'hl-1']);
  const result = await pay.syncRoundFeesFromDates(pool, { tenantId: T, rounds: [r], today: TODAY });
  assert.equal(result.withdrawn, 1);
  assert.deepEqual(await fees('hl-1'), [['2026-11-02', 500, 'approved'], ['2026-11-23', 500, 'pending']]);
});

test('a finished round stops at the lectures recorded on it, a session before 1 Nov is left to the ✓ marks, and no rate means no fee (named on the accounts screen)', { skip }, async () => {
  const done = await round('hl-2', { status: 'FINISHED', current_lecture: 2, start_date: '2026-11-03' });
  const old = await round('hl-3', { start_date: '2026-10-20' });
  const unpaid = await round('hl-4', { instructor_id: 'st-hl-b' });
  const result = await pay.syncRoundFeesFromDates(pool, { tenantId: T, rounds: [done, old, unpaid], today: TODAY });
  assert.deepEqual((await fees('hl-2')).map(([day]) => day), ['2026-11-03', '2026-11-10']);
  assert.deepEqual((await fees('hl-3')).map(([day]) => day), ['2026-11-03', '2026-11-10', '2026-11-17', '2026-11-24'], 'the October sessions are not paid again');
  assert.deepEqual(await fees('hl-4'), []);
  assert.ok(result.skipped >= 4);
});

test('«حسابات المحاضرين» counts the held lectures and the fees, the postponed week does not count', { skip }, async () => {
  const { lecturerAccounts } = require('../../lib/lecturerAccounts');
  // Since 3 Dec 2026 a lecture counts once the desk marks its week «اشتغلت» (lib/daqqiLecture.js roundMarks): the desk marks the weeks that ran.
  const marks = { 'hl-1': ['2026-11-23'], 'hl-2': ['2026-11-02', '2026-11-09'], 'hl-3': ['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23'], 'hl-4': ['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23'] };
  for (const [id, weeks] of Object.entries(marks)) await pool.query('UPDATE daqqi_rounds SET held_weeks_json = ? WHERE tenant_id = ? AND id = ?', [JSON.stringify(weeks), T, id]);
  const answer = await lecturerAccounts(pool, { tenantId: T, year: 2026, month: 11, branch: 'DAQQI', today: TODAY });
  const amal = answer.lecturers.find(entry => entry.staffId === 'st-hl-a');
  assert.ok(amal, JSON.stringify(answer.lecturers.map(entry => entry.name)));
  assert.equal(amal.missing.length, 0, 'every held lecture has its fee');
  const fromRounds = amal.lectures.filter(line => line.type === 'lecture');
  assert.equal(fromRounds.length, 2 + 2 + 4, 'hl-1 (2 left after the postponements), hl-2 (2), hl-3 (4 in November)');
  assert.equal(amal.totals.lectures, 8 * 500);
  const noRate = answer.lecturers.find(entry => entry.staffId === 'st-hl-b');
  assert.ok(noRate.warnings.some(warning => warning.code === 'no_rate'));
  assert.equal(noRate.missing.length, 4, 'his held lectures are listed as unpaid, with the reason');
});

test('a week nobody marked earns no new fee; marking it held writes it (3 Dec 2026)', { skip }, async () => {
  const r = await round('hl-5', { start_date: '2026-11-02' });
  await pool.query("UPDATE daqqi_rounds SET held_weeks_json = '[\"2026-11-16\"]' WHERE tenant_id = ? AND id = 'hl-5'", [T]);
  const [[row]] = await pool.query("SELECT id, code, branch, course_id, instructor_id, start_date, status, current_lecture, postponed_weeks_json, held_weeks_json FROM daqqi_rounds WHERE tenant_id = ? AND id = 'hl-5'", [T]);
  await pay.syncRoundFeesFromDates(pool, { tenantId: T, rounds: [row], today: TODAY });
  assert.deepEqual((await fees(r.id)).map(([day]) => day), ['2026-11-16'], 'only the week marked held');
});
