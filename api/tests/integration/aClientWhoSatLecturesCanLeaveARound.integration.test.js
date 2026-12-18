'use strict';
/**
 * 18 Dec 2026, the owner: «لما اجى امسح العميل من الرواند بيقولى ما ينفعش علشان العميل ليه حضور» (الفت ربيع), a client in the wrong round who sat one lecture could
 * not be moved (أميرة ماهر، رحاب كمال), and «العميل الاسترداد بعد ما اتعملو استرداد لسه موجود على بيانات النشطة … وموجود فى الرواند» (مريم سامي السيد).
 *  - a client who sat lectures leaves a round with a reason; the seat is kept on record and the attendance marks stay on the round;
 *  - without a reason it is refused, in Arabic, saying how many lectures they sat;
 *  - one who sat lectures moves to another round, the old round keeping their lectures;
 *  - a refund named on the course (no payment chosen) that takes all of its money back closes the course, takes the client off its open round and makes
 *    them «مسترد»; a partial one does none of that.
 * Real MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-leave-round-it';
const BOX = 'خزنة الدقي - كاش';
let pool; let app; let admin;
const settle = () => new Promise(resolve => setTimeout(resolve, 400));

async function seat(round, sub, attended) {
  await pool.query("INSERT INTO daqqi_attendees (round_id, subscriber_id, tenant_id, name, phone, booked_at, amount_paid, attended_lectures) VALUES (?, ?, ?, 'عميلة', '010', NOW(), 0, ?)", [round, sub, T, attended]);
  for (let n = 1; n <= attended; n += 1) {
    await pool.query("INSERT INTO daqqi_attendance_events (id, tenant_id, round_id, subscriber_id, session_number, status) VALUES (UUID(), ?, ?, ?, ?, 'PRESENT')", [T, round, sub, n]);
  }
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('co-lr', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 1000)", [T]);
  for (const [id, code] of [['rd-lr-1', '7201'], ['rd-lr-2', '7202']]) {
    await pool.query("INSERT INTO daqqi_rounds (id, tenant_id, code, course_id, instructor_name, reception_name, day_of_week, start_date, time_slot, status, branch, current_lecture) VALUES (?, ?, ?, 'co-lr', '', '', 'السبت', '2026-10-10', 'EVENING', 'ACTIVE', 'DAQQI', 5)", [id, T, code]);
  }
  for (const [id, phone] of [['sub-lr-1', '01066678001'], ['sub-lr-2', '01066678002'], ['sub-lr-3', '01066678003'], ['sub-lr-4', '01066678004']]) {
    await pool.query("INSERT INTO subscribers (id, tenant_id, client_code, name, phone, branch, branch_id, is_active, client_status) VALUES (?, ?, ?, 'عميلة', ?, 'DAQQI', 'branch-daqqi', 1, 'active')", [id, T, id, phone]);
    await pool.query("INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, amount_egp, currency, payment_type, payment_method, status, date, branch) VALUES (?, ?, ?, 'co-lr', 700, 700, 'EGP', 'COURSE', ?, 'paid', CURDATE(), 'DAQQI')", [`p-${id}`, T, id, BOX]);
    await pool.query("INSERT INTO enrollments (id, tenant_id, subscriber_id, course_id, enrolled_at, status, entitlement_source) VALUES (?, ?, ?, 'co-lr', UTC_TIMESTAMP(), 'active', 'manual')", [`en-${id}`, T, id]);
  }
  await seat('rd-lr-1', 'sub-lr-1', 4);
  await seat('rd-lr-1', 'sub-lr-2', 1);
  await seat('rd-lr-1', 'sub-lr-3', 2);
  await seat('rd-lr-1', 'sub-lr-4', 2);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-lr-admin', role: 'ADMIN', name: 'مديرة' });
});
after(async () => { if (!ENABLED) return; await app?.close(); await pool.end().catch(() => {}); });

test('a client who sat lectures leaves a round with a reason; the record and the attendance stay', { skip }, async () => {
  const refused = await app.call('DELETE', '/api/admin/daqqi-rounds/rd-lr-1/attendees/sub-lr-1', { session: admin });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /حضر 4 محاضرة/);
  const ok = await app.call('DELETE', `/api/admin/daqqi-rounds/rd-lr-1/attendees/sub-lr-1?reason=${encodeURIComponent('اتسكنت غلط')}`, { session: admin });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const [[seatLeft]] = await pool.query("SELECT COUNT(*) n FROM daqqi_attendees WHERE tenant_id=? AND subscriber_id='sub-lr-1'", [T]);
  assert.equal(Number(seatLeft.n), 0);
  const [[record]] = await pool.query("SELECT kind, attended_lectures, reason, left_by FROM daqqi_round_departures WHERE tenant_id=? AND subscriber_id='sub-lr-1'", [T]);
  assert.deepEqual([record.kind, record.attended_lectures, record.reason, record.left_by], ['REMOVED', 4, 'اتسكنت غلط', 'مديرة']);
  const [[marks]] = await pool.query("SELECT COUNT(*) n FROM daqqi_attendance_events WHERE tenant_id=? AND subscriber_id='sub-lr-1'", [T]);
  assert.equal(Number(marks.n), 4, 'the lectures sat are still on the round');
  await settle();
  const [[line]] = await pool.query("SELECT label FROM activity_logs WHERE tenant_id=? AND entity_id='sub-lr-1' AND action='dokki_unseated'", [T]);
  assert.equal(line.label, 'اتشال من روند 7201 بعد 4 محاضرة — حضوره فاضل متسجل في الروند — اتسكنت غلط');
});

test('a client who sat a lecture moves to another round; the old one keeps the lecture', { skip }, async () => {
  const moved = await app.call('POST', '/api/admin/daqqi-rounds/transfer-attendee', { session: admin, body: { subscriberId: 'sub-lr-2', fromRoundId: 'rd-lr-1', toRoundId: 'rd-lr-2' } });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  const [seats] = await pool.query("SELECT round_id, attended_lectures FROM daqqi_attendees WHERE tenant_id=? AND subscriber_id='sub-lr-2'", [T]);
  assert.deepEqual(seats.map(row => [row.round_id, row.attended_lectures]), [['rd-lr-2', 0]]);
  const [[record]] = await pool.query("SELECT kind, to_round_id, attended_lectures FROM daqqi_round_departures WHERE tenant_id=? AND subscriber_id='sub-lr-2'", [T]);
  assert.deepEqual([record.kind, record.to_round_id, record.attended_lectures], ['MOVED', 'rd-lr-2', 1]);
  const [[marks]] = await pool.query("SELECT round_id FROM daqqi_attendance_events WHERE tenant_id=? AND subscriber_id='sub-lr-2'", [T]);
  assert.equal(marks.round_id, 'rd-lr-1');
});

test('a refund on the course that takes all of it back closes it, takes the client off the round and makes them «مسترد»; a partial one does not', { skip }, async () => {
  const { applyUnlinkedRefund } = require('../../lib/refunds');
  const refund = (sub, amount) => pool.getConnection().then(async conn => {
    try { await conn.beginTransaction(); const out = await applyUnlinkedRefund({ subscriberId: sub, item: 'co-lr', refundAmount: amount, refundCurrency: 'EGP', method: BOX, tenantId: T, actor: 'test' }, conn); await conn.commit(); return out; }
    catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
  });
  const partial = await refund('sub-lr-4', 300);
  assert.deepEqual(partial.settlement.settled, []);
  const full = await refund('sub-lr-3', 700);
  assert.equal(full.settlement.refunded, true);
  const [[enr3]] = await pool.query("SELECT status FROM enrollments WHERE id='en-sub-lr-3'");
  const [[enr4]] = await pool.query("SELECT status FROM enrollments WHERE id='en-sub-lr-4'");
  assert.deepEqual([enr3.status, enr4.status], ['revoked', 'active']);
  const [[sub3]] = await pool.query("SELECT client_status, client_status_shown FROM subscribers WHERE id='sub-lr-3'");
  const [[sub4]] = await pool.query("SELECT client_status FROM subscribers WHERE id='sub-lr-4'");
  assert.deepEqual([sub3.client_status, sub3.client_status_shown, sub4.client_status], ['refunded', 'refunded', 'active']);
  const [seats] = await pool.query("SELECT subscriber_id FROM daqqi_attendees WHERE tenant_id=? AND round_id='rd-lr-1' AND subscriber_id IN ('sub-lr-3','sub-lr-4')", [T]);
  assert.deepEqual(seats.map(row => row.subscriber_id), ['sub-lr-4']);
  const [[record]] = await pool.query("SELECT kind, attended_lectures FROM daqqi_round_departures WHERE tenant_id=? AND subscriber_id='sub-lr-3'", [T]);
  assert.deepEqual([record.kind, record.attended_lectures], ['REFUNDED', 2]);
});
