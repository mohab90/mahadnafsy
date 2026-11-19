'use strict';
/**
 * 19 Nov 2026, the owner: «أي مسار يطلع شهادة واحدة بالمسار كله». A client who booked a track gets ONE certificate from the institute for the whole track —
 * the institute sweep, the watch-and-pay sweep, the Dokki branch's requests and a paid certificate asked for a course of the track all read it so.
 * Real MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-track-cert-it';
let pool;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  for (const id of ['co-tc-1', 'co-tc-2', 'co-tc-solo']) {
    await pool.query(
      `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp)
       VALUES (?, ?, ?, '', '', '', '', 'GENERAL', 'RECORDED', 1000)`, [id, T, id]);
  }
  await pool.query("INSERT INTO bundles (id, tenant_id, title, description, price_egp) VALUES ('bu-tc-1', ?, 'مسار', '', 2000)", [T]);
  await pool.query("INSERT INTO bundle_courses (bundle_id, course_id, tenant_id) VALUES ('bu-tc-1', 'co-tc-1', ?), ('bu-tc-1', 'co-tc-2', ?)", [T, T]);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at) VALUES
       ('sub-tc-track', ?, 'عميلة المسار', '01066600001', 'tc1@example.test', 'ONLINE_EGYPT', 'branch-online-egypt', 1, UTC_TIMESTAMP()),
       ('sub-tc-solo', ?, 'عميل كورس', '01066600002', 'tc2@example.test', 'ONLINE_EGYPT', 'branch-online-egypt', 1, UTC_TIMESTAMP())`, [T, T]);
  const pay = (id, sub, course, bundle, amount) => pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, course_id, bundle_id, amount, amount_egp, currency, payment_type, payment_method, status, date, branch, branch_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'EGP', ?, 'كاش', 'paid', CURDATE(), 'ONLINE_EGYPT', 'branch-online-egypt')`, [id, T, sub, course, bundle, amount, amount, bundle ? 'BUNDLE' : 'COURSE']);
  await pay('p-tc-track', 'sub-tc-track', null, 'bu-tc-1', 2000);
  // the desk also wrote a payment against one course of her track
  await pay('p-tc-course', 'sub-tc-track', 'co-tc-1', null, 1000);
  await pay('p-tc-solo', 'sub-tc-solo', 'co-tc-solo', null, 1000);
});
after(async () => {
  if (!ENABLED) return;
  for (const table of ['certificate_events', 'course_completions', 'certificate_requests', 'payments', 'bundle_courses', 'bundles', 'subscribers', 'courses']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  await pool.end().catch(() => {});
});

test('a course of a booked track is the track\'s', { skip }, async () => {
  const { trackOfCourse } = require('../../lib/trackCertificates');
  assert.equal(await trackOfCourse(pool, { tenantId: T, subscriberId: 'sub-tc-track', courseId: 'co-tc-2' }), 'bu-tc-1');
  assert.equal(await trackOfCourse(pool, { tenantId: T, subscriberId: 'sub-tc-solo', courseId: 'co-tc-solo' }), null);
});

test('the institute sweep certifies the track once, and no course inside it', { skip }, async () => {
  const { candidatePairs } = require('../../lib/instituteCertificates');
  const pairs = await candidatePairs(pool, T);
  const mine = pairs.filter(pair => pair.subscriberId === 'sub-tc-track');
  assert.deepEqual(mine, [{ subscriberId: 'sub-tc-track', bundleId: 'bu-tc-1' }]);
  assert.ok(pairs.some(pair => pair.subscriberId === 'sub-tc-solo' && pair.courseId === 'co-tc-solo'), 'a course booked on its own keeps its own certificate');
});

test('the sweep issues that one certificate (migration 420: the completion of a track is held)', { skip }, async () => {
  const { sweepInstituteCertificates } = require('../../lib/instituteCertificates');
  await sweepInstituteCertificates(T, pool);
  const [rows] = await pool.query('SELECT course_id FROM course_completions WHERE tenant_id=? AND subscriber_id=? ORDER BY course_id', [T, 'sub-tc-track']);
  assert.deepEqual(rows.map(row => row.course_id), ['bu-tc-1'], 'one certificate, the track\'s — none for co-tc-1 though it was paid on its own too');
});

test('a paid certificate asked for a course of the track is the track\'s, and a second one is refused', { skip }, async () => {
  const { applyCertificatePayment } = require('../../lib/certificatePayments');
  const conn = await pool.getConnection();
  try {
    const first = await applyCertificatePayment({
      certificate_request_id: 'cr-tc-1', subscriber_id: 'sub-tc-track', course_id: 'co-tc-1', amount: 500, currency: 'EGP', cert_type: 'INSTITUTE', price: 500,
    }, conn, T, { settle: false });
    const [[row]] = await conn.query('SELECT course_id, bundle_id FROM certificate_requests WHERE id=?', [first]);
    assert.deepEqual([row.course_id, row.bundle_id], [null, 'bu-tc-1']);
    await assert.rejects(
      applyCertificatePayment({ certificate_request_id: 'cr-tc-2', subscriber_id: 'sub-tc-track', course_id: 'co-tc-2', amount: 500, currency: 'EGP', cert_type: 'INSTITUTE', price: 500 }, conn, T, { settle: false }),
      error => error.code === 'TRACK_CERTIFICATE_EXISTS');
  } finally { conn.release(); }
});
