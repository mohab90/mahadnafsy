'use strict';
/**
 * 1 Dec 2026: the nightly check counted refunds as clients who paid and open nothing, and as payments with no invoice; a save that named no courses closed them all; a
 * first payment for a course outside the list opened nothing. And the two repair tools: a report first, only the ids asked for, nothing that was decided, never twice.
 * Real app and MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');
const T = 'tenant-paid-nothing-it';
let pool; let app; let admin; let checks; let access; let invoices;
const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'paid-nothing-'));
const quiet = { backupDir, log: () => {} };

const client = async id => pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at) VALUES (?,?,?,?,?,'ONLINE_EGYPT','branch-online-egypt',1,NOW())",
  [id, T, `عميل ${id}`, `0109${String(Math.abs([...id].reduce((a, c) => a * 31 + c.charCodeAt(0) | 0, 7))).slice(0, 7).padStart(7, '1')}`, `${id}@example.test`]);
const pay = (id, sub, extra = {}) => {
  const row = { id, tenant_id: T, subscriber_id: sub, course_id: 'co-pn-1', bundle_id: null, amount: 1000, currency: 'EGP', payment_type: 'COURSE', payment_method: 'كاش', course_expected: 1000, date: '2026-11-20', status: 'paid', branch: 'ONLINE_EGYPT', branch_id: 'branch-online-egypt', ...extra };
  return pool.query('INSERT INTO payments SET ?', [row]);
};
const active = async sub => (await pool.query("SELECT course_id, access_type FROM enrollments WHERE tenant_id=? AND subscriber_id=? AND status='active' ORDER BY course_id", [T, sub]))[0];
const count = async key => Number((await pool.query(checks.find(check => check.key === key).sql))[0][0].n);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  checks = require('../../lib/reconcileChecks').CHECKS;
  access = require('../../tools/fix-paid-without-access.cjs');
  invoices = require('../../tools/fix-missing-invoices.cjs');
  await ensureTenant(pool, T);
  for (const id of ['co-pn-1', 'co-pn-2']) {
    await pool.query(`INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp, is_published)
      VALUES (?, ?, ?, '', '', '', '', 'GENERAL', 'RECORDED', 1000, 1)`, [id, T, id]);
  }
  await pool.query("INSERT INTO bundles (id, tenant_id, title, short_description, description, thumbnail, is_published) VALUES ('bn-pn', ?, 'مسار', '', '', '', 1)", [T]);
  await pool.query("INSERT INTO bundle_courses (bundle_id, course_id, tenant_id, sort_order) VALUES ('bn-pn','co-pn-1',?,0), ('bn-pn','co-pn-2',?,1)", [T, T]);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-pn-admin', role: 'ADMIN', name: 'الإدارة' });
});
after(async () => { if (!ENABLED) return; if (app) await app.close(); await pool.end().catch(() => {}); fs.rmSync(backupDir, { recursive: true, force: true }); });

test('a refund out of a box is neither a client who can open nothing nor a payment with no invoice; a payment nobody refunded is both', { skip }, async () => {
  const [noAccess, noInvoice] = [await count('paid_course_no_access_at_all'), await count('payment_without_invoice')];
  await client('sub-pn-ref');
  await pay('pay-pn-ref', 'sub-pn-ref');
  assert.equal(await count('paid_course_no_access_at_all'), noAccess + 1);
  assert.equal(await count('payment_without_invoice'), noInvoice + 1);
  await pay('pay-pn-back', 'sub-pn-ref', { amount: -1000, source: 'refund', course_expected: null });
  assert.equal(await count('paid_course_no_access_at_all'), noAccess, 'the money went back');
  assert.equal(await count('payment_without_invoice'), noInvoice + 1, 'the refund row itself has no invoice by design');
  await client('sub-pn-gone');
  await pay('pay-pn-gone', 'sub-pn-gone');
  await pool.query("UPDATE subscribers SET deleted_at=NOW() WHERE id='sub-pn-gone'");
  assert.equal(await count('paid_course_no_access_at_all'), noAccess);
});

test('the tool reports, opens only the ids asked for and nothing that was decided, and does nothing the second time', { skip }, async () => {
  for (const id of ['sub-pn-full', 'sub-pn-part', 'sub-pn-track', 'sub-pn-closed']) await client(id);
  await pay('pay-pn-full', 'sub-pn-full');
  await pay('pay-pn-part', 'sub-pn-part', { amount: 250 });
  await pay('pay-pn-track', 'sub-pn-track', { course_id: null, bundle_id: 'bn-pn', payment_type: 'BUNDLE' });
  await pay('pay-pn-closed', 'sub-pn-closed');
  await pool.query("INSERT INTO enrollments (id, tenant_id, subscriber_id, course_id, enrolled_at, access_type, status) VALUES ('en-pn-closed', ?, 'sub-pn-closed', 'co-pn-1', NOW(), 'full', 'revoked')", [T]);

  const report = new Map((await access.plan(pool, T)).map(row => [row.pay.id, row]));
  assert.equal(report.get('pay-pn-full').access, 'full');
  assert.deepEqual([report.get('pay-pn-part').access, report.get('pay-pn-part').paidRatio], ['limited', 0.25]);
  assert.equal(report.get('pay-pn-track').courses.length, 2);
  assert.match(report.get('pay-pn-closed').reason, /محتاج قرار/);
  assert.match(report.get('pay-pn-ref').reason, /اترجعت/);
  assert.match(report.get('pay-pn-gone').reason, /ممسوح/);
  assert.deepEqual(await active('sub-pn-full'), [], 'a report opens nothing');

  const ids = ['pay-pn-full', 'pay-pn-track', 'pay-pn-closed', 'pay-pn-ref'];
  assert.deepEqual((await access.apply(T, ids, quiet)).sort(), ['pay-pn-full', 'pay-pn-track']);
  assert.deepEqual(await active('sub-pn-full'), [{ course_id: 'co-pn-1', access_type: 'full' }]);
  assert.equal((await active('sub-pn-track')).length, 2);
  for (const sub of ['sub-pn-closed', 'sub-pn-ref', 'sub-pn-part']) assert.deepEqual(await active(sub), [], sub);
  assert.equal(fs.readdirSync(backupDir).length, 1, 'a backup was written first');
  assert.deepEqual(await access.apply(T, ids, quiet), []);
});

test('the invoice tool issues one numbered invoice for a finished payment, and leaves refunds and payments with no journal', { skip }, async () => {
  await client('sub-pn-inv');
  await pay('pay-pn-inv', 'sub-pn-inv');
  await pool.query("INSERT INTO journal_entries (id, tenant_id, ref_type, ref_id, entry_date, total_debit, total_credit, posted_by) VALUES ('je-pn', ?, 'payment', 'pay-pn-inv', '2026-11-20', 1000, 1000, 't')", [T]);
  const report = new Map((await invoices.plan(pool, T)).map(row => [row.pay.id, row]));
  assert.equal(report.get('pay-pn-inv').action, 'invoice');
  assert.match(report.get('pay-pn-back').reason, /استرداد/);
  assert.match(report.get('pay-pn-full').reason, /قيد/);
  const ids = ['pay-pn-inv', 'pay-pn-back', 'pay-pn-full'];
  assert.deepEqual(await invoices.apply(T, ids, quiet), ['pay-pn-inv']);
  assert.deepEqual(await invoices.apply(T, ids, quiet), []);
  const [docs] = await pool.query("SELECT amount FROM financial_documents WHERE tenant_id=? AND source_id='pay-pn-inv'", [T]);
  assert.equal(docs.length, 1);
});

test('a first payment confirmed as it is typed opens the course it is for, though the list names none', { skip }, async () => {
  const made = await app.call('POST', '/api/admin/create-account', { session: admin, body: {
    email: 'pn-new@example.test', name: 'عميل جديد', password: 'Integration-Pass-2026!', phone: '01093334445',
    firstPayment: { amount: 500, currency: 'EGP', paymentMethod: 'كاش', courseId: 'co-pn-2', courseExpected: 1000, date: '2026-11-20' },
  } });
  assert.equal(made.status, 200, made.text);
  const [[row]] = await pool.query("SELECT p.status, p.subscriber_id FROM payments p JOIN subscribers s ON s.id=p.subscriber_id WHERE s.email='pn-new@example.test'");
  assert.equal(row.status, 'paid');
  assert.deepEqual(await active(row.subscriber_id), [{ course_id: 'co-pn-2', access_type: 'limited' }]);
});

test('a save of the client that names no courses closes none; one that names them still does', { skip }, async () => {
  const save = body => app.call('POST', '/api/admin/subscribers', { session: admin, body: { id: 'sub-pn-full', name: 'عميل', email: 'sub-pn-full@example.test', phone: '01091111111', branch: 'ONLINE_EGYPT', ...body } });
  const named = await save({ notes: 'ملاحظة' });
  assert.equal(named.status, 200, named.text);
  assert.equal((await active('sub-pn-full')).length, 1, 'the course stays open');
  await save({ changedFields: ['courseAccess'], courseAccess: { 'co-pn-1': 'full' } });
  assert.equal((await active('sub-pn-full')).length, 1);
  await save({ changedFields: ['enrolledCourseIds'], enrolledCourseIds: [] });
  assert.deepEqual(await active('sub-pn-full'), []);
});

test('18 Dec 2026: a course whose year ran out, or locked while part of it is owed, is not an emergency; one taken off a client who paid it in full is', { skip }, async () => {
  const before = await count('paid_course_no_access_at_all');
  for (const id of ['sub-pn-expired', 'sub-pn-locked', 'sub-pn-lost']) await client(id);
  // Paid in full a year ago; the year it is sold for is over.
  await pay('pay-pn-expired', 'sub-pn-expired');
  await pool.query("INSERT INTO enrollments (id, tenant_id, subscriber_id, course_id, enrolled_at, expiry_date, access_type, status) VALUES ('en-pn-expired', ?, 'sub-pn-expired', 'co-pn-1', NOW() - INTERVAL 13 MONTH, NOW() - INTERVAL 1 MONTH, 'full', 'revoked')", [T]);
  // 300 of an agreed 1000, locked by the desk until the rest comes in.
  await pay('pay-pn-locked', 'sub-pn-locked', { amount: 300 });
  await pool.query("INSERT INTO enrollments (id, tenant_id, subscriber_id, course_id, enrolled_at, access_type, status, revoked_by) VALUES ('en-pn-locked', ?, 'sub-pn-locked', 'co-pn-1', NOW(), 'limited', 'revoked', 'st-pn-admin')", [T]);
  assert.equal(await count('paid_course_no_access_at_all'), before, 'neither is an emergency');
  // Paid in full, access still within its year, taken off in a bulk reset.
  await pay('pay-pn-lost', 'sub-pn-lost');
  await pool.query("INSERT INTO enrollments (id, tenant_id, subscriber_id, course_id, enrolled_at, expiry_date, access_type, status, revoked_by) VALUES ('en-pn-lost', ?, 'sub-pn-lost', 'co-pn-1', NOW(), NOW() + INTERVAL 8 MONTH, 'full', 'revoked', 'online-distribution')", [T]);
  assert.equal(await count('paid_course_no_access_at_all'), before + 1, 'paid in full and locked out is');
});

test('18 Dec 2026: an active login with a test address is reported; switched off, it is not', { skip }, async () => {
  const before = await count('test_account_active');
  await pool.query("INSERT INTO users (id, tenant_id, email, password_hash, name, role, is_active, session_version) VALUES ('u-pn-qa', ?, 'qa.student.pn@example.com', 'x', 'طالب تجريبي', 'user', 1, 1)", [T]);
  assert.equal(await count('test_account_active'), before + 1);
  await pool.query("UPDATE users SET is_active=0 WHERE id='u-pn-qa'");
  assert.equal(await count('test_account_active'), before);
});
