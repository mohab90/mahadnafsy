'use strict';
/**
 * 1 Dec 2026, the owner: «course money» in every report is courses and tracks (and old untyped rows) only. A consultation, a carnet and a book are a figure of their own, a
 * certificate's is its own, and no total loses a pound of any of them. Real MariaDB. Runs only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');
const T = 'tenant-course-money-it';
let pool; let app; let admin; let today;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  today = require('../../lib/dates').cairoToday();
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-cm', role: 'ADMIN' });
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id, is_active, created_at) VALUES ('sub-cm', ?, 'عميل', '01066650001', 'DAQQI', 'branch-daqqi', 1, NOW())", [T]);
  let no = 898000;
  for (const [type, amount] of [['COURSE', 1000], ['BUNDLE', 2000], ['OTHER', 40], ['CERTIFICATE', 500], ['CONSULTATION', 300], ['CARNEH', 70], ['BOOK', 30]]) {
    await pool.query(
      `INSERT INTO payments (id, tenant_id, subscriber_id, date, payment_no, amount, currency, amount_egp, payment_type, payment_method, status, staff_id, is_installment, branch, branch_id)
       VALUES (?, ?, 'sub-cm', ?, ?, ?, 'EGP', ?, ?, 'خزنة الدقي', 'paid', 'st-cm', 0, 'DAQQI', 'branch-daqqi')`, [`p-cm-${type}`, T, `${today} 09:00:00`, no++, amount, amount, type]);
  }
});
after(async () => { if (!ENABLED) return; if (app) await app.close(); await pool.end().catch(() => {}); });

test('the overview board', { skip }, async () => {
  const { buildOverviewBoard } = require('../../lib/overviewBoard');
  const board = await buildOverviewBoard(T, { today, canSeeMonitor: false, canSeePresence: false });
  const now = board.periods.today;
  assert.deepEqual([now.courseMoney, now.certificateMoney, now.otherMoney, now.net, now.bookings], [3040, 500, 400, 3940, 3], 'the net keeps the certificates (L7)');
  assert.equal(board.alerts.collection.collected, 3940, 'what the target is measured on keeps every pound');
});

test('the branch books', { skip }, async () => {
  const month = await require('../../lib/branchBooks').branchMonthSummary(T, 'DAQQI');
  assert.deepEqual([month.received.total, month.certificates.total, month.other.total, month.bookings.count], [3040, 500, 400, 3]);
});

test('the KPI board: revenue is course money; the total, the target and the trend keep the rest', { skip }, async () => {
  const board = await require('../../lib/performanceBoard').buildPerformance(T, { from: today, to: today, today });
  const me = board.employees.find(row => row.id === 'st-cm');
  assert.deepEqual([me.money.revenue, me.money.certificates, me.money.other, me.money.total, me.trend.monthToDate], [3040, 500, 400, 3440, 3440]);
  const dokki = board.branches.find(row => row.branch === 'DAQQI');
  assert.deepEqual([dokki.revenue, dokki.other, dokki.total], [3040, 400, 3440]);
});

test('the management page, the KPI summary and the payments summary', { skip }, async () => {
  const hub = await app.call('GET', `/api/admin/kpi/summary`, { session: admin });
  assert.deepEqual([hub.body.money.month, hub.body.money.certificates, hub.body.money.other, hub.body.money.net], [3040, 500, 400, 3940], hub.text.slice(0, 300));
  const list = await app.call('GET', '/api/admin/payments/summary', { session: admin });
  const paid = list.body.groups.paid;
  assert.deepEqual([paid.totalEgp, paid.courseEgp, paid.certificateEgp, paid.otherEgp], [3940, 3040, 500, 400]);
  const week = await require('../../lib/weeklySummary').weeklyMoney(pool, { tenantId: T, today: require('../../lib/dates').addDaysToDateOnly(today, 1) });
  assert.deepEqual([week.totalEgp, week.courseEgp, week.certificateEgp, week.otherEgp], [3940, 3040, 500, 400]);
});

test('no report names its own course money again', () => {
  const root = path.join(__dirname, '..', '..');
  const own = [];
  for (const dir of ['lib', 'routes']) {
    for (const file of fs.readdirSync(path.join(root, dir), { recursive: true }).map(String).filter(name => name.endsWith('.js'))) {
      if (/<>\s*'CERTIFICATE'/.test(fs.readFileSync(path.join(root, dir, file), 'utf8'))) own.push(`${dir}/${file}`);
    }
  }
  assert.deepEqual(own, []);
});
