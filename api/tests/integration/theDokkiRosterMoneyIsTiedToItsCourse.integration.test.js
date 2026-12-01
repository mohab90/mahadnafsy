'use strict';
/**
 * 1 Dec 2026, the owner: «لازم الدفعات تتحسب بالروندات والكورسات». tie-dokki-roster-money.cjs: course money naming no course goes to the client's only course, a seat's figure becomes
 * «مدفوع قبل السيستم» only when a person names it, and everything unclear is left. And an account's first payment names its course. Real MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff } = require('./support/http');
const T = 'tenant-roster-money-it';
let pool; let cwd; let app;
const run = (...args) => execFileSync(process.execPath, [path.join(__dirname, '../../tools/tie-dokki-roster-money.cjs'), T, ...args], { cwd, encoding: 'utf8', env: process.env });
const payment = (id, sub, amount, course = null, type = 'COURSE') => pool.query(
  `INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, amount_egp, currency, payment_type, payment_method, status, date)
   VALUES (?, ?, ?, ?, ?, ?, 'EGP', ?, 'كاش', 'paid', NOW())`, [id, T, sub, course, amount, amount, type]);
const seat = (round, sub, figure) => pool.query(
  "INSERT INTO daqqi_attendees (round_id, subscriber_id, tenant_id, name, phone, booked_at, amount_paid, attended_lectures) VALUES (?, ?, ?, 'عميل', '', NOW(), ?, 0)", [round, sub, T, figure]);
const courseOf = async id => (await pool.query('SELECT course_id FROM payments WHERE id=?', [id]))[0][0].course_id;
const prior = async sub => Number((await pool.query('SELECT prior_paid FROM client_item_money WHERE tenant_id=? AND subscriber_id=?', [T, sub]))[0][0]?.prior_paid || 0);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'roster-money-'));
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  for (const id of ['co-rm-1', 'co-rm-2']) await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES (?, ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 1000)", [id, T]);
  for (const [id, course] of [['rd-rm-1', 'co-rm-1'], ['rd-rm-2', 'co-rm-2']]) {
    await pool.query("INSERT INTO daqqi_rounds (id, tenant_id, code, course_id, instructor_name, reception_name, day_of_week, start_date, time_slot, status, branch) VALUES (?, ?, ?, ?, '', '', 'السبت', '2026-10-10', 'EVENING', 'ACTIVE', 'DAQQI')", [id, T, id, course]);
  }
  for (const n of [1, 2, 3, 4]) await pool.query("INSERT INTO subscribers (id, tenant_id, client_code, name, phone, branch, branch_id, is_active) VALUES (?, ?, ?, 'عميل', ?, 'DAQQI', 'branch-daqqi', 1)", [`sub-rm-${n}`, T, `RM${n}`, `0106669900${n}`]);
  // 1: one course, money with no course and a certificate. 2: two rounds. 3: a seat's figure and no payment. 4: the same, with money before the system already.
  await seat('rd-rm-1', 'sub-rm-1', 0); await payment('p-rm-1', 'sub-rm-1', 700); await payment('p-rm-1c', 'sub-rm-1', 300, null, 'CERTIFICATE');
  await seat('rd-rm-1', 'sub-rm-2', 0); await seat('rd-rm-2', 'sub-rm-2', 0); await payment('p-rm-2', 'sub-rm-2', 400);
  await seat('rd-rm-1', 'sub-rm-3', 500);
  await seat('rd-rm-1', 'sub-rm-4', 600); await pool.query("INSERT INTO client_item_money (tenant_id, subscriber_id, item_key, prior_paid) VALUES (?, 'sub-rm-4', 'co-rm-1', 600)", [T]);
  app = await startApp(pool);
});
after(async () => { if (!ENABLED) return; await app?.close(); fs.rmSync(cwd, { recursive: true, force: true }); await pool.end().catch(() => {}); });

test('dry it writes nothing; applied, only the client of one course has their money tied', { skip }, async () => {
  assert.match(run(), /2 payments with no course: 1 tied, 1 for a person\. 2 seats with a figure and no payment: 0 written, 2 for a person\.[\s\S]*Dry run/);
  assert.equal(await courseOf('p-rm-1'), null);
  run('--apply');
  assert.deepEqual([await courseOf('p-rm-1'), await courseOf('p-rm-1c'), await courseOf('p-rm-2')], ['co-rm-1', null, null]);
  assert.equal(await prior('sub-rm-3'), 0, 'a seat nobody named is not written');
  assert.equal(fs.readdirSync(cwd).filter(name => name.startsWith('dokki-roster-money-')).length, 1, 'the old values are kept');
});

test('a seat a person names becomes «مدفوع قبل السيستم», once, and never over money already there', { skip }, async () => {
  run('--apply', '--seat=rd-rm-1:sub-rm-3', '--seat=rd-rm-1:sub-rm-4');
  assert.deepEqual([await prior('sub-rm-3'), await prior('sub-rm-4')], [500, 600]);
  assert.match(run('--apply', '--seat=rd-rm-1:sub-rm-3'), /SEAT REFUSED {2}RM3/);
  assert.equal(await prior('sub-rm-3'), 500);
});

test('an account is not made with a first payment of no course', { skip }, async () => {
  const admin = await signInStaff(pool, app, { tenantId: T, id: 'st-rm-admin', role: 'ADMIN', name: 'مدير' });
  const res = await app.call('POST', '/api/admin/create-account', { session: admin, body: { email: 'rm-new@example.test', name: 'عميلة جديدة', phone: '01066699055', password: 'Abc!23456xyz', firstPayment: { amount: 300, currency: 'EGP', paymentMethod: 'كاش' } } });
  assert.equal(res.status, 400, res.text);
  assert.equal(res.body.code, 'PAYMENT_NEEDS_ITEM');
  const [[made]] = await pool.query("SELECT COUNT(*) AS n FROM subscribers WHERE tenant_id=? AND email='rm-new@example.test'", [T]);
  assert.equal(Number(made.n), 0, 'nothing of it stays');
});
