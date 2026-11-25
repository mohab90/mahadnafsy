'use strict';
/**
 * 25 Nov 2026, the owner: «امسح كل الشهادات اللى قبل سنه 26 … سيب بس من يوم 1-1-2026 … امسحهم تماما كشهادات انما كعملاء لاء».
 * tools/delete-institute-certificates-before-2026.cjs on synthetic rows: the dry run writes nothing and counts; --apply backs up first, deletes only the
 * institute certificates dated before 1 Jan 2026 Cairo (their lifecycle events with them, a Dokki request's link set to NULL), never a client, payment,
 * Dokki request or additional certificate; the deleted code no longer verifies; the hourly sweep does not issue it again; --undo puts it back.
 * Real MariaDB. Runs only with DB_* (or TEST_DB_*).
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
const { startApp, ensureTenant } = require('./support/http');
const tool = require('../../tools/delete-institute-certificates-before-2026.cjs');

const T = 'tenant-purge-2025-it';
let pool; let app;
const dir = fs.mkdtempSync(path.join(process.env.TMP || os.tmpdir(), 'purge-it-'));
const backupFile = path.join(dir, 'backup.json');
const quiet = [];
const log = line => quiet.push(line);
const count = async (sql, params = []) => Number((await pool.query(sql, params))[0][0].n);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('co-pg-1', ?, 'كورس قديم', '', '', '', '', 'GENERAL', 'RECORDED', 1000)", [T]);
  for (const [id, branch, phone] of [['sub-pg-a', 'ONLINE_EGYPT', '01019700041'], ['sub-pg-b', 'DAQQI', '01019700042'], ['sub-pg-c', 'ONLINE_EGYPT', '01019700043'], ['sub-pg-d', 'ONLINE_EGYPT', '01019700044']]) {
    await pool.query('INSERT INTO subscribers (id, tenant_id, name, phone, branch) VALUES (?, ?, ?, ?, ?)', [id, T, `عميل ${id}`, phone, branch]);
  }
  const cert = (id, sub, at, extra = '') => pool.query(`INSERT INTO course_completions (id, tenant_id, subscriber_id, course_id, certificate_code, completed_at${extra ? ', status' : ''}) VALUES (?, ?, ?, 'co-pg-1', ?, ?${extra ? ', ?' : ''})`,
    [id, T, sub, `PG-${id}`.toUpperCase(), at, ...(extra ? [extra] : [])]);
  await cert('cc-pg-2024', 'sub-pg-a', '2024-05-10 10:00:00', 'revoked');
  await cert('cc-pg-late25', 'sub-pg-b', '2025-12-31 21:30:00'); // 23:30 on 31 Dec in Cairo: before the cut
  await cert('cc-pg-new26', 'sub-pg-c', '2025-12-31 22:30:00'); // 00:30 on 1 Jan 2026 in Cairo: kept
  await cert('cc-pg-2026', 'sub-pg-d', '2026-03-01 10:00:00');
  await pool.query("INSERT INTO certificate_lifecycle_events (id, tenant_id, completion_id, event_type, new_code) VALUES ('ev-pg-1', ?, 'cc-pg-2024', 'issued', 'PG-CC-PG-2024')", [T]);
  await pool.query("INSERT INTO certificate_lifecycle_events (id, tenant_id, completion_id, event_type, new_code) VALUES ('ev-pg-2', ?, 'cc-pg-2026', 'issued', 'PG-CC-PG-2026')", [T]);
  await pool.query("INSERT INTO dokki_certificate_requests (id, tenant_id, round_id, round_code, course_id) VALUES ('dq-pg-1', ?, 'dr-pg-x', '1', 'co-pg-1')", [T]);
  await pool.query("INSERT INTO dokki_certificate_request_items (id, tenant_id, request_id, subscriber_id, course_id, paid_amount, price, completion_id) VALUES ('dqi-pg-1', ?, 'dq-pg-1', 'sub-pg-b', 'co-pg-1', 900, 1000, 'cc-pg-late25')", [T]);
  // What must stay: an additional certificate of 2025 and the clients' payments (one of them pays the whole course, so the sweep would issue its certificate).
  await pool.query("INSERT INTO certificate_requests (id, subscriber_id, course_id, type, status, price, currency, tenant_id, requested_at) VALUES ('cr-pg-1', 'sub-pg-a', 'co-pg-1', 'AIN_SHAMS', 'DELIVERED', 500, 'EGP', ?, '2025-03-01 10:00:00')", [T]);
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, amount_egp, currency, status, payment_type, payment_method, date, created_at)
     VALUES ('pay-pg-1', ?, 'sub-pg-b', 'co-pg-1', 1000, 1000, 'EGP', 'paid', 'COURSE', 'cash', '2025-11-01', '2025-11-01 10:00:00')`, [T]);
  app = await startApp(pool);
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the cut is midnight of 1 Jan 2026 in Cairo, held in UTC', () => {
  assert.equal(tool.CUTOFF_UTC, '2025-12-31 22:00:00');
  assert.equal(tool.cairoMidnightUtc('2026-07-01'), '2026-06-30 21:00:00', 'summer time is worked out, not assumed');
});

test('the dry run counts by year, branch, kind and state and what depends on them — and writes nothing', { skip }, async () => {
  const before = await count('SELECT COUNT(*) AS n FROM course_completions WHERE tenant_id=?', [T]);
  const { found } = await tool.run(pool, ['--tenant', T], log);
  assert.equal(await count('SELECT COUNT(*) AS n FROM course_completions WHERE tenant_id=?', [T]), before);
  assert.deepEqual(found.doomed.map(row => row.id).sort(), ['cc-pg-2024', 'cc-pg-late25']);
  assert.equal(found.kept, 2);
  assert.deepEqual(found.summary.byYear, { 2024: 1, 2025: 1 });
  assert.deepEqual(found.summary.byBranch, { DAQQI: 1, ONLINE_EGYPT: 1 });
  assert.deepEqual(found.summary.byState, { active: 1, revoked: 1 });
  assert.equal(found.dependents.certificate_lifecycle_events, 1);
  assert.equal(found.dependents.dokki_certificate_request_items, 1);
  assert.ok(quiet.some(line => /dry run -- nothing written/.test(line)));
  assert.ok(quiet.some(line => /files: none/.test(line)));
});

test('--apply backs up first, deletes only the institute certificates before 2026 with their own rows, and audits each batch', { skip }, async () => {
  const verifyBefore = await app.call('GET', '/api/certificates/verify/PG-CC-PG-LATE25');
  assert.equal(verifyBefore.status, 200, verifyBefore.text);
  const result = await tool.run(pool, ['--tenant', T, '--apply', '--backup', backupFile, '--batch', '1'], log);
  assert.equal(result.deleted, 2);
  const backup = JSON.parse(fs.readFileSync(backupFile, 'utf8'));
  assert.deepEqual(backup.certificates.map(row => row.id).sort(), ['cc-pg-2024', 'cc-pg-late25']);
  assert.equal(backup.lifecycleEvents.length, 1);
  assert.deepEqual(backup.dokkiLinks.map(row => row.id), ['dqi-pg-1']);

  const [left] = await pool.query('SELECT id FROM course_completions WHERE tenant_id=? ORDER BY id', [T]);
  assert.deepEqual(left.map(row => row.id), ['cc-pg-2026', 'cc-pg-new26']);
  assert.equal(await count("SELECT COUNT(*) AS n FROM certificate_lifecycle_events WHERE tenant_id=? AND completion_id='cc-pg-2024'", [T]), 0);
  assert.equal(await count("SELECT COUNT(*) AS n FROM certificate_lifecycle_events WHERE tenant_id=? AND completion_id='cc-pg-2026'", [T]), 1);
  const [[item]] = await pool.query("SELECT completion_id FROM dokki_certificate_request_items WHERE id='dqi-pg-1'");
  assert.equal(item.completion_id, null, 'the Dokki request item stays, unlinked');
  // Clients, payments, the Dokki request and the additional certificate are all still there.
  assert.equal(await count('SELECT COUNT(*) AS n FROM subscribers WHERE tenant_id=? AND deleted_at IS NULL', [T]), 4);
  assert.equal(await count("SELECT COUNT(*) AS n FROM payments WHERE id='pay-pg-1'"), 1);
  assert.equal(await count("SELECT COUNT(*) AS n FROM dokki_certificate_requests WHERE id='dq-pg-1'"), 1);
  assert.equal(await count("SELECT COUNT(*) AS n FROM certificate_requests WHERE id='cr-pg-1'"), 1);
  assert.equal(await count('SELECT COUNT(*) AS n FROM purged_institute_certificates WHERE tenant_id=?', [T]), 2);
  assert.equal(await count("SELECT COUNT(*) AS n FROM audit_logs WHERE tenant_id=? AND action='institute_certificate.purged'", [T]), 2, 'one per batch of one');
  assert.equal(await count("SELECT COUNT(*) AS n FROM audit_logs WHERE tenant_id=? AND action='institute_certificate.purge_started'", [T]), 1);

  // The public check of a deleted code: not found, as a code that never existed.
  assert.equal((await app.call('GET', '/api/certificates/verify/PG-CC-PG-LATE25')).status, 404);
  assert.equal((await app.call('GET', '/api/completions/verify/PG-CC-PG-LATE25')).status, 404);
  assert.equal((await app.call('GET', '/api/certificates/verify/PG-CC-PG-NEW26')).status, 200, 'a certificate of 1 Jan 2026 still verifies');

  // Twice changes nothing; the hourly sweep does not issue the deleted certificate again although the client paid the course in full.
  assert.equal((await tool.run(pool, ['--tenant', T, '--apply', '--backup', path.join(dir, 'again.json')], log)).deleted, 0);
  const { sweepInstituteCertificates } = require('../../lib/instituteCertificates');
  await sweepInstituteCertificates(T);
  assert.equal(await count("SELECT COUNT(*) AS n FROM course_completions WHERE tenant_id=? AND subscriber_id='sub-pg-b'", [T]), 0);
  // The control: without its purge row the sweep does issue it again, dated today — what migration 450 is there to stop.
  const [[mark]] = await pool.query("SELECT * FROM purged_institute_certificates WHERE tenant_id=? AND subscriber_id='sub-pg-b'", [T]);
  await pool.query("DELETE FROM purged_institute_certificates WHERE tenant_id=? AND subscriber_id='sub-pg-b'", [T]);
  await sweepInstituteCertificates(T);
  const [reissued] = await pool.query("SELECT id FROM course_completions WHERE tenant_id=? AND subscriber_id='sub-pg-b'", [T]);
  assert.equal(reissued.length, 1);
  await pool.query('DELETE FROM course_completions WHERE id=?', [reissued[0].id]);
  await pool.query('INSERT INTO purged_institute_certificates SET ?', [mark]);
});

test('--undo puts back what the backup holds (a dry run first), and the sweep may issue it again afterwards', { skip }, async () => {
  assert.equal((await tool.run(pool, ['--undo', backupFile], log)).restored, 2);
  assert.equal(await count('SELECT COUNT(*) AS n FROM course_completions WHERE tenant_id=?', [T]), 2, 'the dry run wrote nothing');
  assert.equal((await tool.run(pool, ['--undo', backupFile, '--apply'], log)).restored, 2);
  assert.equal(await count('SELECT COUNT(*) AS n FROM course_completions WHERE tenant_id=?', [T]), 4);
  const [[item]] = await pool.query("SELECT completion_id FROM dokki_certificate_request_items WHERE id='dqi-pg-1'");
  assert.equal(item.completion_id, 'cc-pg-late25');
  assert.equal(await count('SELECT COUNT(*) AS n FROM purged_institute_certificates WHERE tenant_id=?', [T]), 0);
  assert.equal((await app.call('GET', '/api/certificates/verify/PG-CC-PG-LATE25')).status, 200);
});
