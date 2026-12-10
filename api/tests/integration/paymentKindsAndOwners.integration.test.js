'use strict';
/**
 * 10 Dec 2026, the owner: «اي دفعه تكتب تحتها قسط او حجز او تدوير او غيره ... ضيف عمود اسم السيلز او التحصيل اللى الدفعه تبعه ... واقدر اعمل تعديل الدفعه تتحسب لمين».
 * Real MariaDB: one client's payments are told apart — a new booking, an instalment on it, a rotation onto a second course, a certificate and its instalment, a card and
 * a refund — and each counts for the right person: the new booking for the client's rep, the rotation for who recorded it, the rest for the collection officer; a
 * payment the administration gave to someone else counts for them.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-kinds-it';
let pool;

async function clean() {
  for (const table of ['bonus_adjustments', 'client_item_money', 'payments', 'subscribers', 'courses', 'staff']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query(
    `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at) VALUES
       ('k-rep', ?, 'السيلز', 'k-rep@example.test', '1019500001', 'SALES', 1, '2025-01-01'),
       ('k-cs', ?, 'التحصيل', 'k-cs@example.test', '1019500002', 'COLLECTION', 1, '2025-01-01'),
       ('k-desk', ?, 'الدقي', 'k-desk@example.test', '1019500003', 'ACCOUNTANT', 1, '2025-01-01'),
       ('k-other', ?, 'سيلز تاني', 'k-other@example.test', '1019500004', 'SALES', 1, '2025-01-01')`, [T, T, T, T]);
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES
       ('k-c1', ?, 'كورس ١', '', '', '', '', 'GENERAL', 'RECORDED', 3000), ('k-c2', ?, 'كورس ٢', '', '', '', '', 'GENERAL', 'RECORDED', 2000)`, [T, T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, assigned_sales_id, assigned_cs_id) VALUES ('k-sub', ?, 'عميل', '1019500010', 'ONLINE_EGYPT', 'k-rep', 'k-cs')", [T]);
  const pay = async (id, type, amount, day, staff, extra = {}) => { await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, currency, payment_type, payment_method, status, date, staff_id, course_id, refund_of_payment_id, created_at, certificate_request_id)
     VALUES (?, ?, 'k-sub', ?, 'EGP', ?, 'كاش', 'paid', ?, ?, ?, ?, ?, NULL)`,
    [id, T, amount, type, `${day} 00:00:00`, staff, extra.course || null, extra.refundOf || null, `${day} 10:00:00`]);
    if (extra.cert) await pool.query('UPDATE payments SET cert_type=? WHERE id=?', [extra.cert, id]);
  };
  await pay('k-new', 'COURSE', 1000, '2026-11-02', 'k-desk', { course: 'k-c1' });
  await pay('k-inst', 'COURSE', 500, '2026-11-10', 'k-desk', { course: 'k-c1' });
  await pay('k-rot', 'COURSE', 900, '2026-11-12', 'k-cs', { course: 'k-c2' });
  await pay('k-cert', 'CERTIFICATE', 1500, '2026-11-13', 'k-desk', { cert: 'k-cr1' });
  await pay('k-cert2', 'CERTIFICATE', 500, '2026-11-20', 'k-desk', { cert: 'k-cr1' });
  await pay('k-card', 'CARNEH', 300, '2026-11-21', 'k-desk');
  await pay('k-ref', 'COURSE', -200, '2026-11-22', 'k-desk', { course: 'k-c1', refundOf: 'k-inst' });
});
after(async () => { if (!ENABLED) return; await clean(); await pool.end(); });

test('each payment of a client is told apart and counts for the right person', { skip }, async () => {
  const { kindsAndOwners } = require('../../lib/paymentKinds');
  const ids = ['k-new', 'k-inst', 'k-rot', 'k-cert', 'k-cert2', 'k-card', 'k-ref'];
  const seen = await kindsAndOwners(pool, { tenantId: T, ids });
  const got = Object.fromEntries(ids.map(id => [id, [seen.get(id)?.kind, seen.get(id)?.ownerId]]));
  assert.deepEqual(got, {
    'k-new': ['new', 'k-rep'],
    'k-inst': ['instalment', 'k-cs'],
    'k-rot': ['rotation', 'k-cs'],
    'k-cert': ['certificate', 'k-cs'],
    'k-cert2': ['certificate_instalment', 'k-cs'],
    'k-card': ['card', 'k-cs'],
    'k-ref': ['refund', 'k-cs'],
  });
});

test('a payment the administration gave to someone else counts for them, and the kind filters the list', { skip }, async () => {
  await pool.query(
    `INSERT INTO bonus_adjustments (id, tenant_id, for_year, for_month, kind, payment_id, to_staff_id, reason, created_by, created_by_name)
     VALUES ('k-adj', ?, 2026, 11, 'REASSIGN_BOOKING', 'k-new', 'k-other', 'محسوبة غلط', 'it', 'it')`, [T]);
  const { kindsAndOwners, kindSql } = require('../../lib/paymentKinds');
  const moved = (await kindsAndOwners(pool, { tenantId: T, ids: ['k-new'] })).get('k-new');
  assert.deepEqual([moved.ownerId, moved.ownerName, moved.reassigned], ['k-other', 'سيلز تاني', true]);
  const [rows] = await pool.query(`SELECT p.id FROM payments p WHERE p.tenant_id=? AND ${kindSql('p')} = 'rotation'`, [T]);
  assert.deepEqual(rows.map(row => row.id), ['k-rot']);
});
