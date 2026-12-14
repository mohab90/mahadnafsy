'use strict';
/**
 * «اعملي معالجه للمشاكل دا» (14 Dec 2026, the owner, on the live server's repeats). tools/repeat-records-review.cjs lists, read-only, the
 * payments that may have been typed twice (same client, amount, currency, day and item, money not voided) and the people who applied to
 * one opening more than once (the number in any spelling, or the email in any case), so he decides each one. Real MariaDB.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-repeats-review-it';
let pool;
const { sameDayTwinPayments, repeatApplications } = require('../../tools/repeat-records-review.cjs');

async function clean() {
  for (const table of ['payments', 'subscribers', 'job_applicants', 'join_us_applications', 'job_postings']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  }
}
let paymentNo = 9_870_000;
const pay = (id, subscriber, amount, date, extra = {}) => pool.query(
  `INSERT INTO payments (id, tenant_id, subscriber_id, amount, currency, date, payment_type, course_id, payment_method, status, payment_no, deleted_at)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  [id, T, subscriber, amount, extra.currency || 'EGP', date, extra.type || 'OTHER', null, extra.method || 'كاش', extra.status || 'paid', paymentNo++, extra.deleted || null]);
const apply = (id, job, phone, email, extra = {}) => pool.query(
  `INSERT INTO job_applicants (id, tenant_id, job_id, name, phone, email, stage, applicant_type, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  [id, T, job, extra.name || 'متقدم', phone, email, extra.stage || 'applied', extra.type || null, extra.at || '2026-11-01 10:00:00']);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone) VALUES ('sub-rr-1', ?, 'سارة محمود', '1019870001'), ('sub-rr-2', ?, 'نهى سمير', '1019870002')", [T, T]);
  // Two of the same in one day: listed. Another day, another amount, another item, a failed copy, a deleted copy: not.
  await pay('pay-rr-1', 'sub-rr-1', 1500, '2026-11-03 10:00:00');
  await pay('pay-rr-2', 'sub-rr-1', 1500, '2026-11-03 18:30:00', { method: 'تحويل' });
  await pay('pay-rr-3', 'sub-rr-1', 1500, '2026-11-04 10:00:00');
  await pay('pay-rr-4', 'sub-rr-1', 900, '2026-11-03 11:00:00');
  await pay('pay-rr-5', 'sub-rr-1', 1500, '2026-11-03 12:00:00', { type: 'CERTIFICATE' });
  await pay('pay-rr-6', 'sub-rr-2', 700, '2026-11-05 09:00:00');
  await pay('pay-rr-7', 'sub-rr-2', 700, '2026-11-05 09:05:00', { status: 'failed' });
  await pay('pay-rr-8', 'sub-rr-2', 700, '2026-11-05 09:06:00', { deleted: '2026-11-05 10:00:00' });
  await pool.query("INSERT INTO job_postings (id, tenant_id, title) VALUES ('job-rr-1', ?, 'محاضر'), ('job-rr-2', ?, 'سكرتارية')", [T, T]);
  // One person, three spellings of the number and an email in capitals, on one job: one group of four. Another job, a rejected one,
  // and a different person: not.
  await apply('app-rr-1', 'job-rr-1', '01019870011', 'Mona@Example.test', { at: '2026-11-01 09:00:00', name: 'منى' });
  await apply('app-rr-2', 'job-rr-1', '+20 101 987 0011', null, { at: '2026-11-02 09:00:00', stage: 'interview' });
  await apply('app-rr-3', 'job-rr-1', '201019870011', null, { at: '2026-11-03 09:00:00' });
  await apply('app-rr-4', 'job-rr-1', '01111111111', ' mona@example.test ', { at: '2026-11-04 09:00:00' });
  await apply('app-rr-5', 'job-rr-2', '01019870011', null);
  await apply('app-rr-6', 'job-rr-1', '01019870011', null, { stage: 'rejected', at: '2026-11-05 09:00:00' });
  await apply('app-rr-7', 'job-rr-1', '01019870099', 'other@example.test');
});
after(async () => {
  if (!ENABLED) return;
  await clean();
  await pool.end();
});

test('a payment for the same thing twice on one day is listed, and nothing else is', { skip }, async () => {
  const groups = await sameDayTwinPayments(pool, { tenantId: T });
  assert.equal(groups.length, 1);
  assert.equal(groups[0].client, 'سارة محمود');
  assert.equal(groups[0].day, '2026-11-03');
  assert.deepEqual(groups[0].payments.map(p => p.id), ['pay-rr-1', 'pay-rr-2']);
});

test('one person on one opening more than once is one group, the oldest first, in any spelling', { skip }, async () => {
  const groups = await repeatApplications(pool, { tenantId: T });
  assert.equal(groups.length, 1);
  assert.equal(groups[0].job, 'محاضر');
  assert.deepEqual(groups[0].applications.map(a => a.id), ['app-rr-1', 'app-rr-2', 'app-rr-3', 'app-rr-4']);
});

test('the review changes nothing', { skip }, async () => {
  const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM payments WHERE tenant_id=?', [T]);
  const [[{ a }]] = await pool.query('SELECT COUNT(*) AS a FROM job_applicants WHERE tenant_id=?', [T]);
  assert.equal(Number(n), 8);
  assert.equal(Number(a), 7);
});
