'use strict';
/**
 * The two tools the owner runs after 1 Dec 2026's fixes: link-certificate-payments.cjs (payments with no request) and backfill-certificate-request-courses.cjs (requests
 * with no course). Dry they write nothing; applied they tie what is certain, never lower a paid figure and leave the rest. Real MariaDB. Runs only with DB_* (or TEST_DB_*).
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
const T = 'tenant-cert-tools-it';
let pool; let cwd;
const run = (tool, ...args) => execFileSync(process.execPath, [path.join(__dirname, '../../tools', tool), T, ...args], { cwd, encoding: 'utf8', env: process.env });
const request = (id, sub, paid, status = 'PRICED') => pool.query(
  "INSERT INTO certificate_requests (id, certificate_code, subscriber_id, type, status, price, paid_amount, currency, tenant_id, requested_at) VALUES (?, ?, ?, 'AIN_SHAMS', ?, 800, ?, 'EGP', ?, NOW())",
  [id, `C-${id}`, sub, status, paid, T]);
const payment = (id, sub, amount, txn = null, course = null, req = null) => pool.query(
  `INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, amount_egp, currency, payment_type, payment_method, status, date, transaction_id, certificate_request_id)
   VALUES (?, ?, ?, ?, ?, ?, 'EGP', 'CERTIFICATE', 'كاش', 'paid', NOW(), ?, ?)`, [id, T, sub, course, amount, amount, txn, req]);
const all = async (sql) => Object.fromEntries((await pool.query(sql, [T]))[0].map(row => [row.id, Object.values(row).slice(1).map(value => (value === null || Number.isNaN(Number(value)) ? value : Number(value)))]));

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'cert-tools-'));
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('co-ct', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 1000)", [T]);
  for (const n of [1, 2, 3, 4]) await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id, is_active) VALUES (?, ?, 'عميل', ?, 'ONLINE_EGYPT', 'branch-online-egypt', 1)", [`sub-ct-${n}`, T, `0106667700${n}`]);
  // 1: confirmed on the orders screen, two requests — its order says which. 2: a receipt, already counted. 3: two requests and nothing to say which. 4: one course held.
  await request('cr-ct-1', 'sub-ct-1', 0); await request('cr-ct-1b', 'sub-ct-1', 0);
  await pool.query("INSERT INTO orders (id, tenant_id, type, item_id, item_title, amount, currency, payment_method, customer_name, status, subscriber_id, transaction_id) VALUES ('o-ct-1', ?, 'CERTIFICATE', 'cr-ct-1', 'ش', 800, 'EGP', 'كاش', 'ع', 'paid', 'sub-ct-1', 'TX-CT-1')", [T]);
  await payment('p-ct-1', 'sub-ct-1', 800, 'TX-CT-1');
  await request('cr-ct-2', 'sub-ct-2', 500); await payment('p-ct-2', 'sub-ct-2', 300);
  await request('cr-ct-3', 'sub-ct-3', 0); await request('cr-ct-3b', 'sub-ct-3', 0); await payment('p-ct-3', 'sub-ct-3', 100);
  await request('cr-ct-4', 'sub-ct-4', 800, 'DELIVERED');
  await pool.query("INSERT INTO enrollments (id, tenant_id, subscriber_id, course_id, enrolled_at, status, access_type) VALUES ('en-ct', ?, 'sub-ct-4', 'co-ct', NOW(), 'active', 'full')", [T]);
  await pool.query("INSERT INTO client_course_dates (tenant_id, subscriber_id, item_id, start_date, end_date) VALUES (?, 'sub-ct-4', 'cr-ct-4', '2026-01-01', '2026-02-01')", [T]);
});
after(async () => { if (!ENABLED) return; fs.rmSync(cwd, { recursive: true, force: true }); await pool.end().catch(() => {}); });

test('the payments: dry writes nothing; applied, the order or the only request says which, and paid is never lowered', { skip }, async () => {
  const links = () => all('SELECT id, certificate_request_id FROM payments WHERE tenant_id=? ORDER BY id');
  assert.match(run('link-certificate-payments.cjs'), /3 certificate payments carry no request: 2 tied, 1 left[\s\S]*Dry run/);
  assert.deepEqual(await links(), { 'p-ct-1': [null], 'p-ct-2': [null], 'p-ct-3': [null] });
  run('link-certificate-payments.cjs', '--apply');
  assert.deepEqual(await links(), { 'p-ct-1': ['cr-ct-1'], 'p-ct-2': ['cr-ct-2'], 'p-ct-3': [null] });
  const paid = await all('SELECT id, status, paid_amount FROM certificate_requests WHERE tenant_id=? ORDER BY id');
  assert.deepEqual([paid['cr-ct-1'], paid['cr-ct-1b'], paid['cr-ct-2']], [['PAID', 800], ['PRICED', 0], ['PRICED', 500]]);
  assert.equal(fs.readdirSync(cwd).filter(name => name.startsWith('certificate-payments-')).length, 1, 'the old values are kept');
});

test('the courses: from the payment when it names one; from the one thing the client holds only when asked, with its dates', { skip }, async () => {
  await pool.query("UPDATE payments SET course_id='co-ct' WHERE id='p-ct-2'");
  const courses = async () => { const rows = await all('SELECT id, course_id FROM certificate_requests WHERE tenant_id=? ORDER BY id'); return [rows['cr-ct-2'][0], rows['cr-ct-3'][0], rows['cr-ct-4'][0]]; };
  run('backfill-certificate-request-courses.cjs');
  assert.deepEqual(await courses(), [null, null, null]);
  run('backfill-certificate-request-courses.cjs', '--apply');
  assert.deepEqual(await courses(), ['co-ct', null, null]);
  run('backfill-certificate-request-courses.cjs', '--apply', '--with-holdings');
  assert.deepEqual(await courses(), ['co-ct', null, 'co-ct']);
  const [[dates]] = await pool.query("SELECT DATE_FORMAT(start_date, '%Y-%m-%d') AS start FROM client_course_dates WHERE tenant_id=? AND item_id='co-ct'", [T]);
  assert.equal(dates.start, '2026-01-01');
});
