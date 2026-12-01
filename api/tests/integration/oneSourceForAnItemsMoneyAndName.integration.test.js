'use strict';
/**
 * 1 Dec 2026, the owner: «عدم توحيد المعلومه وان كل جزء يكون شغال لوحده». Six places that kept their own reading: a row of a payment for a certificate already open,
 * the receipt of a certificate's payment, a course moved to another, the seat in a Dokki round, a course deleted, and the English name a client types in their account.
 * Real MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, signInCustomer, ensureTenant } = require('./support/http');
const T = 'tenant-one-source-it'; const SUB = 'sub-os';
let pool; let app; let admin; let customer;
const one = async (sql, params = []) => (await pool.query(sql, params))[0][0];
const course = (id, title) => pool.query("INSERT INTO courses (id, tenant_id, title, title_ar, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES (?, ?, ?, ?, '', '', '', '', 'GENERAL', 'RECORDED', 1000)", [id, T, title, title]);
const payment = (id, type, courseId, amount, extra = {}) => pool.query(
  `INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, amount_egp, currency, payment_type, payment_method, status, date, certificate_request_id)
   VALUES (?, ?, ?, ?, ?, ?, 'EGP', ?, 'كاش', 'paid', NOW(), ?)`, [id, T, extra.sub || SUB, courseId, amount, amount, type, extra.request || null]);
const inTransaction = async work => {
  const conn = await pool.getConnection();
  try { await conn.beginTransaction(); const out = await work(conn); await conn.commit(); return out; } catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
};

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  for (const [id, title] of [['co-os-1', 'الأول'], ['co-os-2', 'الثاني'], ['co-os-3', 'الثالث']]) await course(id, title);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-os', role: 'ADMIN' });
  customer = await signInCustomer(pool, app, { tenantId: T, id: SUB, name: 'عميلة', phone: '01066655001' });
  await pool.query("UPDATE subscribers SET branch='ONLINE_EGYPT', branch_id='branch-online-egypt' WHERE id=?", [SUB]);
});
after(async () => { if (!ENABLED) return; if (app) await app.close(); await pool.end().catch(() => {}); });

test('a row that pays a certificate already open, naming no request, pays that one', { skip }, async () => {
  await pool.query("INSERT INTO certificate_requests (id, certificate_code, subscriber_id, course_id, type, status, price, paid_amount, currency, tenant_id, requested_at) VALUES ('cr-os', 'CODE-OS', ?, 'co-os-1', 'AIN_SHAMS', 'PRICED', 800, 0, 'EGP', ?, NOW())", [SUB, T]);
  const res = await app.call('POST', '/api/admin/subscriber-payments', { session: admin, body: { subscriber_id: SUB, payment: { paymentType: 'certificate', certType: 'AIN_SHAMS', courseId: 'co-os-1', amount: 300, currency: 'EGP', paymentMethod: 'كاش', date: '2026-11-05' } } });
  assert.equal(res.status, 200, res.text);
  assert.equal((await one('SELECT certificate_request_id AS id FROM payments WHERE id=?', [res.body.id])).id, 'cr-os');
});

test('the receipt of a certificate\'s payment says nothing of the course: it opened none of it and is owed nothing on it', { skip }, async () => {
  const lifecycle = require('../../lib/lifecycle');
  const { trigger } = lifecycle;
  const sent = [];
  lifecycle.trigger = async (event, data) => { sent.push(data); };
  try {
    await pool.query('INSERT INTO enrollments (id, tenant_id, subscriber_id, course_id, enrolled_at, status, access_type) VALUES (?, ?, ?, ?, NOW(), ?, ?)', ['en-os-1', T, SUB, 'co-os-1', 'active', 'full']);
    await payment('p-os-cert', 'CERTIFICATE', 'co-os-1', 100, { request: 'cr-os' });
    await payment('p-os-cert-2', 'CERTIFICATE', null, 100, { request: 'cr-os' });
    const { queuePaymentReceipt } = require('../../lib/paymentReceipt');
    await queuePaymentReceipt(T, 'p-os-cert');
    await queuePaymentReceipt(T, 'p-os-cert-2');
  } finally { lifecycle.trigger = trigger; }
  assert.deepEqual([sent[0].unlocked, sent[0].remaining], [[], null]);
  assert.equal(sent[1].itemTitle, 'الأول', 'and it names the course even when only the request carries it');
});

test('a course moved to another takes all of its own money, the old untyped rows too, and the certificate not issued yet with it', { skip }, async () => {
  await payment('p-os-old', 'OTHER', 'co-os-1', 200);
  await payment('p-os-course', 'COURSE', 'co-os-1', 400);
  const { transferClientCourse } = require('../../lib/clientCourseActions');
  await inTransaction(conn => transferClientCourse(conn, { tenantId: T, subscriber: { id: SUB, branch_id: null }, item: 'co-os-1', toItem: 'co-os-2', reason: 'نقل', actor: 'a' }));
  const [rows] = await pool.query("SELECT id, course_id FROM payments WHERE id IN ('p-os-old','p-os-course','p-os-cert') ORDER BY id");
  assert.deepEqual(rows.map(row => row.course_id), ['co-os-2', 'co-os-2', 'co-os-2'], 'the certificate payment follows its request (1 Dec 2026)');
});

test('a seat in a Dokki round counts the course\'s money, never a certificate\'s', { skip }, async () => {
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id, is_active, created_at) VALUES ('sub-os-d', ?, 'عميل', '01066655002', 'DAQQI', 'branch-daqqi', 1, NOW())", [T]);
  await pool.query("INSERT INTO daqqi_rounds (id, tenant_id, course_id, code, status, start_date, instructor_name, reception_name, day_of_week, time_slot, branch, room) VALUES ('rd-os', ?, 'co-os-3', 'R-OS', 'ACTIVE', '2026-12-10', 'د', 'ر', 'SATURDAY', 'EVENING', 'DAQQI', '1')", [T]);
  await payment('p-os-seat', 'CERTIFICATE', 'co-os-3', 900, { sub: 'sub-os-d' });
  const housing = require('../../lib/daqqiHousing');
  await inTransaction(conn => housing.seatSubscriberInRound(conn, { tenantId: T, roundId: 'rd-os', subscriberId: 'sub-os-d', actor: 'a' }));
  assert.equal(Number((await one("SELECT amount_paid FROM daqqi_attendees WHERE round_id='rd-os'")).amount_paid), 0);
});

test('a course deleted leaves its name on what was paid for it', { skip }, async () => {
  await course('co-os-del', 'كورس اتمسح');
  await payment('p-os-del', 'COURSE', 'co-os-del', 500);
  const { deleteCatalogItem } = require('../../lib/catalogItemDelete');
  const out = await deleteCatalogItem(pool, { tenantId: T, kind: 'course', id: 'co-os-del' });
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.deepEqual({ ...await one("SELECT course_id, item_title FROM payments WHERE id='p-os-del'") }, { course_id: null, item_title: 'كورس اتمسح' });
});

test('the English name a client types in their account is their certificates\'; one an employee typed stands', { skip }, async () => {
  const typed = nameEn => app.call('PUT', '/api/auth/update-profile', { session: customer, body: { nameEn } });
  assert.equal((await typed('Hana Ali Omar')).status, 200);
  assert.deepEqual({ ...await one('SELECT name_en, name_en_source FROM subscribers WHERE id=?', [SUB]) }, { name_en: 'HANA ALI OMAR', name_en_source: 'client' });
  assert.equal((await one("SELECT name_en FROM certificate_requests WHERE id='cr-os'")).name_en, 'HANA ALI OMAR');
  await pool.query("UPDATE subscribers SET name_en='HANA A OMAR', name_en_source='staff' WHERE id=?", [SUB]);
  assert.equal((await typed('Hana Other Name')).status, 200);
  assert.equal((await one('SELECT name_en FROM subscribers WHERE id=?', [SUB])).name_en, 'HANA A OMAR');
});
