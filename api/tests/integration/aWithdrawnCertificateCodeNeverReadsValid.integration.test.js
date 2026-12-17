'use strict';
/**
 * 17 Dec 2026 review: an institute certificate issued by request carries the request's code into course_completions. Deleting that
 * certificate as wrong, or reissuing it under a new code, left the old code on the request — and the public check fell through to the
 * request and showed it valid. Against a real MariaDB: the old code of a deleted or reissued certificate reads as withdrawn.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-withdrawn-cert';
let pool;

async function issueByRequest(n) {
  const sub = `sub-wc-${n}`; const code = `MAHADWC${n}00`;
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch) VALUES (?, ?, 'عميل', ?, 'ONLINE_EGYPT')", [sub, T, `0101740000${n}`]);
  await pool.query(
    `INSERT INTO certificate_requests (id, certificate_code, subscriber_id, course_id, type, status, price, currency, tenant_id, requested_at, issued_at)
     VALUES (?, ?, ?, 'co-wc', 'INSTITUTE', 'ISSUED', 0, 'EGP', ?, NOW(), NOW())`, [`cr-wc-${n}`, code, sub, T]);
  const written = await require('../../lib/instituteCertificates').recordIssuedInstituteCertificate(pool,
    { type: 'INSTITUTE', subscriber_id: sub, course_id: 'co-wc', certificate_code: code, tenant_id: T, status: 'ISSUED' });
  assert.equal(written, true);
  const [[row]] = await pool.query('SELECT id FROM course_completions WHERE certificate_code=?', [code]);
  return { code, completionId: row.id };
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp)
     VALUES ('co-wc', ?, 'دبلومة', '', '', '', '', 'GENERAL', 'RECORDED', 3000)`, [T]);
});
after(async () => { if (ENABLED) await pool.end(); });

const check = code => require('../../lib/certificateVerification').verifyCertificate(pool, code);

test('an institute certificate issued by request is valid by its code', { skip }, async () => {
  const { code } = await issueByRequest(1);
  assert.equal((await check(code)).state, 'valid');
});

test('deleted as wrong: its code reads as withdrawn, not valid through the request', { skip }, async () => {
  const { code, completionId } = await issueByRequest(2);
  await require('../../lib/certificateLifecycle').revokeCertificate({ tenantId: T, completionId, actor: 'test', reason: 'غلط' });
  await pool.query('UPDATE course_completions SET deleted_at=NOW(), deleted_by=? WHERE id=?', ['test', completionId]);
  assert.equal((await check(code)).state, 'revoked');
});

test('reissued under a new code: the new code is valid and the old one withdrawn', { skip }, async () => {
  const { code, completionId } = await issueByRequest(3);
  const { certificate_code: newCode } = await require('../../lib/certificateLifecycle').reissueCertificate({ tenantId: T, completionId, actor: 'test', reason: 'اسم غلط' });
  assert.notEqual(newCode, code);
  assert.equal((await check(newCode)).state, 'valid');
  assert.equal((await check(code)).state, 'revoked');
});
