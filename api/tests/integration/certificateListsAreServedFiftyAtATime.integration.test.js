'use strict';
/**
 * 18 Nov 2026, the owner: the certificates screens carry at most 50 rows (extra requests and institute certificates), the server filters, counts over everything and cuts the page;
 * extra requests made before 1 Oct 2026 are «شهادات إضافية قديمة». Real handlers on a real MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-cert-pages-it';
let pool; let institute; let requests;

async function clean() {
  for (const table of ['course_completions', 'certificate_requests', 'courses', 'subscribers']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
}
const handler = (router, path) => router.stack.find(l => l.route?.path === path && l.route.methods.get).route.stack.at(-1).handle;
async function get(router, path, query = {}) {
  const res = { body: null, json(v) { this.body = v; return this; }, status() { return this; } };
  await handler(router, path)({ tenantId: T, query, params: {}, body: {}, staffRecord: null, isSuperAdmin: true, user: { uid: 'x' } }, res);
  return res.body;
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  institute = require('../../routes/instituteCertificates'); requests = require('../../routes/certificates');
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type) VALUES ('cp-c', ?, 'كورس', 'x', 'x', 'x', 'x', 'GENERAL', 'LIVE')", [T]);
  for (let i = 0; i < 55; i += 1) {
    const id = `cp-s${i}`;
    await pool.query("INSERT INTO subscribers (id, tenant_id, name, branch, branch_id, is_active, created_at) VALUES (?,?,?, 'ONLINE_EGYPT', 'branch-online-egypt', 1, NOW())", [id, T, i === 7 ? 'منى الفريدة' : `عميل ${i}`]);
    await pool.query("INSERT INTO course_completions (id, tenant_id, subscriber_id, course_id, certificate_code, status, completed_at, printed_at) VALUES (?,?,?, 'cp-c', ?, 'active', NOW(), ?)", [`cp-cc${i}`, T, id, `CP-${i}`, i % 5 === 0 ? new Date() : null]);
    await pool.query("INSERT INTO certificate_requests (id, certificate_code, subscriber_id, course_id, type, status, price, paid_amount, currency, tenant_id, requested_at) VALUES (?,?,?, 'cp-c', ?, 'PAID', 100, 100, 'EGP', ?, ?)",
      [`cp-r${i}`, `CPR-${i}`, id, `T${i}`, T, i < 12 ? '2026-09-15 10:00:00' : '2026-11-01 10:00:00']);
  }
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('institute certificates: 50 a page, counts over all 55, search and the printed filter run on the server', { skip }, async () => {
  const first = await get(institute, '/api/admin/institute-certificates', { page: '1' });
  assert.equal(first.rows.length, 50);
  assert.deepEqual([first.total, first.pages, first.counts.all, first.counts.printed], [55, 2, 55, 11]);
  assert.equal((await get(institute, '/api/admin/institute-certificates', { page: '2' })).rows.length, 5);
  const found = await get(institute, '/api/admin/institute-certificates', { q: 'الفريدة' });
  assert.deepEqual(found.rows.map(row => row.subscriberName), ['منى الفريدة']);
  assert.equal(found.counts.all, 55, 'the counts stay over everything');
  const printed = await get(institute, '/api/admin/institute-certificates', { printed: 'yes' });
  assert.equal(printed.total, 11);
  assert.ok(printed.rows.every(row => row.printedAt));
});

test('extra requests: 50 a page, the old ones (before 1 Oct) are their own list, the plain list is still the whole array', { skip }, async () => {
  const fresh = await get(requests, '/api/admin/certificate-requests', { page: '1', era: 'new' });
  assert.deepEqual([fresh.total, fresh.rows.length, fresh.otherEraCount], [43, 43, 12]);
  const old = await get(requests, '/api/admin/certificate-requests', { page: '1', era: 'old' });
  assert.deepEqual([old.total, old.otherEraCount], [12, 43]);
  assert.ok(old.rows.every(row => new Date(row.requestedAt) < new Date('2026-10-01')));
  assert.equal(fresh.counts.paid, 43);
  const plain = await get(requests, '/api/admin/certificate-requests', {});
  assert.ok(Array.isArray(plain) && plain.length === 55);
});

test('extra requests: several types at once (types=a,b), the one-type form still read, and each type counted over the era', { skip }, async () => {
  // 25 Nov 2026, «لما اعمل فلتر كل انواع الشهادات اقدر اعمل اكتر من واحدة مع بعض».
  const two = await get(requests, '/api/admin/certificate-requests', { page: '1', era: 'new', types: 't12,T13' });
  assert.deepEqual(two.rows.map(row => row.id).sort(), ['cp-r12', 'cp-r13']);
  assert.equal(two.total, 2);
  const one = await get(requests, '/api/admin/certificate-requests', { page: '1', era: 'new', type: 'T14' });
  assert.deepEqual(one.rows.map(row => row.id), ['cp-r14']);
  assert.equal(two.typeCounts.t12, 1);
  assert.equal(Object.keys(two.typeCounts).length, 43, 'every type of the era, whatever the types chosen');
  assert.equal(two.typeCounts.t0, undefined, 'a type of the other era is not counted');
});
