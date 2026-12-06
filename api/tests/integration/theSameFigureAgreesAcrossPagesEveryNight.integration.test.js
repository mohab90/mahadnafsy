'use strict';
/**
 * 6 Dec 2026 review (L25): «اختبار تطابق ليلي بيقارن نفس الرقم في كل الصفحات ويبعت تنبيه». lib/figureParity.js reads each figure the way each page reads it, and the
 * assistant's daily report names any pair that parted. Real MariaDB: on a tenant every pair is read by the pages' own builders and agrees; a pair that parts is named
 * with both pages and both figures; a side that cannot be read is said so, never counted as agreeing.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-figure-parity-it';
let pool;

async function clean() {
  for (const table of ['daqqi_rounds', 'certificate_requests', 'subscribers', 'payments', 'courses']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
}
before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('fp-course', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 3000)", [T]);
  await pool.query("INSERT INTO daqqi_rounds (id, tenant_id, course_id, code, branch, status, start_date, instructor_name, reception_name, day_of_week, time_slot) VALUES ('fp-r1', ?, 'fp-course', 'FP1', 'DAQQI', 'ACTIVE', '2026-11-02', '', '', 'الاثنين', 'EVENING'), ('fp-r2', ?, 'fp-course', 'FP2', 'DAQQI', 'NEW', '2026-12-20', '', '', 'الاثنين', 'EVENING')", [T, T]);
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('every pair is read by the pages\' own builders and agrees — the running Dokki rounds 1 on both, the round not started yet on neither', { skip }, async () => {
  const { figureParity } = require('../../lib/figureParity');
  const rows = await figureParity(pool, { tenantId: T, today: '2026-12-06' });
  for (const row of rows) assert.equal(row.ok, true, `${row.label}: ${row.a.where} ${row.a.value} / ${row.b.where} ${row.b.value} ${row.a.error || row.b.error || ''}`);
  const rounds = rows.find(row => row.key === 'dokki_running_rounds');
  assert.deepEqual([rounds.a.value, rounds.b.value], [1, 1]);
});

test('a pair that parts is named with both pages and both figures; one that cannot be read is said so', async () => {
  const { figureParity, composeParity } = require('../../lib/figureParity');
  const pairs = [
    { key: 'x', label: 'رقم تجربة', a: { where: 'صفحة أ', read: async () => 10 }, b: { where: 'صفحة ب', read: async () => 12 } },
    { key: 'y', label: 'رقم تاني', a: { where: 'صفحة ج', read: async () => { throw new Error('down'); } }, b: { where: 'صفحة د', read: async () => 3 } },
    { key: 'z', label: 'رقم تالت', a: { where: 'هـ', read: async () => 5 }, b: { where: 'و', read: async () => 5 } },
  ];
  const rows = await figureParity(null, { tenantId: T, today: '2026-12-06', pairs });
  assert.deepEqual(rows.map(row => row.ok), [false, null, true]);
  const text = composeParity(rows).join('\n');
  assert.match(text, /⚠️ رقم تجربة: صفحة أ 10 — صفحة ب 12/);
  assert.match(text, /رقم تاني: ماقدرناش نقرا صفحة ج/);
  assert.doesNotMatch(text, /✅/, 'not «all agree» while one parted');
});
