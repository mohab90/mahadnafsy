'use strict';
/**
 * 14 Nov 2026, «ازاي في شهادات مرفوعة ومش مدفوع منها أي جزء؟»: a certificate request is not moved on while nothing (or not all) is paid on it, and says how much is paid and
 * how much is left; an institute certificate added by hand without the 90% is refused for a client who paid nothing at all, and for every client when the tenant asks for full
 * payment first (content «certificates.full_payment_before_issue», off by default); the audit lists what was issued short. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-certpaid-it';
let pool; let requests; let desk;

async function call(router, method, path, { params = {}, body = {} } = {}) {
  const layer = router.stack.find(item => item.route?.path === path && item.route.methods[method]);
  assert.ok(layer, `${method} ${path}`);
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; }, set() { return this; } };
  const req = { params, body, query: {}, headers: {}, tenantId: T, user: { uid: 'u', email: 'owner@example.test' }, staffRecord: null, isSuperAdmin: true, ip: '127.0.0.1', get: () => undefined };
  for (const handle of layer.route.stack.map(entry => entry.handle).filter(fn => !['requireAuth', 'requireAdminOrStaff', 'requireAdmin'].includes(fn.name))) {
    let advanced = false;
    await handle(req, res, () => { advanced = true; });
    if (!advanced) break;
  }
  return res;
}

async function clean() {
  for (const table of ['client_history', 'activity_logs', 'course_completions', 'certificate_requests', 'enrollments', 'payments', 'subscribers', 'courses', 'tenant_settings', 'outbox']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  }
}
const request = (id, subscriber, { status, price = 500, paid = 0, type = 'AIN_SHAMS' }) => pool.query(
  `INSERT INTO certificate_requests (id, certificate_code, subscriber_id, course_id, type, status, price, paid_amount, currency, tenant_id, requested_at)
   VALUES (?, ?, ?, 'co-cp-1', ?, ?, ?, ?, 'EGP', ?, NOW())`, [id, `CODE-${id}`.slice(0, 20), subscriber, type, status, price, paid, T]);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  requests = require('../../routes/certificates');
  desk = require('../../routes/instituteCertificates');
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, title_en, description, short_description, instructor, thumbnail, category, type, price_egp)
     VALUES ('co-cp-1', ?, 'دبلومة', 'Diploma', '', '', '', '', 'GENERAL', 'RECORDED', 3000)`, [T]);
  for (const [id, phone] of [['sub-cp-none', '01019700011'], ['sub-cp-part', '01019700012']]) {
    await pool.query("INSERT INTO subscribers (id, tenant_id, name, name_en, phone, branch, branch_id) VALUES (?, ?, 'عميل كامل الاسم', 'Full Name', ?, 'ONLINE_EGYPT', 'branch-online-egypt')", [id, T, phone]);
  }
  await pool.query("INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, amount_egp, currency, status, payment_type, course_expected, date) VALUES ('p-cp-1', ?, 'sub-cp-part', 'co-cp-1', 300, 300, 'EGP', 'paid', 'COURSE', 3000, NOW())", [T]);
});
after(async () => {
  if (!ENABLED) return;
  await clean();
  await pool.end();
});

test('a request with nothing paid is not issued, and the refusal carries the amounts', { skip }, async () => {
  await request('cr-cp-none', 'sub-cp-none', { status: 'PRICED', price: 500, paid: 0 });
  const refused = await call(requests, 'patch', '/api/admin/certificate-requests/:id', { params: { id: 'cr-cp-none' }, body: { status: 'IN_WAREHOUSE' } });
  assert.equal(refused.statusCode, 409, JSON.stringify(refused.body));
  assert.equal(refused.body.code, 'CERTIFICATE_NOT_PAID');
  assert.equal(refused.body.nothingPaid, true);
  assert.deepEqual([refused.body.paid, refused.body.remaining], [0, refused.body.due]);
  assert.match(refused.body.error, /ماتدفعش منها أي مبلغ/);
  assert.equal(String((await pool.query("SELECT status FROM certificate_requests WHERE id='cr-cp-none'"))[0][0].status).toUpperCase(), 'PRICED');
});

test('a part paid request is refused with what is left to pay', { skip }, async () => {
  await request('cr-cp-part', 'sub-cp-part', { status: 'PRICED', price: 500, paid: 200 });
  const refused = await call(requests, 'patch', '/api/admin/certificate-requests/:id', { params: { id: 'cr-cp-part' }, body: { status: 'IN_WAREHOUSE' } });
  assert.equal(refused.statusCode, 409, JSON.stringify(refused.body));
  assert.equal(refused.body.nothingPaid, false);
  assert.deepEqual([refused.body.paid, refused.body.remaining], [200, refused.body.due - 200]);
});

test('an institute certificate added by force needs something paid, and nothing at all when the tenant asks for full payment first', { skip }, async () => {
  const add = (subscriberId) => call(desk, 'post', '/api/admin/institute-certificates', { body: { subscriberId, courseId: 'co-cp-1', force: true } });
  const none = await add('sub-cp-none');
  assert.equal(none.statusCode, 409, JSON.stringify(none.body));
  assert.equal(none.body.code, 'CERT_NOTHING_PAID');
  const part = await add('sub-cp-part');
  assert.equal(part.statusCode, 200, JSON.stringify(part.body));

  await pool.query("DELETE FROM course_completions WHERE tenant_id=?", [T]);
  await pool.query("INSERT INTO tenant_settings (id, tenant_id, section, config_json, is_secret) VALUES (?, ?, 'content', ?, 0) ON DUPLICATE KEY UPDATE config_json=VALUES(config_json)",
    ['ts-cp-content', T, JSON.stringify({ 'certificates.full_payment_before_issue': '1' })]);
  require('../../lib/cacheBus');
  const strict = await add('sub-cp-part');
  assert.equal(strict.statusCode, 409, JSON.stringify(strict.body));
  assert.equal(strict.body.code, 'CERT_FULL_PAYMENT_REQUIRED');
});

test('the audit lists certificates issued with nothing or only part paid', { skip }, async () => {
  const { queries, summarize } = require('../../tools/certificates-unpaid-audit.cjs');
  const { assertReadOnly } = require('../../tools/orphan-row-audit.cjs');
  await request('cr-cp-issued-none', 'sub-cp-none', { status: 'ISSUED', price: 500, paid: 0, type: 'OTHER' });
  await request('cr-cp-issued-part', 'sub-cp-part', { status: 'DELIVERED', price: 500, paid: 200, type: 'OTHER' });
  await pool.query(
    `INSERT INTO course_completions (id, tenant_id, subscriber_id, course_id, certificate_code, status) VALUES ('cc-cp-1', ?, 'sub-cp-none', 'co-cp-1', 'MAHADCP0001', 'active')`, [T]);
  const found = {};
  for (const [key, { sql, params }] of Object.entries(queries(T, 50))) found[key] = (await pool.query(assertReadOnly(sql), params))[0];
  assert.deepEqual(found.request_nothing_paid.map(row => row.request_id), ['cr-cp-issued-none']);
  assert.deepEqual(found.request_part_paid.map(row => row.request_id), ['cr-cp-issued-part']);
  assert.deepEqual(found.institute_unpaid.map(row => row.completion_id), ['cc-cp-1'], 'a certificate for a client who paid nothing');
  assert.equal(summarize(found).request_payment_gone, 0);
});
