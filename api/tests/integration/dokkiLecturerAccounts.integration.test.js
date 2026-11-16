'use strict';
/**
 * 14 Nov 2026, the owner: «ليه السيستم مش بيحسب فلوس المحاضرين من خلال محاضراتهم؟» — «حسابات المحاضرين» in محاسبة الدقي. A Dokki lecture earns a fee only when the round's instructor
 * has a staff account AND a rate that pays by the lecture or the hour (or a branch hourly price); otherwise the week marked held recorded nothing, and nothing said so. The branch screen
 * (api/lib/lecturerAccounts.js, GET /api/admin/dokki/lecturer-accounts) lists each lecturer's lectures, retention, totals and names every case that would be an empty month: no staff
 * account, no rate, a rate waiting for its second approver, revenue share, a held week with no fee. Same figures as the HR panel. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-dokki-lecturers-it';
let pool; let pay; let accounts; let hrRouter; let dokki;

async function clean() {
  for (const table of ['daqqi_attendees', 'instructor_fees', 'instructor_rate_change_requests', 'instructor_rates', 'daqqi_rounds', 'payments', 'enrollments', 'subscribers', 'courses', 'therapists', 'staff'])
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
}
const handler = (router, method, path) => router.stack.find(l => l.route?.path === path && l.route.methods[method]).route.stack.at(-1).handle;
async function call(router, path, query) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, set() { return this; } };
  await handler(router, 'get', path)({ params: {}, query, body: {}, headers: {}, tenantId: T, user: { uid: 'acc', email: 'acc@example.test' }, staffRecord: null, isSuperAdmin: true, ip: '1', get: () => undefined }, res);
  return res;
}
const lecturer = (answer, name) => answer.lecturers.find(entry => entry.name === name);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  pay = require('../../lib/instructorPay');
  ({ lecturerAccounts: accounts } = require('../../lib/lecturerAccounts'));
  hrRouter = require('../../routes/hr/compensation');
  dokki = require('../../routes/admin/dokkiclients');
  await clean();
  const staff = (id, name) => `('${id}', '${T}', '${name}', '${id}@x.t', '1017${String(Math.floor(Math.random() * 1e6)).padStart(6, '0')}', 'INSTRUCTOR', 1, '2025-01-01')`;
  await pool.query(`INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at) VALUES ${['la-a|أمل', 'la-b|باسم', 'la-c|جيهان', 'la-e|إيمان', 'la-f|فادي'].map(row => staff(...row.split('|'))).join(',')}`);
  await pool.query(
    `INSERT INTO instructor_rates (id, tenant_id, staff_id, pay_basis, lecture_rate, lecture_rate_per_hour, training_rate_per_hour, lecture_hours, revenue_share_pct, retention_bonus_type, retention_bonus_value, currency) VALUES
       (UUID(), ?, 'la-a', 'per_lecture', 500, NULL, NULL, NULL, NULL, 'percentage', 10, 'EGP'),
       (UUID(), ?, 'la-b', 'revenue_share', NULL, NULL, NULL, NULL, 30, NULL, NULL, 'EGP'),
       (UUID(), ?, 'la-f', 'revenue_share', NULL, NULL, 200, 2, 30, NULL, NULL, 'EGP')`, [T, T, T]);
  await pool.query("INSERT INTO instructor_rate_change_requests (id, tenant_id, staff_id, pay_basis, lecture_rate, status) VALUES (UUID(), ?, 'la-e', 'per_lecture', 400, 'PENDING')", [T]);
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, instructor_id, price_egp) VALUES
       ('lc-1', ?, 'دورة أمل 1', '', '', '', '', 'GENERAL', 'RECORDED', 'la-a', 2000),
       ('lc-2', ?, 'دورة أمل 2', '', '', '', '', 'GENERAL', 'RECORDED', 'la-a', 3000)`, [T, T]);
  const round = (id, code, instructor, name, weeks) => pool.query(
    `INSERT INTO daqqi_rounds (id, code, course_id, instructor_id, instructor_name, reception_name, day_of_week, start_date, time_slot, status, held_weeks_json, tenant_id, branch)
     VALUES (?, ?, 'lc-1', ?, ?, '', 'الأحد', '2026-09-01 18:00:00', 'EVENING', 'ACTIVE', ?, ?, 'DAQQI')`, [id, code, instructor, name, JSON.stringify(weeks), T]);
  await round('lr-a', '9001', 'la-a', 'أمل', ['2026-10-05', '2026-10-12']);
  await round('lr-b', '9002', 'la-b', 'باسم', ['2026-10-05']);
  await round('lr-c', '9003', 'la-c', 'جيهان', ['2026-10-05']);
  await round('lr-d', '9004', null, 'مدرب بلا حساب', ['2026-10-12']);
  await round('lr-e', '9005', 'la-e', 'إيمان', ['2026-10-05']);
  await round('lr-f', '9006', 'la-f', 'فادي', ['2026-10-05']);
  // The screen marked the weeks held: fees are recorded for the instructors whose rate pays by the lecture (what happens at the moment a week is marked).
  for (const id of ['lr-a', 'lr-b', 'lr-c', 'lr-d', 'lr-e', 'lr-f']) {
    const [[row]] = await pool.query('SELECT * FROM daqqi_rounds WHERE id=?', [id]);
    await pay.syncRoundLectures(pool, { tenantId: T, round: row, previousHeld: '[]', actor: null });
  }
  // A held week marked before Amal's rate existed has no fee: delete the second week's row to stand for it.
  await pool.query("DELETE FROM instructor_fees WHERE tenant_id=? AND source_key='daqqi:lr-a:2026-10-12'", [T]);
  // A client who studied with Amal (course 1) pays for course 2 in October: a retention proposal of 10% of 3,000.
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone) VALUES ('ls-1', ?, 'عميلة راجعة', '1017900001')", [T]);
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, amount_egp, currency, status, payment_type, payment_method, date, created_at) VALUES
       ('lp-1', ?, 'ls-1', 'lc-1', 2000, 2000, 'EGP', 'paid', 'COURSE', 'كاش', '2026-09-10 10:00:00', NOW()),
       ('lp-2', ?, 'ls-1', 'lc-2', 3000, 3000, 'EGP', 'paid', 'COURSE', 'كاش', '2026-10-15 10:00:00', NOW())`, [T, T]);
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

// «نسبة التدوير» of a lecturer (16 Nov 2026, the owner): of the clients in his rounds, the share who booked another course.
test('the rotation of a lecturer is the share of the clients of his rounds who paid for another course', { skip }, async () => {
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone) VALUES ('ls-2', ?, 'عميل واحد', '1017900002')", [T]);
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, amount_egp, currency, status, payment_type, payment_method, date, created_at) VALUES
       ('lp-3', ?, 'ls-2', 'lc-1', 2000, 2000, 'EGP', 'paid', 'COURSE', 'كاش', '2026-09-10 10:00:00', NOW())`, [T]);
  await pool.query(
    `INSERT INTO daqqi_attendees (round_id, subscriber_id, tenant_id, name, phone, booked_at, amount_paid) VALUES
       ('lr-a', 'ls-1', ?, 'عميلة راجعة', '1017900001', NOW(), 2000), ('lr-a', 'ls-2', ?, 'عميل واحد', '1017900002', NOW(), 2000)`, [T, T]);
  const answer = await accounts(pool, { tenantId: T, year: 2026, month: 10, branch: 'DAQQI' });
  assert.deepEqual(lecturer(answer, 'أمل').rotation, { clients: 2, rotated: 1, ratePercent: 50 });
  assert.deepEqual(lecturer(answer, 'باسم').rotation, { clients: 0, rotated: 0, ratePercent: 0 }, 'no clients, no rate');
});

test('what is paid by the lecture or the hour is listed per lecturer with its basis, rate, fee and status; the totals are the HR panel\'s', { skip }, async () => {
  const answer = await accounts(pool, { tenantId: T, year: 2026, month: 10, branch: 'DAQQI' });
  const amal = lecturer(answer, 'أمل');
  assert.equal(amal.lectures.length, 1, 'one week has its fee, the other was held before the rate existed');
  assert.deepEqual({ basis: amal.lectures[0].basis, rate: amal.lectures[0].rate, fee: amal.lectures[0].fee, status: amal.lectures[0].status, roundCode: amal.lectures[0].roundCode, courseTitle: amal.lectures[0].courseTitle },
    { basis: 'بالمحاضرة', rate: 500, fee: 500, status: 'pending', roundCode: '9001', courseTitle: 'دورة أمل 1' });
  const fadi = lecturer(answer, 'فادي');
  assert.deepEqual({ basis: fadi.lectures[0].basis, rate: fadi.lectures[0].rate, hours: fadi.lectures[0].hours, fee: fadi.lectures[0].fee }, { basis: 'بالساعة', rate: 200, hours: 2, fee: 400 }, 'a branch hourly price pays even on the revenue-share basis');
  const hr = await call(hrRouter, '/api/admin/hr/instructor-pay', { month: '10', year: '2026' });
  const hrTotal = staffId => hr.body.fees.filter(fee => fee.staff_id === staffId && fee.status !== 'rejected').reduce((sum, fee) => sum + Number(fee.total_amount), 0);
  for (const [name, id] of [['أمل', 'la-a'], ['فادي', 'la-f']]) assert.equal(lecturer(answer, name).totals.total, hrTotal(id), `${name}: the same figure as the HR panel`);
});

test('every case that was a silently empty month is named: no rate, a rate waiting for approval, revenue share, no staff account, a held week with no fee', { skip }, async () => {
  const answer = await accounts(pool, { tenantId: T, year: 2026, month: 10, branch: 'DAQQI' });
  const codes = name => lecturer(answer, name).warnings.map(warning => warning.code).sort();
  assert.deepEqual(codes('باسم'), ['revenue_share', 'held_without_fee'].sort());
  assert.deepEqual(codes('جيهان'), ['held_without_fee', 'no_rate']);
  assert.deepEqual(codes('إيمان'), ['held_without_fee', 'rate_pending']);
  assert.deepEqual(codes('مدرب بلا حساب'), ['no_staff']);
  assert.equal(lecturer(answer, 'مدرب بلا حساب').missing.length, 1);
  assert.deepEqual(lecturer(answer, 'أمل').missing.map(entry => entry.week), ['2026-10-12'], 'the week held with no fee is listed with its round and date');
  assert.ok(lecturer(answer, 'أمل').warnings.some(warning => warning.code === 'held_without_fee'));
  assert.deepEqual(codes('فادي'), [], 'nothing to say about a lecturer who is paid');
});

test('the retention («تدوير») of a returning client is proposed from the lecturer\'s rate while the system does not write it by itself, and totalled', { skip }, async () => {
  const answer = await accounts(pool, { tenantId: T, year: 2026, month: 10, branch: 'DAQQI' });
  const amal = lecturer(answer, 'أمل');
  assert.deepEqual(amal.retentionProposed.map(line => [line.subscriberName, line.courseTitle, line.amount]), [['عميلة راجعة', 'دورة أمل 2', 300]], '10% of 3,000');
  assert.equal(amal.totals.retentionProposed, 300);
  assert.equal(amal.retention.length, 0, 'nothing recorded');
  assert.ok(amal.warnings.some(warning => warning.code === 'retention_manual'));
  await pool.query("INSERT INTO instructor_fees (id, tenant_id, staff_id, course_id, fee_type, fixed_amount, total_amount, currency, period_month, period_year, status, subscriber_id, source_key, lecture_date) VALUES ('lf-r', ?, 'la-a', 'lc-2', 'retention', 300, 300, 'EGP', 10, 2026, 'pending', 'ls-1', 'retention:ls-1:lc-2', '2026-10-15')", [T]);
  const typed = lecturer(await accounts(pool, { tenantId: T, year: 2026, month: 10, branch: 'DAQQI' }), 'أمل');
  assert.equal(typed.retention.length, 1);
  assert.equal(typed.totals.retention, 300);
  assert.equal(typed.retentionProposed.length, 0, 'once typed it is no longer a proposal');
  assert.equal(typed.totals.total, 800, 'lectures 500 + retention 300');
});

test('the route answers a branch accountant for a month, and refuses a bad month', { skip }, async () => {
  const ok = await call(dokki, '/api/admin/dokki/lecturer-accounts', { month: '10', year: '2026' });
  assert.equal(ok.statusCode, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.branch, 'DAQQI');
  assert.ok(ok.body.lecturers.length >= 6);
  assert.equal((await call(dokki, '/api/admin/dokki/lecturer-accounts', { month: '13', year: '2026' })).statusCode, 400);
});

test('the backfill lists the held weeks that have no fee with what they would earn or why not, writes nothing until applied, and applying twice records once', { skip }, async () => {
  const { backfillHeldWeeks } = require('../../lib/instructorFeeBackfill');
  const count = async () => Number((await pool.query("SELECT COUNT(*) AS n FROM instructor_fees WHERE tenant_id=? AND fee_type='lecture'", [T]))[0][0].n);
  const before = await count();
  const dry = await backfillHeldWeeks(pool, { tenantId: T, branch: 'DAQQI' });
  assert.deepEqual(dry.candidates.map(entry => [entry.roundCode, entry.week, entry.fee]), [['9001', '2026-10-12', 500]], 'Amal\'s second week, at her current rate');
  assert.deepEqual(dry.skipped.map(entry => [entry.roundCode, entry.reason]).sort(), [['9002', 'revenue_share'], ['9003', 'no_rate'], ['9004', 'no_staff'], ['9005', 'no_rate']].sort());
  assert.equal(await count(), before, 'a dry run writes nothing');
  const applied = await backfillHeldWeeks(pool, { tenantId: T, branch: 'DAQQI', apply: true });
  assert.equal(applied.recorded, 1);
  assert.equal(await count(), before + 1);
  const again = await backfillHeldWeeks(pool, { tenantId: T, branch: 'DAQQI', apply: true });
  assert.equal(again.recorded, 0, 'the second run records nothing');
  assert.equal(await count(), before + 1);
  const [[fee]] = await pool.query("SELECT status, total_amount FROM instructor_fees WHERE tenant_id=? AND source_key='daqqi:lr-a:2026-10-12'", [T]);
  assert.deepEqual([fee.status, Number(fee.total_amount)], ['pending', 500], 'pending for approval, like any lecture');
});
