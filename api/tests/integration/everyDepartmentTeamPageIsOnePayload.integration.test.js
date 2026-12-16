'use strict';
// Seed rows stand for data already in the database: they go in as they are, with the table links unchecked (migration 492 keys new writes only).
/**
 * 18 Nov 2026, the owner: «فريق وتقارير X» for Sales, Online, Customer service and HR — one shape, every figure added up by the database, each with its trend against the period before.
 * lib/teamHub.js on a real MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-team-hub-it';
let pool; let hub;
const RANGE = { from: '2026-11-10', to: '2026-11-12', today: '2026-11-12' };

async function clean() {
  for (const table of ['communications', 'payments', 'courses', 'leads', 'subscribers', 'attendance_logs', 'leaves', 'daqqi_attendance_events', 'daqqi_attendees', 'daqqi_rounds', 'staff', 'hr_departments']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
}
const staff = (id, name, role, dept = null) => pool.query("INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at, department_id) VALUES (?,?,?,?,?,?,1,'2025-01-01',?)", [id, T, name, `${id}@x.test`, '0100', role, dept]);
let phones = 0;
const lead = (id, rep, at) => pool.query("INSERT INTO leads (id, tenant_id, name, phone, source, status, branch, assigned_sales_id, assigned_at, hidden, created_at) VALUES (?,?,?,?, 'form', 'new', 'ONLINE_EGYPT', ?, ?, 0, ?)", [id, T, `ليد ${id}`, `0108${String(++phones).padStart(7, '0')}`, rep, at, at]);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  hub = require('../../lib/teamHub');
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query("INSERT INTO hr_departments (id, tenant_id, name, is_active) VALUES ('th-d1', ?, 'المبيعات', 1)", [T]);
  await staff('th-s1', 'سيلز أ', 'SALES', 'th-d1'); await staff('th-s2', 'سيلز ب', 'SALES', 'th-d1'); await staff('th-sup', 'دعم', 'SUPPORT');
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type) VALUES ('th-c', ?, 'كورس', 'x', 'x', 'x', 'x', 'GENERAL', 'LIVE')", [T]);
  // this period: A got 4 leads (3 reached, first contact 30 minutes after hand-over), B got 1; previous period: A got 2
  for (let i = 1; i <= 4; i += 1) await lead(`th-l${i}`, 'th-s1', `2026-11-11 0${i}:00:00`);
  await lead('th-l5', 'th-s2', '2026-11-11 09:00:00');
  for (let i = 1; i <= 2; i += 1) await lead(`th-p${i}`, 'th-s1', `2026-11-08 0${i}:00:00`);
  for (let i = 1; i <= 3; i += 1) await pool.query("INSERT INTO communications (tenant_id, type, date, notes, staff_id, lead_id) VALUES (?, 'CALL', ?, 'x', 'th-s1', ?)", [T, `2026-11-11 0${i}:30:00`, `th-l${i}`]);
  // and A talked to the two older leads this period too: «اتكلمنا مع» counts them, the contact rate does not — it is out of the leads handed out in the period (L3: 150.6%)
  for (let i = 1; i <= 2; i += 1) await pool.query("INSERT INTO communications (tenant_id, type, date, notes, staff_id, lead_id) VALUES (?, 'CALL', ?, 'x', 'th-s1', ?)", [T, `2026-11-11 1${i}:30:00`, `th-p${i}`]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, branch, branch_id, assigned_sales_id, is_active, created_at) VALUES ('th-sub', ?, 'عميل', 'ONLINE_EGYPT', 'branch-online-egypt', 'th-s1', 1, NOW())", [T]);
  const pay = (id, amount, installment) => pool.query(
    "INSERT INTO payments (id, tenant_id, subscriber_id, branch, branch_id, amount, amount_egp, currency, payment_type, course_id, is_installment, date, status) VALUES (?,?, 'th-sub', 'ONLINE_EGYPT', 'branch-online-egypt', ?, ?, 'EGP', 'COURSE', 'th-c', ?, '2026-11-11 12:00:00', 'paid')", [id, T, amount, amount, installment]);
  await pay('th-pay1', 1000, 0); await pay('th-pay2', 500, 1);
  // A refund paid out of a box on the 12th carries the booking rep (lib/refunds.js): it comes off their sales in the month it is paid out.
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, branch, branch_id, is_active, created_at) VALUES ('th-refsub', ?, 'عميل استرد', 'ONLINE_EGYPT', 'branch-online-egypt', 1, NOW())", [T]);
  await pool.query("INSERT INTO payments (id, tenant_id, subscriber_id, staff_id, branch, amount, amount_egp, currency, payment_type, is_installment, date, status, source) VALUES ('th-ref', ?, 'th-refsub', 'th-s1', 'ONLINE_EGYPT', -200, -200, 'EGP', 'COURSE', 0, '2026-11-12 10:00:00', 'paid', 'refund')", [T]);
  // Dokki: a reception member running a round that started on Saturday 31 Oct, with one client who came on the 10th.
  await staff('th-rec', 'ريسبشن', 'RECEPTION_DAQQI');
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, branch, is_active, created_at) VALUES ('th-dsub', ?, 'عميل دقي', 'DAQQI', 1, NOW())", [T]);
  await pool.query("INSERT INTO daqqi_rounds (id, tenant_id, code, course_id, instructor_name, reception_id, reception_name, day_of_week, start_date, time_slot, status, current_lecture, held_weeks_json, branch) VALUES ('th-r1', ?, 'TH1', 'th-c', 'محاضر', 'th-rec', 'ريسبشن', 'SAT', '2026-10-31', 'MORNING', 'ACTIVE', 1, '[\"2026-11-07\"]', 'DAQQI')", [T]);
  await pool.query("INSERT INTO daqqi_attendees (tenant_id, round_id, subscriber_id, name, phone, booked_at) VALUES (?, 'th-r1', 'th-dsub', 'عميل دقي', '0100', '2026-10-30 10:00:00')", [T]);
  await pool.query("SET STATEMENT foreign_key_checks=0 FOR INSERT INTO daqqi_attendance_events (id, tenant_id, round_id, subscriber_id, session_number, status, source, marked_at) VALUES ('th-ev1', ?, 'th-r1', 'th-dsub', 2, 'PRESENT', 'MANUAL', '2026-11-10 12:00:00')", [T]);
  // someone marked present who is not on the round's list: not one of the expected, so not counted as came (L4: «نسبة الحضور 800%»)
  await pool.query("SET STATEMENT foreign_key_checks=0 FOR INSERT INTO daqqi_attendance_events (id, tenant_id, round_id, subscriber_id, session_number, status, source, marked_at) VALUES ('th-ev2', ?, 'th-r1', 'th-stranger', 2, 'PRESENT', 'MANUAL', '2026-11-10 12:05:00')", [T]);
  // HR: attendance in the period
  await pool.query("INSERT INTO attendance_logs (id, tenant_id, staff_id, branch, date, status, late_minutes, deduction_days) VALUES ('th-a1', ?, 'th-s1', 'ONLINE_EGYPT', '2026-11-10', 'PRESENT', 0, 0), ('th-a2', ?, 'th-s1', 'ONLINE_EGYPT', '2026-11-11', 'LATE', 25, 0.25), ('th-a3', ?, 'th-s2', 'ONLINE_EGYPT', '2026-11-11', 'ABSENT', 0, 1)", [T, T, T]);
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('sales: leads received, contacted, contact rate, bookings, conversion, sales, collected, average deal, response time, ranking and the trend', { skip }, async () => {
  const sales = await hub.buildTeamHub('sales', { tenantId: T, ...RANGE });
  assert.equal(sales.title, 'فريق وتقارير المبيعات');
  const a = sales.rows.find(row => row.id === 'th-s1');
  assert.deepEqual([a.leadsReceived, a.contacted, a.contactRate, a.bookings, a.conversion], [4, 5, 75, 1, 25]);
  assert.deepEqual([a.salesEgp, a.collectedEgp, a.avgDeal, a.responseMinutes, a.rank], [1000, 1500, 1000, 30, 1]);
  assert.equal(a.changes.leadsReceived, 100, '4 leads against 2 the period before');
  const b = sales.rows.find(row => row.id === 'th-s2');
  assert.deepEqual([b.leadsReceived, b.contacted, b.rank], [1, 0, null]);
  const card = key => sales.kpis.find(item => item.key === key);
  assert.equal(card('leads').value, 5);
  assert.equal(card('contactRate').value, 60, '3 of the 5 leads handed out, not the 5 talked to over them');
  assert.equal(card('contacted').value, 5);
  assert.equal(card('collectedEgp').value, 1300, '1,500 in, less the 200 paid back on the 12th');
  assert.ok(sales.columns.every(column => column.label && !/^[a-zA-Z]+$/.test(column.label)), 'every column is named in Arabic');
  const drill = await hub.personDrill('sales', { tenantId: T, personId: 'th-s1', from: RANGE.from, to: RANGE.to });
  assert.equal(drill.length, 4);
});

test('hr: attendance, lateness, absence, deductions per person and per department', { skip }, async () => {
  const hr = await hub.buildTeamHub('hr', { tenantId: T, ...RANGE });
  const a = hr.rows.find(row => row.id === 'th-s1');
  assert.deepEqual([a.presentDays, a.lateDays, a.lateMinutes, a.absentDays, a.deductionDays, a.group], [2, 1, 25, 0, 0.3, 'المبيعات']);
  assert.equal(hr.rows.find(row => row.id === 'th-s2').absentDays, 1);
  assert.equal(hr.groups.find(group => group.label === 'المبيعات').totals.absentDays, 1);
  assert.equal(hr.kpis.find(item => item.key === 'absent').value, 1);
  const days = await hub.personDrill('hr', { tenantId: T, personId: 'th-s1', from: RANGE.from, to: RANGE.to });
  assert.deepEqual(days.map(day => day.day), ['2026-11-11']);
  assert.match(days[0].text, /اتأخر/);
});

test('online and support answer the same shape', { skip }, async () => {
  for (const dept of ['online', 'support']) {
    const page = await hub.buildTeamHub(dept, { tenantId: T, ...RANGE });
    assert.ok(Array.isArray(page.kpis) && page.kpis.length >= 5 && Array.isArray(page.columns) && Array.isArray(page.rows), dept);
    assert.ok(page.kpis.every(item => item.label && 'value' in item && item.format), dept);
  }
  assert.equal((await hub.buildTeamHub('support', { tenantId: T, ...RANGE })).rows[0].name, 'دعم');
  assert.equal(await hub.buildTeamHub('nope', { tenantId: T, ...RANGE }), null);
});

test('sales: the refund paid out on the booking of a rep is theirs in the period, and the page has its alerts, line and lists', { skip }, async () => {
  const sales = await hub.buildTeamHub('sales', { tenantId: T, ...RANGE });
  assert.equal(sales.rows.find(row => row.id === 'th-s1').refundsEgp, 200);
  assert.equal(sales.rows.find(row => row.id === 'th-s2').refundsEgp, 0);
  assert.equal(sales.podiumKey, 'collectedEgp');
  assert.equal(sales.series.points.length, 3, 'one point per day of the period');
  assert.deepEqual(sales.breakdowns.map(item => item.key), ['sources', 'courses', 'status']);
  assert.ok(sales.columns.some(column => column.key === 'targetPct'));
});

// A lecture counts once its week is marked held (b78f21c9), so the round marks the Saturday of the 7th.
test('Dokki: the rounds, the lectures they held in the period, the attendance and the reception member who runs them', { skip }, async () => {
  const dokki = await hub.buildTeamHub('daqqi', { tenantId: T, ...RANGE });
  const card = key => dokki.kpis.find(item => item.key === key);
  assert.equal(card('rounds').value, 1);
  assert.equal(card('held').value, 1, 'no Saturday between the 10th and the 12th, but the attendance of a lecture was taken on the 10th');
  assert.equal(card('attendance').value, 100, 'one client of the round, one lecture, one mark; the one not on the list is not counted');
  const reception = dokki.rows.find(row => row.id === 'th-rec');
  assert.deepEqual([reception.rounds, reception.lecturesHeld], [1, 1]);
  const wide = await hub.buildTeamHub('daqqi', { tenantId: T, from: '2026-11-01', to: '2026-11-12', today: '2026-11-12' });
  assert.equal(wide.kpis.find(item => item.key === 'held').value, 1, 'the Saturday of the 7th');
  assert.equal(wide.kpis.find(item => item.key === 'attendance').value, 100, 'one client, one lecture, one mark');
  assert.match(wide.breakdowns[0].rows[0].label, /^TH1 — /);
});

test('marketing: the sources ranked, and the same shape as every department', { skip }, async () => {
  const page = await hub.buildTeamHub('marketing', { tenantId: T, ...RANGE });
  assert.equal(page.rowLabel, 'المصدر');
  assert.equal(page.kpis.find(item => item.key === 'leads').value, 5);
  assert.equal(page.rows.length, 1);
  assert.equal(page.rows[0].leads, 5);
});

test('customer service carries no money of the institute', { skip }, async () => {
  const page = await hub.buildTeamHub('support', { tenantId: T, ...RANGE });
  assert.ok(page.kpis.every(item => item.format !== 'egp'), 'no money card');
  assert.ok(page.columns.every(column => column.format !== 'egp'), 'no money column');
});
