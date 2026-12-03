'use strict';
// 3 Dec 2026, the owner: «جدول للعملاء الاونلاين اللي عدا عليهم شهرين مدفعوش ولا دفعه ويبقي في امكانيه تبدل … العميل دا من مسئول تحصيل لمسئول اخر».
// GET /api/admin/collection/unpaid-clients lists the online clients who still owe and paid nothing for 60 days; one who paid lately, one who owes nothing and a Dokki
// client are not on it. The «توزيع العملاء» table (GET /api/admin/online-performance) names the collection officers only, not the sales.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-unpaid-two-months-it';
let pool;

async function call(router, path, query = {}) {
  const layer = router.stack.find(l => l.route?.path === path && l.route.methods.get);
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, set() { return this; } };
  await layer.route.stack.at(-1).handle({ params: {}, query, body: {}, headers: {}, tenantId: T, user: { uid: 'admin' }, staffRecord: null, isSuperAdmin: true, ip: '127.0.0.1', get: () => undefined }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  return res.body;
}
async function clean() {
  for (const t of ['payments', 'enrollments', 'client_item_money', 'subscribers', 'courses', 'staff']) await pool.query(`DELETE FROM ${t} WHERE tenant_id=?`, [T]).catch(() => {});
}
const daysAgo = n => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await clean();
  await pool.query(`INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at) VALUES
    ('up-col', ?, 'منى التحصيل', 'upc@x.test', '1017770101', 'COLLECTION', 1, '2025-01-01'),
    ('up-sales', ?, 'سيلز واحد', 'ups@x.test', '1017770102', 'SALES', 1, '2025-01-01')`, [T, T]);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('up-course', ?, 'دبلومة', '', '', '', '', 'GENERAL', 'RECORDED', 6000)", [T]);
  const sub = (id, branch, created) => [id, T, id.toUpperCase(), `عميل ${id}`, `10177702${id.slice(-2)}`, branch, 1, 'up-col', 'منى التحصيل', 'up-sales', created];
  await pool.query('INSERT INTO subscribers (id, tenant_id, client_code, name, phone, branch, is_active, assigned_cs_id, assigned_cs_name, assigned_sales_id, created_at) VALUES ?',
    [[sub('up-s01', 'ONLINE_EGYPT', daysAgo(200)), sub('up-s02', 'ONLINE_EGYPT', daysAgo(200)), sub('up-s03', 'ONLINE_EGYPT', daysAgo(200)), sub('up-s04', 'DAQQI', daysAgo(200))]]);
  const pay = (id, sub, amount, day) => [id, T, sub, amount, amount, 'EGP', 'COURSE', 'CASH', 'paid', day, 'up-course', 6000];
  await pool.query('INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, payment_type, payment_method, status, date, course_id, course_expected) VALUES ?',
    [[pay('up-p1', 'up-s01', 1000, daysAgo(90)), pay('up-p2', 'up-s02', 1000, daysAgo(10)), pay('up-p3', 'up-s03', 6000, daysAgo(120)), pay('up-p4', 'up-s04', 1000, daysAgo(90))]]);
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('the online clients who owe and paid nothing for two months, with their officer', { skip }, async () => {
  const body = await call(require('../../routes/collection-distribution'), '/api/admin/collection/unpaid-clients', { days: '60', scope: 'online' });
  const ids = body.rows.map(row => row.id);
  assert.deepEqual(ids, ['up-s01'], 'paid lately, paid in full and Dokki are not on it');
  assert.equal(body.rows[0].outstanding, 5000);
  assert.equal(body.rows[0].officerName, 'منى التحصيل');
  assert.ok(body.rows[0].sinceDays >= 89);
});

// 3 Dec 2026: «اي عميل عدي عليه اكتر من 40 يوم ومدفع في الدقي او اونلاين لازم يظهر» — 40 days by default, online and Dokki together, or each alone.
test('forty days by default, online and Dokki together; each branch alone when asked', { skip }, async () => {
  await pool.query("UPDATE payments SET date=? WHERE id='up-p2'", [daysAgo(45)]);
  const route = require('../../routes/collection-distribution');
  const all = await call(route, '/api/admin/collection/unpaid-clients');
  assert.equal(all.days, 40);
  assert.deepEqual(all.rows.map(row => row.id).sort(), ['up-s01', 'up-s02', 'up-s04'], 'paid 45 days ago is late; the Dokki client is on it; paid in full is not');
  assert.deepEqual((await call(route, '/api/admin/collection/unpaid-clients', { scope: 'daqqi' })).rows.map(row => row.id), ['up-s04']);
  assert.deepEqual((await call(route, '/api/admin/collection/unpaid-clients', { scope: 'online' })).rows.map(row => row.id).sort(), ['up-s01', 'up-s02']);
  await pool.query("UPDATE payments SET date=? WHERE id='up-p2'", [daysAgo(10)]);
});

test('the distribution names the collection officers, not the sales', { skip }, async () => {
  const body = await call(require('../../routes/admin/stafflists'), '/api/admin/online-performance');
  const names = body.byStaff.map(row => row.name);
  assert.ok(names.includes('منى التحصيل'));
  assert.ok(!names.includes('سيلز واحد'));
});
