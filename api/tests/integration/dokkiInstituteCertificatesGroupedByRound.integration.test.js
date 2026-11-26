'use strict';
/**
 * 25 Nov 2026, the owner: «محتاجها تظهر بنفس طريقه عرض شهادات معهد الاونلاين لكن كل مجموعه عملاء قبلهم رقم الروند بتاعتهم … زر الطباعه موجود مباشر».
 * GET /api/admin/institute-certificates?scope=dokki is the online list's rows for the Dokki clients, ordered round by round (newest round first), each row with its
 * round — the round the branch asked from, else the client's Dokki round of that course, else his latest one — paged and filtered by the server, with the rounds and
 * their counts for the headers and the round filter. The online list keeps only the online clients.
 * Real MariaDB, over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-dokki-groups-it';
let pool; let app; let desk;
const list = query => app.call('GET', `/api/admin/institute-certificates?page=1&${query}`, { session: desk });

const course = (id, title) => pool.query(
  "INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES (?, ?, ?, '', '', '', '', 'GENERAL', 'RECORDED', 1000)", [id, T, title]);
const round = (id, code, courseId, start) => pool.query(
  `INSERT INTO daqqi_rounds (id, code, course_id, instructor_name, reception_name, day_of_week, start_date, time_slot, status, tenant_id, branch)
   VALUES (?, ?, ?, 'م', '', 'الأحد', ?, 'EVENING', 'ACTIVE', ?, 'DAQQI')`, [id, code, courseId, start, T]);
let phones = 0;
const client = (id, name, branch = 'DAQQI') => pool.query(
  "INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id) VALUES (?, ?, ?, ?, ?, ?)", [id, T, name, `0101977000${++phones}`, branch, branch === 'DAQQI' ? 'branch-daqqi' : 'branch-online-egypt']);
const seat = (roundId, subscriberId) => pool.query("INSERT INTO daqqi_attendees (round_id, subscriber_id, tenant_id, name, phone, booked_at) VALUES (?, ?, ?, 'x', '0100', NOW())", [roundId, subscriberId, T]);
const certificate = (id, subscriberId, courseId) => pool.query(
  "INSERT INTO course_completions (id, tenant_id, subscriber_id, course_id, certificate_code) VALUES (?, ?, ?, ?, ?)", [id, T, subscriberId, courseId, `DG-${id}`]);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await course('co-dg-1', 'دبلومة الإرشاد'); await course('co-dg-2', 'كورس التخاطب');
  await round('dr-dg-old', '7001', 'co-dg-1', '2026-03-01 18:00:00');
  await round('dr-dg-new', '7002', 'co-dg-1', '2026-09-01 18:00:00');
  await round('dr-dg-two', '7100', 'co-dg-2', '2026-06-01 18:00:00');
  // Mona sat both rounds of the course; the branch asked for her certificate from the OLD one — the request decides.
  await client('sub-dg-mona', 'منى'); await seat('dr-dg-old', 'sub-dg-mona'); await seat('dr-dg-new', 'sub-dg-mona'); await certificate('cc-dg-mona', 'sub-dg-mona', 'co-dg-1');
  await pool.query("INSERT INTO dokki_certificate_requests (id, tenant_id, round_id, round_code, course_id) VALUES ('dq-dg-1', ?, 'dr-dg-old', '7001', 'co-dg-1')", [T]);
  await pool.query("INSERT INTO dokki_certificate_request_items (id, tenant_id, request_id, subscriber_id, course_id, paid_amount, price, completion_id) VALUES ('dqi-dg-1', ?, 'dq-dg-1', 'sub-dg-mona', 'co-dg-1', 900, 1000, 'cc-dg-mona')", [T]);
  // Ahmed and Bassem: no request — the client's Dokki round of that course.
  await client('sub-dg-ahmed', 'أحمد'); await seat('dr-dg-new', 'sub-dg-ahmed'); await seat('dr-dg-two', 'sub-dg-ahmed'); await certificate('cc-dg-ahmed', 'sub-dg-ahmed', 'co-dg-1');
  await client('sub-dg-bassem', 'باسم'); await seat('dr-dg-two', 'sub-dg-bassem'); await certificate('cc-dg-bassem', 'sub-dg-bassem', 'co-dg-2');
  // Karim holds a Dokki certificate and sits in no round; Online Omar is not on the Dokki list at all.
  await client('sub-dg-karim', 'كريم'); await certificate('cc-dg-karim', 'sub-dg-karim', 'co-dg-2');
  await client('sub-dg-omar', 'عمر أونلاين', 'ONLINE_EGYPT'); await certificate('cc-dg-omar', 'sub-dg-omar', 'co-dg-1');
  app = await startApp(pool);
  desk = await signInStaff(pool, app, { tenantId: T, id: 'st-dg-desk', role: 'ADMIN', name: 'المكتب' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('the Dokki list holds the Dokki clients only, round by round (newest first), each certificate under the round it belongs to', { skip }, async () => {
  const res = await list('scope=dokki');
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(res.body.rows.map(row => [row.subscriberName, row.round?.code ?? null]), [
    ['أحمد', '7002'], ['باسم', '7100'], ['منى', '7001'], ['كريم', null],
  ]);
  assert.equal(res.body.rows[0].round.courseTitle, 'دبلومة الإرشاد');
  assert.deepEqual(res.body.rounds.map(item => [item.code, item.count]), [['7002', 1], ['7100', 1], ['7001', 1], ['', 1]]);
  assert.equal(res.body.rounds.at(-1).id, 'none');
  assert.equal(res.body.counts.all, 4);
  // The same row as the online list: print, status, English name, what is missing.
  for (const key of ['code', 'status', 'printed', 'missing', 'phone']) assert.ok(key in res.body.rows[0], key);
});

test('the round filter and the search are the server\'s, and the headers count what the filters leave', { skip }, async () => {
  assert.deepEqual((await list('scope=dokki&round=dr-dg-old')).body.rows.map(row => row.subscriberName), ['منى']);
  assert.deepEqual((await list('scope=dokki&round=none')).body.rows.map(row => row.subscriberName), ['كريم']);
  const searched = await list(`scope=dokki&q=${encodeURIComponent('باسم')}`);
  assert.deepEqual(searched.body.rows.map(row => row.subscriberName), ['باسم']);
  assert.equal(searched.body.total, 1);
  assert.equal(searched.body.rounds.find(item => item.code === '7100').shown, 1);
  assert.equal(searched.body.rounds.find(item => item.code === '7002').shown, 0);
});

test('the online list keeps the online clients only and has no rounds', { skip }, async () => {
  const online = await list('');
  assert.deepEqual(online.body.rows.map(row => row.subscriberName), ['عمر أونلاين']);
  assert.equal(online.body.rounds, undefined);
  assert.equal(online.body.rows[0].round, null);
});
