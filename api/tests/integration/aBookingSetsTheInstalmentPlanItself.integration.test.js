'use strict';
/**
 * 9 Dec 2026, the owner: the system sets the instalment plan itself the moment a client is booked with money left — 1,000 a month, 1,300 for a course above 8,000 — and collection
 * edits it. Real MariaDB, over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-autoplan-it';
let pool; let app; let admin; let seq = 0;
const today = () => require('../../lib/dates').cairoToday();
const book = (sub, payment) => app.call('POST', '/api/admin/subscriber-payments', {
  session: admin, body: { subscriber_id: sub, payment: { currency: 'EGP', paymentMethod: 'كاش', status: 'paid', date: today(), transactionId: `AP${++seq}`, paymentType: 'course', bookingType: 'new_booking', ...payment } } });
const plansOf = async (sub, course) => (await pool.query(
  "SELECT * FROM installment_plans WHERE tenant_id=? AND subscriber_id=? AND course_id=? ORDER BY created_at", [T, sub, course]))[0];
const list = value => (Array.isArray(value) ? value : JSON.parse(value));

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-ap-admin', role: 'ADMIN', name: 'المدير' });
  for (const [id, price] of [['co-ap-6k', 6000], ['co-ap-12k', 12000], ['co-ap-2k', 2000]]) {
    await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES (?, ?, ?, '', '', '', '', 'GENERAL', 'RECORDED', ?)", [id, T, id, price]);
  }
  for (const n of [1, 2, 3, 4]) {
    await pool.query(`INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at) VALUES (?, ?, ?, ?, ?, 'ONLINE_EGYPT', 'branch-online-egypt', 1, UTC_TIMESTAMP())`,
      [`sub-ap-${n}`, T, `عميل ${n}`, `0105551${String(n).padStart(4, "0")}`, `ap${n}@example.test`]);
  }
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('a 6,000 course booked with 1,500: the 4,500 left is set as 1,000 a month, the last month the rest', { skip }, async () => {
  const done = await book('sub-ap-1', { courseId: 'co-ap-6k', amount: 1500, courseExpected: 6000 });
  assert.equal(done.status, 200, done.text);
  const plans = await plansOf('sub-ap-1', 'co-ap-6k');
  assert.equal(plans.length, 1, 'one plan, made by the system');
  assert.equal(Number(plans[0].total_amount), 4500);
  assert.deepEqual(list(plans[0].installment_amounts).map(Number), [1000, 1000, 1000, 1000, 500]);
  const dues = list(plans[0].due_dates);
  assert.equal(dues.length, 5);
  assert.ok(dues[0] > today(), 'the first is a month after the booking');
  assert.match(plans[0].notes, /تلقائية/);
  const [entries] = await pool.query('SELECT COUNT(*) AS n FROM installment_entries WHERE tenant_id=? AND plan_id=?', [T, plans[0].id]);
  assert.equal(entries[0].n, 5, 'the overdue list reads the plan like any other');
});

test('a course above 8,000 is 1,300 a month', { skip }, async () => {
  const done = await book('sub-ap-2', { courseId: 'co-ap-12k', amount: 3000, courseExpected: 12000 });
  assert.equal(done.status, 200, done.text);
  const [plan] = await plansOf('sub-ap-2', 'co-ap-12k');
  assert.equal(Number(plan.total_amount), 9000);
  assert.deepEqual(list(plan.installment_amounts).map(Number), [1300, 1300, 1300, 1300, 1300, 1300, 1200]);
});

test('paying the full price leaves no plan; a later payment on a booked item does not make one', { skip }, async () => {
  assert.equal((await book('sub-ap-3', { courseId: 'co-ap-2k', amount: 2000, courseExpected: 2000 })).status, 200);
  assert.equal((await plansOf('sub-ap-3', 'co-ap-2k')).length, 0);
  assert.equal((await book('sub-ap-4', { courseId: 'co-ap-2k', amount: 500, courseExpected: 2000 })).status, 200);
  const [first] = await plansOf('sub-ap-4', 'co-ap-2k');
  assert.deepEqual(list(first.installment_amounts).map(Number), [1000, 500]);
  await pool.query('DELETE FROM installment_entries WHERE tenant_id=? AND plan_id=?', [T, first.id]);
  await pool.query('DELETE FROM installment_plans WHERE id=?', [first.id]);
  assert.equal((await book('sub-ap-4', { courseId: 'co-ap-2k', amount: 200, bookingType: 'installment' })).status, 200);
  assert.equal((await plansOf('sub-ap-4', 'co-ap-2k')).length, 0, 'collection removed it: the next payment does not bring it back');
});

test('the second payment pays the plan the system made, from its earliest instalment (the plan is an ordinary plan)', { skip }, async () => {
  assert.equal((await book('sub-ap-1', { courseId: 'co-ap-6k', amount: 1000, bookingType: 'installment' })).status, 200);
  const [plan] = await plansOf('sub-ap-1', 'co-ap-6k');
  assert.equal(Number(plan.paid_count), 1);
  assert.equal(list(plan.paid_dates).filter(Boolean).length, 1);
});

test('the owner can switch it off', { skip }, async () => {
  const { setTenantSetting } = require('../../lib/tenantSettings');
  await setTenantSetting('installment_auto', { enabled: false }, { tenantId: T });
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at) VALUES ('sub-ap-9', ?, 'عميل ٩', '01055510009', 'ap9@example.test', 'ONLINE_EGYPT', 'branch-online-egypt', 1, UTC_TIMESTAMP())", [T]);
  assert.equal((await book('sub-ap-9', { courseId: 'co-ap-6k', amount: 1000, courseExpected: 6000 })).status, 200);
  assert.equal((await plansOf('sub-ap-9', 'co-ap-6k')).length, 0);
});
