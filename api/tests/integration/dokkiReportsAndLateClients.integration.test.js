'use strict';
// Seed rows stand for data already in the database: they go in as they are, with the table links unchecked (migration 492 keys new writes only).
/**
 * «تقارير الدقي» (15 Nov 2026, the owner), on a real MariaDB: a client who owes money and has attended three lectures without paying an instalment is «متأخر» — counted from the last
 * payment (or the booking), leaving the list when they pay or finish paying; the report gives expected, actual and late collection, the rotation rate and the certificates (their own money,
 * never in the collection); the bell is written once a day; the routes answer a Dokki account and refuse one without the permission.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-dokkirep-it';
let pool; let router; let dates;

const DOKKI = { isSuperAdmin: false, staffRecord: { id: 'dr-st', name: 'مدير الدقي', role: 'daqqi_manager', permissions_json: JSON.stringify(['manage_daqqi']) } };

async function call(path, { query = {}, who = DOKKI } = {}) {
  const layer = router.stack.find(item => item.route?.path === path && item.route.methods.get);
  assert.ok(layer, path);
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; } };
  const req = { params: {}, body: {}, query, headers: {}, tenantId: T, user: { uid: 'u', email: 'dokki-it@example.test' }, ip: '127.0.0.1', get: () => undefined, ...who };
  for (const handle of layer.route.stack.map(entry => entry.handle).filter(fn => !['requireAuth', 'requireAdminOrStaff'].includes(fn.name))) {
    let advanced = false;
    await handle(req, res, () => { advanced = true; });
    if (!advanced) break;
  }
  return res;
}

const ago = days => dates.addDaysToDateOnly(dates.cairoToday(), -days);
let seq = 0;
const pay = (subscriber, amount, day, { course = 'dr-c1', type = 'COURSE' } = {}) => pool.query(
  `INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, amount_egp, currency, payment_type, payment_method, status, date, branch, branch_id)
   VALUES (?, ?, ?, ?, ?, ?, 'EGP', ?, 'كاش', 'paid', ?, 'DAQQI', 'branch-daqqi')`, [`dr-pay-${seq += 1}`, T, subscriber, type === 'CERTIFICATE' ? null : course, amount, amount, type, day]);
const came = (subscriber, day) => pool.query(
  "INSERT INTO daqqi_attendance_events (id, tenant_id, round_id, subscriber_id, session_number, status, marked_at) VALUES (UUID(), ?, 'dr-r1', ?, ?, 'PRESENT', ?)",
  [T, subscriber, (seq += 1), `${day} 11:00:00`]);

async function clean() {
  for (const table of ['notifications', 'installment_entries', 'daqqi_attendance_events', 'daqqi_attendees', 'daqqi_rounds', 'payments', 'subscribers', 'courses', 'staff']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  }
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  dates = require('../../lib/dates');
  router = require('../../routes/dokkiReports');
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query("INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at) VALUES ('dr-st', ?, 'مدير الدقي', 'dm-dr@example.test', '1019500001', 'DAQQI_MANAGER', 1, '2024-01-01')", [T]);
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES
       ('dr-c1', ?, 'كورس أول', '', '', '', '', 'GENERAL', 'RECORDED', 3000), ('dr-c2', ?, 'كورس تاني', '', '', '', '', 'GENERAL', 'RECORDED', 2000)`, [T, T]);
  await pool.query(
    `INSERT INTO daqqi_rounds (id, tenant_id, code, course_id, instructor_name, reception_name, day_of_week, start_date, time_slot, status, branch)
     VALUES ('dr-r1', ?, 'DR-1', 'dr-c1', 'محاضر', 'استقبال', 'SATURDAY', ?, 'EVENING', 'ACTIVE', 'DAQQI')`, [T, `${ago(40)} 10:00:00`]);
  const clients = [['dr-a', 'أحمد المتأخر'], ['dr-b', 'بسمة حضرت مرتين'], ['dr-c', 'جميلة دفعت بعد الحضور'], ['dr-d', 'داليا خالصة'], ['dr-e', 'إيمان ما دفعتش'], ['dr-g', 'جيهان بتدور']];
  for (const [index, [id, name]] of clients.entries()) {
    await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id) VALUES (?, ?, ?, ?, 'DAQQI', 'branch-daqqi')", [id, T, name, `101950010${index}`]);
    await pool.query("INSERT INTO daqqi_attendees (round_id, subscriber_id, tenant_id, name, phone, booked_at, amount_paid) VALUES ('dr-r1', ?, ?, ?, ?, ?, 0)", [id, T, name, `101950010${index}`, `${ago(35)} 10:00:00`]);
  }
  // A: paid 1000 at booking, then came 3 times → owes 2000, late.
  await pay('dr-a', 1000, ago(34)); for (const days of [28, 21, 14]) await came('dr-a', ago(days));
  // B: paid 1000, came twice → not yet.
  await pay('dr-b', 1000, ago(34)); for (const days of [28, 21]) await came('dr-b', ago(days));
  // C: paid 1000, came three times, then paid an instalment of 500 ten days ago → the count starts again.
  await pay('dr-c', 1000, ago(34)); for (const days of [28, 21, 14]) await came('dr-c', ago(days)); await pay('dr-c', 500, ago(10));
  // D: paid it all, came four times → owes nothing.
  await pay('dr-d', 3000, ago(34)); for (const days of [28, 21, 14, 7]) await came('dr-d', ago(days));
  // E: never paid through the system, came three times since booking → owes everything, late.
  for (const days of [28, 21, 14]) await came('dr-e', ago(days));
  // Today's money: B pays 500 for the first course (two lectures, so not late), a 2,000 booking of another course by a client who studied the first one before, and a certificate.
  await pay('dr-b', 500, ago(0));
  await pay('dr-g', 1500, ago(60), { course: 'dr-c1' }); await pay('dr-g', 2000, ago(0), { course: 'dr-c2' });
  await pay('dr-d', 300, ago(0), { type: 'CERTIFICATE' });
  await pool.query(
    `SET STATEMENT foreign_key_checks=0 FOR INSERT INTO installment_entries (id, plan_id, tenant_id, seq, due_date, amount, paid, subscriber_id) VALUES
       ('dr-en-1', 'dr-plan', ?, 1, ?, 700, 0, 'dr-a'), ('dr-en-2', 'dr-plan', ?, 2, ?, 400, 1, 'dr-b'), ('dr-en-3', 'dr-plan', ?, 3, ?, 900, 0, 'dr-e')`,
    [T, ago(0), T, ago(0), T, ago(3)]);
});
after(async () => {
  if (!ENABLED) return;
  await clean();
  await pool.end();
});

test('a client who owes and attended three lectures after their last payment is late; paying again or paying it all clears them', { skip }, async () => {
  const res = await call('/api/admin/dokki/late-collection');
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const byName = Object.fromEntries(res.body.clients.map(row => [row.name, row]));
  assert.deepEqual(Object.keys(byName).sort(), ['أحمد المتأخر', 'إيمان ما دفعتش'].sort(), 'B (two lectures), C (paid again), D (owes nothing), G (no lectures) are not late');
  const a = byName['أحمد المتأخر'];
  assert.equal(a.lecturesSinceLastPayment, 3);
  assert.equal(a.amountDue, 2000, '3,000 − 1,000');
  assert.deepEqual([a.courseId, a.course, a.roundCode, a.subscriberId], ['dr-c1', 'كورس أول', 'DR-1', 'dr-a']);
  assert.equal(byName['إيمان ما دفعتش'].amountDue, 3000);
  assert.equal(byName['إيمان ما دفعتش'].lastPaymentDate, null, 'counted from her booking');
  assert.equal(res.body.count, 2);
  assert.equal(res.body.amountDue, 5000);
});

test('the report for today: expected, actual and late collection, the rotation rate and the certificates apart', { skip }, async () => {
  const res = await call('/api/admin/dokki/reports', { query: { period: 'today' } });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.expectedCollection, { amount: 1100, instalments: 2 }, 'the two instalments due today');
  assert.deepEqual(res.body.actualCollection, { amount: 2500, payments: 2 }, 'course money only: 500 + 2,000, not the 300 certificate');
  assert.deepEqual(res.body.certificates, { count: 1, amount: 300 });
  assert.equal(res.body.lateCollection.clients, 2, 'people, not lines');
  assert.equal(res.body.lateCollection.lines, 2);
  assert.equal(res.body.lateCollection.amountDue, 5000);
  assert.deepEqual([res.body.rotation.clients, res.body.rotation.rotated, res.body.rotation.ratePercent], [2, 1, 50], 'B paid today (first course), G paid today for a second course');
  const week = await call('/api/admin/dokki/reports');
  assert.equal(week.body.period, 'week', 'the week is the default');
  const wide = await call('/api/admin/dokki/reports', { query: { period: 'custom', from: ago(5), to: ago(0) } });
  assert.equal(wide.body.expectedCollection.amount, 2000, 'a custom span: 700 + 400 today and 900 three days ago');
  assert.equal(wide.body.lateCollection.overdueInstalments, 1, 'the 900 due three days ago is unpaid');
  assert.equal(wide.body.lateCollection.overdueInstalmentsAmount, 900);
  assert.equal((await call('/api/admin/dokki/reports', { query: { period: 'custom', from: ago(0), to: ago(5) } })).statusCode, 400);
});

test('the bell is written once a day, refreshed rather than repeated, and the badge reads the same count', { skip }, async () => {
  const { alertDokkiLate, lateCount, forgetLateCount } = require('../../lib/dokkiLateAlert');
  assert.equal(await alertDokkiLate(pool, { tenantId: T }), 2);
  assert.equal(await alertDokkiLate(pool, { tenantId: T }), 2);
  const [rows] = await pool.query("SELECT type, title, message, data_json FROM notifications WHERE tenant_id=? AND type='dokki_late'", [T]);
  assert.equal(rows.length, 1);
  assert.match(rows[0].message, /^2 عميل/);
  assert.equal(JSON.parse(rows[0].data_json).tab, 'daqqi_reports');
  forgetLateCount();
  assert.equal(await lateCount(pool, { tenantId: T }), 2);
  assert.equal((await call('/api/admin/dokki/late-count')).body.count, 2);
  // Paying brings them down: A pays the rest.
  await pay('dr-a', 2000, ago(0));
  await came('dr-d', ago(1));
  forgetLateCount();
  assert.equal(await alertDokkiLate(pool, { tenantId: T }), 1);
  const [after] = await pool.query("SELECT message FROM notifications WHERE tenant_id=? AND type='dokki_late'", [T]);
  assert.equal(after.length, 1);
  assert.match(after[0].message, /^1 عميل/);
});

test('an account without the Dokki permission is refused', { skip }, async () => {
  const reception = { isSuperAdmin: false, staffRecord: { id: 'x', name: 'x', role: 'sales', permissions_json: JSON.stringify(['view_leads']) } };
  assert.equal((await call('/api/admin/dokki/reports', { who: reception })).statusCode, 403);
  assert.equal((await call('/api/admin/dokki/late-collection', { who: reception })).statusCode, 403);
});
