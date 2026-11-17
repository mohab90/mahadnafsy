'use strict';
/**
 * 17 Nov 2026, the owner: «شهادات المعهد» is renamed «شهادات معهد الأونلاين» and shows ONLY online clients' institute certificates — Dokki has its own «شهادات المعهد للدقي»
 * (and Tagamoa beside it). The list endpoint on a real MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-online-inst-it';
let pool; let router;

async function clean() {
  for (const table of ['course_completions', 'courses', 'subscribers']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
}
const handler = path => router.stack.find(l => l.route?.path === path && l.route.methods.get).route.stack.at(-1).handle;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  router = require('../../routes/instituteCertificates');
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type) VALUES ('oi-c', ?, 'كورس', 'x', 'x', 'x', 'x', 'GENERAL', 'LIVE')", [T]);
  for (const [id, branch] of [['oi-egypt', 'ONLINE_EGYPT'], ['oi-saudi', 'ONLINE_SAUDI'], ['oi-abroad', 'ONLINE_ABROAD'], ['oi-dokki', 'DAQQI'], ['oi-tagamoa', 'TAGAMOA']]) {
    await pool.query('INSERT INTO subscribers (id, tenant_id, name, branch, branch_id, is_active, created_at) VALUES (?,?,?,?,?,1,NOW())', [id, T, `عميل ${id}`, branch, `branch-${branch.toLowerCase().replace(/_/g, '-')}`]);
    await pool.query("INSERT INTO course_completions (id, tenant_id, subscriber_id, course_id, certificate_code, status, completed_at) VALUES (?,?,?, 'oi-c', ?, 'active', NOW())", [`cc-${id}`, T, id, `CODE-${id}`]);
  }
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('the online institute-certificates list holds the online clients only — never a Dokki or Tagamoa client', { skip }, async () => {
  const res = { body: null, json(value) { this.body = value; return this; }, status() { return this; } };
  await handler('/api/admin/institute-certificates')({ tenantId: T, query: {}, params: {}, body: {} }, res);
  assert.deepEqual(res.body.rows.map(row => row.subscriberId).sort(), ['oi-abroad', 'oi-egypt', 'oi-saudi']);
});
