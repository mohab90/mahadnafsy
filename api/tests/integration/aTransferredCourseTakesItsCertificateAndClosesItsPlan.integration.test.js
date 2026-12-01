'use strict';
/**
 * 1 Dec 2026, the owner: a course moved to another takes the certificates not issued yet with it (their payments stay tied), and leaves the ones issued, shipped or delivered.
 * Moving or removing a course closes its instalment plan: what was paid stays, nothing is due any more, and no plan is made for the new course. Real MariaDB. Only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-move-it';
let pool;
const one = async (sql, params = []) => (await pool.query(sql, params))[0][0];
const inTx = async work => { const conn = await pool.getConnection(); try { await conn.beginTransaction(); const out = await work(conn); await conn.commit(); return out; } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); } };
const request = (id, type, status, course = 'co-a', extra = null) => pool.query(
  "INSERT INTO certificate_requests (id, certificate_code, subscriber_id, course_id, type, status, price, paid_amount, currency, tenant_id, requested_at, issued_at) VALUES (?, ?, 'sub-mv', ?, ?, ?, 800, 800, 'EGP', ?, NOW(), ?)",
  [id, id.toUpperCase(), course, type, status, T, extra]);
const enrol = (id, course) => pool.query("INSERT INTO enrollments (id, tenant_id, subscriber_id, course_id, status, access_type, enrolled_at) VALUES (?, ?, 'sub-mv', ?, 'active', 'full', NOW())", [id, T, course]);
const courseOf = async id => (await one('SELECT course_id FROM certificate_requests WHERE id=?', [id])).course_id;
const actions = () => require('../../lib/clientCourseActions');
const subscriber = { id: 'sub-mv', branch_id: 'branch-online-egypt' };

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await require('./support/http').ensureTenant(pool, T);
  for (const id of ['co-a', 'co-b']) await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES (?, ?, ?, '', '', '', '', 'GENERAL', 'RECORDED', 1000)", [id, T, id]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id, is_active, created_at) VALUES ('sub-mv', ?, 'عميلة', '01066644001', 'ONLINE_EGYPT', 'branch-online-egypt', 1, NOW())", [T]);
  await enrol('en-a', 'co-a');
  await request('cr-new', 'AIN_SHAMS', 'PAID');
  await request('cr-authority', 'NATIONAL_COUNCIL', 'IN_PROGRESS');
  await request('cr-shipped', 'AMERICAN_BOARD', 'SHIPPED');
  await request('cr-warehouse', 'PRACTICE_EXTERNAL', 'IN_WAREHOUSE');
  await request('cr-issued', 'EXPERIENCE_EXTERNAL', 'PAID', 'co-a', '2026-11-01');
  await request('cr-nameless', 'SOCIAL_SOLIDARITY', 'PRICED', null);
  await request('cr-mine', 'INSTITUTE', 'PAID');
  await request('cr-there', 'INSTITUTE', 'PAID', 'co-b');
  let no = 895000;
  for (const [id, requestId] of [['p-mv-1', 'cr-new'], ['p-mv-2', 'cr-nameless']]) {
    await pool.query(`INSERT INTO payments (id, tenant_id, subscriber_id, course_id, date, payment_no, amount, currency, amount_egp, payment_type, payment_method, status, certificate_request_id)
      VALUES (?, ?, 'sub-mv', 'co-a', NOW(), ?, 800, 'EGP', 800, 'CERTIFICATE', 'خزنة', 'paid', ?)`, [id, T, no++, requestId]);
  }
  await pool.query("INSERT INTO client_course_dates (tenant_id, subscriber_id, item_id, start_date, end_date) VALUES (?, 'sub-mv', 'co-a', '2026-01-01', '2026-03-01')", [T]);
  const plan = (id, course, amounts, dues, paidDates, paidAmounts) => pool.query(
    `INSERT INTO installment_plans (id, tenant_id, subscriber_id, course_id, title, total_amount, currency, installments_count, installment_amounts, due_dates, paid_dates, paid_amounts, payment_ids, paid_count, status)
     VALUES (?, ?, 'sub-mv', ?, 'خطة', 1000, 'EGP', 3, ?, ?, ?, ?, '[null,null,null]', 1, 'active')`, [id, T, course, JSON.stringify(amounts), JSON.stringify(dues), JSON.stringify(paidDates), JSON.stringify(paidAmounts)]);
  await plan('plan-a', 'co-a', [400, 300, 300], ['2026-10-01', '2026-11-01', '2026-12-01'], ['2026-10-01', null, null], [400, 100, null]);
  await require('../../lib/installmentEntries').syncPlanEntries(pool, T, 'plan-a');
});
after(async () => { if (ENABLED) await pool.end().catch(() => {}); });

test('the certificates not issued yet move with the course, with their payments and their dates; the others stay', { skip }, async () => {
  const result = await inTx(conn => actions().transferClientCourse(conn, { tenantId: T, subscriber, item: 'co-a', toItem: 'co-b', reason: 'بدّل', actor: 'مدير' }));
  for (const id of ['cr-new', 'cr-authority', 'cr-nameless']) assert.equal(await courseOf(id), 'co-b', id);
  for (const id of ['cr-shipped', 'cr-warehouse', 'cr-issued', 'cr-mine']) assert.equal(await courseOf(id), 'co-a', id);
  const payment = await one("SELECT course_id, certificate_request_id FROM payments WHERE id='p-mv-1'");
  assert.deepEqual([payment.course_id, payment.certificate_request_id], ['co-b', 'cr-new']);
  const dates = await one("SELECT DATE_FORMAT(start_date,'%Y-%m-%d') AS s FROM client_course_dates WHERE tenant_id=? AND subscriber_id='sub-mv' AND item_id='co-b'", [T]);
  assert.equal(dates.s, '2026-01-01');
  assert.deepEqual([result.certificatesMoved, result.certificatesLeft], [3, 4]);
  assert.match((await one("SELECT label FROM activity_logs WHERE tenant_id=? AND action='course_transferred'", [T])).label, /شهادات اتنقلت معاه/);
});

test('the old course\'s plan is closed: what was paid on it stays, nothing is due, and the new course gets no plan', { skip }, async () => {
  const plan = await one("SELECT * FROM installment_plans WHERE id='plan-a'");
  assert.deepEqual([plan.status, [].concat(plan.installment_amounts), Number(plan.total_amount)], ['cancelled', [400, 100], 500]);
  assert.equal(Number((await one("SELECT COUNT(*) AS n FROM installment_entries WHERE plan_id='plan-a' AND paid=0")).n), 0);
  assert.equal(Number((await one("SELECT COUNT(*) AS n FROM installment_entries WHERE plan_id='plan-a' AND paid=1")).n), 2);
  assert.equal(Number((await one("SELECT COUNT(*) AS n FROM installment_plans WHERE tenant_id=? AND course_id='co-b'", [T])).n), 0);
  assert.match((await one("SELECT label FROM activity_logs WHERE tenant_id=? AND action='course_transferred'", [T])).label, /اتقفلت خطة الأقساط \(200 EGP يوم 2026-11-01، 300 EGP يوم 2026-12-01\)/);
});

test('removing a course closes its plan too', { skip }, async () => {
  await pool.query(`INSERT INTO installment_plans (id, tenant_id, subscriber_id, course_id, title, total_amount, currency, installments_count, installment_amounts, due_dates, paid_dates, paid_amounts, payment_ids, paid_count, status)
     VALUES ('plan-b', ?, 'sub-mv', 'co-b', 'خطة', 600, 'EGP', 2, '[300,300]', '["2026-10-01","2026-11-01"]', '[null,null]', '[null,null]', '[null,null]', 0, 'active')`, [T]);
  await require('../../lib/installmentEntries').syncPlanEntries(pool, T, 'plan-b');
  await inTx(conn => actions().removeClientCourse(conn, { tenantId: T, subscriber, item: 'co-b', reason: 'خطأ', actor: 'مدير' }));
  assert.equal((await one("SELECT status FROM installment_plans WHERE id='plan-b'")).status, 'cancelled');
  await require('../../lib/installmentEntries').rebuildInstallmentEntries(pool, { tenantId: T });
  assert.equal(Number((await one("SELECT COUNT(*) AS n FROM installment_entries WHERE plan_id='plan-b'")).n), 0, 'the nightly rebuild does not bring them back');
});
