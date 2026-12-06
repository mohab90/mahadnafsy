'use strict';
/**
 * Code-quality report 17 Nov 2026 (the «first 500» pattern): the NPS screen, the courses list and the commissions tab counted the 500 newest clients the browser held. They are the
 * database's now (GET /api/admin/nps-summary, /courses/enrollment-stats, /finance/rep-commissions); here 620 clients, so a count that stopped at 500 would be wrong in each.
 * Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-figures-it';
const CLIENTS = 620;
const FINISHED = 400;       // the rest are learning
const FULL = 600;           // the rest hold the course with limited access
const REP = 'st-figures-rep';
let pool; let app; let admin;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query(`INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('co-fig-1', ?, 'كورس الأرقام', '', '', '', '', 'GENERAL', 'RECORDED', 3000)`, [T]);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-figures-admin', role: 'ADMIN', name: 'المدير' });
  await signInStaff(pool, app, { tenantId: T, id: REP, role: 'SALES', name: 'مندوب' });
  const subs = []; const enrolls = []; const pays = [];
  const month = new Date().toISOString().slice(0, 7);
  for (let i = 0; i < CLIENTS; i++) {
    subs.push([`sub-fig-${i}`, T, `عميل ${i}`, `0107${String(i).padStart(7, '0')}`, `fig${i}@example.test`, i < FINISHED ? 'finished' : 'active', REP, 1, new Date()]);
    enrolls.push([`enr-fig-${i}`, `sub-fig-${i}`, 'co-fig-1', new Date(), i < FULL ? 'full' : 'limited', 'active', T]);
    pays.push([`pay-fig-${i}`, T, `sub-fig-${i}`, 100, 'EGP', 100, `${month}-02 10:00:00`, 'paid', 'COURSE', 'cash', 'co-fig-1']);
  }
  await pool.query('INSERT INTO subscribers (id, tenant_id, name, phone, email, client_status, assigned_sales_id, is_active, created_at) VALUES ?', [subs]);
  await pool.query('INSERT INTO enrollments (id, subscriber_id, course_id, enrolled_at, access_type, status, tenant_id) VALUES ?', [enrolls]);
  await pool.query('INSERT INTO payments (id, tenant_id, subscriber_id, amount, currency, amount_egp, date, status, payment_type, payment_method, course_id) VALUES ?', [pays]);
});
after(async () => {
  if (!ENABLED) return;
  for (const table of ['payments', 'enrollments', 'courses', 'subscribers', 'staff', 'users']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('NPS counts all 620 clients: 400 promoters and 220 passives, and the same split for the course', { skip }, async () => {
  const res = await app.call('GET', '/api/admin/nps-summary?period=year', { session: admin });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.promoters, FINISHED);
  assert.equal(res.body.passives, CLIENTS - FINISHED);
  assert.equal(res.body.detractors, 0);
  const course = res.body.courses.find(row => row.courseId === 'co-fig-1');
  assert.equal(course.promoters, FINISHED);
  assert.equal(course.passives, CLIENTS - FINISHED);
  assert.equal(res.body.trend.length, 6);
  assert.equal(res.body.trend.reduce((sum, row) => sum + row.promoters + row.passives, 0), CLIENTS, 'every client joined inside the six months');
  const one = await app.call('GET', '/api/admin/nps-summary?period=year&courseId=co-fig-1', { session: admin });
  assert.equal(one.body.promoters + one.body.passives, CLIENTS);
});

test('the courses list counts the clients of each course by access, over all of them', { skip }, async () => {
  const res = await app.call('GET', '/api/admin/course-enrollment-stats', { session: admin });
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(res.body.byCourse['co-fig-1'], { full: FULL, preview: 0, limited: CLIENTS - FULL });
  assert.equal(res.body.totals.full, FULL);
});

test('a rep\'s revenue is every payment of every client the rep holds, month by month', { skip }, async () => {
  const month = new Date().toISOString().slice(0, 7);
  const res = await app.call('GET', `/api/admin/finance/rep-commissions?from=${month}&to=${month}`, { session: admin });
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(res.body.rows, [{ staffId: REP, month, revenue: CLIENTS * 100 }]);
  const bad = await app.call('GET', '/api/admin/finance/rep-commissions?from=2026-13&to=2026-01', { session: admin });
  assert.equal(bad.status, 400);
});

test('«الاشتراكات» is the database\'s: every client by status, the range\'s sign-ups and revenue, the busiest courses', { skip }, async () => {
  const all = await app.call('GET', '/api/admin/subscriptions-summary?range=all&status=all', { session: admin });
  assert.equal(all.status, 200, all.text);
  assert.equal(all.body.total, CLIENTS);
  assert.equal(all.body.byStatus.finished, FINISHED);
  assert.equal(all.body.byStatus.active, CLIENTS - FINISHED);
  assert.deepEqual(all.body.filtered, { count: CLIENTS, active: CLIENTS - FINISHED, revenue: CLIENTS * 100 });
  const month = new Date().toISOString().slice(0, 7);
  assert.deepEqual(all.body.months.at(-1), { month, subscriptions: CLIENTS, revenue: CLIENTS * 100 });
  assert.deepEqual(all.body.courses, [{ courseId: 'co-fig-1', count: CLIENTS, revenue: CLIENTS * 100 * 1 }], 'the money paid on the course');
  assert.equal(all.body.enrolments, CLIENTS, 'the shares are of every course joined in the range');
  const finished = await app.call('GET', '/api/admin/subscriptions-summary?range=month&status=finished', { session: admin });
  assert.equal(finished.body.filtered.count, FINISHED);
  assert.equal(finished.body.filtered.revenue, FINISHED * 100);
});

// 6 Dec 2026 (L5): a client holding two courses had their whole payments counted under each, so the table summed past the total above it and its shares past 100%.
test('each course in «الاشتراكات» carries the money paid on it, once, and the shares are of the courses joined', { skip }, async () => {
  const T2 = 'tenant-subs-two-courses-it';
  await ensureTenant(pool, T2);
  try {
    await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type) VALUES ('tc-x', ?, 'أ', '', '', '', '', 'GENERAL', 'RECORDED'), ('tc-y', ?, 'ب', '', '', '', '', 'GENERAL', 'RECORDED')", [T2, T2]);
    await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, is_active, created_at) VALUES ('tc-s', ?, 'عميلة', '01077770001', 1, NOW())", [T2]);
    await pool.query("INSERT INTO enrollments (id, subscriber_id, course_id, enrolled_at, access_type, status, tenant_id) VALUES ('tc-e1', 'tc-s', 'tc-x', NOW(), 'full', 'active', ?), ('tc-e2', 'tc-s', 'tc-y', NOW(), 'full', 'active', ?)", [T2, T2]);
    await pool.query(`INSERT INTO payments (id, tenant_id, subscriber_id, amount, currency, amount_egp, date, status, payment_type, payment_method, course_id) VALUES
      ('tc-p1', ?, 'tc-s', 1000, 'EGP', 1000, NOW(), 'paid', 'COURSE', 'cash', 'tc-x'), ('tc-p2', ?, 'tc-s', 500, 'EGP', 500, NOW(), 'paid', 'COURSE', 'cash', 'tc-y'),
      ('tc-p3', ?, 'tc-s', 200, 'EGP', 200, NOW(), 'paid', 'CERTIFICATE', 'cash', NULL)`, [T2, T2, T2]);
    const { subscriptionsSummary } = require('../../lib/clientFigures');
    const today = new Date(Date.now() + 2 * 3600000).toISOString().slice(0, 10);
    const summary = await subscriptionsSummary(pool, T2, { where: 's.deleted_at IS NULL', params: [] }, { range: 'all', status: 'all', today });
    assert.deepEqual(summary.courses.map(row => [row.courseId, row.revenue]).sort(), [['tc-x', 1000], ['tc-y', 500]]);
    assert.equal(summary.enrolments, 2);
    assert.equal(summary.filtered.revenue, 1700, 'what the client paid, the certificate too, once');
  } finally {
    for (const table of ['payments', 'enrollments', 'courses', 'subscribers']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T2]).catch(() => {});
  }
});
