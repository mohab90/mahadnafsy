'use strict';
/**
 * 17 Nov 2026, the owner: «لوحة الإدارة» shows more detail per branch (Online and Dokki apart: sales, collection, rotation, certificates), and «أداء فريق السيلز» is the whole
 * company team grouped by department — per person the leads received, the contacts made, the bookings, the instalments, the collection. The two sections are answered by
 * lib/managementHub.js buildSection on a real MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-mgmt-branches-it';
const QUERY = { range: 'custom', from: '2026-11-10', to: '2026-11-12' };
let pool; let hub;

async function clean() {
  for (const table of ['communications', 'payments', 'courses', 'installment_entries', 'installment_plans', 'leads', 'subscribers', 'staff', 'branches']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  }
}
const staff = (id, name, role) => pool.query(
  "INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at) VALUES (?,?,?,?,?,?,1,'2025-01-01')", [id, T, name, `${id}@x.test`, '0100', role]);
const sub = (id, branch, extra = {}) => pool.query(
  'INSERT INTO subscribers (id, tenant_id, name, branch, branch_id, assigned_sales_id, assigned_cs_id, is_active, created_at) VALUES (?,?,?,?,?,?,?,1,?)',
  [id, T, `عميل ${id}`, branch, `branch-${branch.toLowerCase().replace(/_/g, '-')}`, extra.sales || null, extra.cs || null, '2026-10-01 10:00:00']);
const pay = (id, subId, branch, amount, { type = 'COURSE', installment = 0, staffId = null, course = 'c-1' } = {}) => pool.query(
  `INSERT INTO payments (id, tenant_id, subscriber_id, branch, branch_id, amount, amount_egp, currency, payment_type, course_id, is_installment, staff_id, date, status)
   VALUES (?,?,?,?,?,?,?, 'EGP', ?, ?, ?, ?, '2026-11-11 12:00:00', 'paid')`,
  [id, T, subId, branch, `branch-${branch.toLowerCase().replace(/_/g, '-')}`, amount, amount, type, type === 'CERTIFICATE' ? null : course, installment, staffId]);
const lead = (id, branch, repId) => pool.query(
  `INSERT INTO leads (id, tenant_id, name, phone, source, status, branch, branch_id, assigned_sales_id, assigned_at, hidden, created_at)
   VALUES (?,?,?,?, 'form', 'new', ?, ?, ?, '2026-11-11 09:00:00', 0, '2026-11-11 09:00:00')`,
  [id, T, `ليد ${id}`, `0109${id.replace(/\D/g, '').padStart(7, '0')}`, branch, `branch-${branch.toLowerCase().replace(/_/g, '-')}`, repId]);
const comm = (type, staffId, subId = null) => pool.query(
  "INSERT INTO communications (tenant_id, type, date, notes, staff_id, subscriber_id) VALUES (?,?, '2026-11-11 10:00:00', 'x', ?, ?)", [T, type, staffId, subId]);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  hub = require('../../lib/managementHub');
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type) VALUES ('c-1', ?, 'كورس', 'x', 'x', 'x', 'x', 'GENERAL', 'LIVE')", [T]);
  await staff('mb-sales', 'سيلز', 'SALES'); await staff('mb-coll', 'تحصيل', 'COLLECTION'); await staff('mb-sup', 'دعم', 'SUPPORT');
  await staff('mb-dok', 'مدير الدقي', 'DAQQI_MANAGER');
  await sub('mb-a', 'ONLINE_EGYPT', { sales: 'mb-sales', cs: 'mb-coll' });
  await sub('mb-b', 'DAQQI');
  await pool.query("INSERT INTO branches (id, tenant_id, branch_key, slug, label, branch_type, is_active, internal_only) VALUES ('mb-br-1', ?, 'DAQQI', 'daqqi', 'الدقي', 'physical', 1, 0)", [T]);
  await lead('mb-l1', 'ONLINE_EGYPT', 'mb-sales'); await lead('mb-l2', 'ONLINE_EGYPT', 'mb-sales'); await lead('mb-l3', 'DAQQI', 'mb-dok');
  await pay('mb-p1', 'mb-a', 'ONLINE_EGYPT', 1000);
  await pay('mb-p2', 'mb-a', 'ONLINE_EGYPT', 500, { installment: 1 });
  await pay('mb-p3', 'mb-b', 'DAQQI', 2000, { staffId: 'mb-dok' });
  await pay('mb-p4', 'mb-b', 'DAQQI', 300, { type: 'CERTIFICATE', staffId: 'mb-dok' });
  for (let i = 0; i < 3; i += 1) await comm('CALL', 'mb-sales');
  await comm('WHATSAPP', 'mb-coll', 'mb-a');
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('«الشركة كلها»: every person of every department, grouped, with their own leads, contacts, bookings, instalments and collection', { skip }, async () => {
  const company = await hub.buildSection('company', { tenantId: T, query: QUERY });
  const group = key => company.groups.find(g => g.key === key);
  assert.deepEqual(company.groups.map(g => g.key), ['sales', 'collection', 'support', 'dokki']);
  assert.ok(company.groups.every(g => /[؀-ۿ]/.test(g.label)), 'departments are named in Arabic');

  const rep = group('sales').people[0];
  assert.deepEqual([rep.name, rep.leadsReceived, rep.contacts, rep.bookings, rep.installments, rep.collectedEgp], ['سيلز', 2, 3, 1, 1, 1500]);

  const officer = group('collection').people[0];
  assert.equal(officer.collectedEgp, 1500, 'the money of the clients the officer is responsible for');
  assert.equal(officer.installments, 1);
  assert.equal(officer.contacts, 1);

  const manager = group('dokki').people[0];
  assert.deepEqual([manager.name, manager.leadsReceived, manager.bookings, manager.collectedEgp], ['مدير الدقي', 1, 1, 2300]);

  const agent = group('support').people[0];
  assert.equal(agent.name, 'دعم');
  assert.equal(agent.bookings, null, 'a figure the department does not have is «—», not a zero');
  // 4 Dec 2026, «13 + 16 + 3 ≠ 18»: a booking is the seller's; the officer who recorded a payment booked nothing, and a client with no seller of the team is a line of its own.
  assert.equal(officer.bookings, null);
  const sales = await hub.buildSection('sales', { tenantId: T, query: QUERY });
  assert.equal(group('sales').totals.bookings, sales.bookings.total, 'the sales group adds up to the headline «حجوزات جديدة»');
  const loose = group('sales').people.at(-1);
  assert.deepEqual([loose.id, loose.bookings], ['unattributed', 1], 'the Dokki booking with no seller, listed last');
  assert.equal(group('sales').totals.collectedEgp, 1500 + loose.collectedEgp);
});

test('«تفاصيل الفروع»: Online and Dokki apart — sales, collection, rotation, certificates — and a branch switched off is not offered', { skip }, async () => {
  const board = await hub.buildSection('branches', { tenantId: T, query: QUERY });
  assert.deepEqual(board.departments.map(d => d.key), ['online', 'dokki'], 'Tagamoa has no active row, so it is not shown');
  const online = board.departments.find(d => d.key === 'online');
  const dokki = board.departments.find(d => d.key === 'dokki');
  assert.deepEqual([online.label, dokki.label], ['الأونلاين', 'الدقي']);

  assert.equal(online.sales.revenue, 1500);
  assert.equal(online.sales.bookings, 1);
  assert.equal(online.sales.leads, 2);
  assert.equal(online.sales.conversionRate, 0);
  assert.equal(dokki.sales.revenue, 2000, 'course money only: the certificate is counted by itself');
  assert.equal(dokki.sales.leads, 1);
  assert.deepEqual([dokki.certificates.count, dokki.certificates.amount], [1, 300]);
  assert.deepEqual([online.certificates.count, online.certificates.amount], [0, 0]);
  for (const department of [online, dokki]) {
    assert.ok('rate' in department.collection.due && 'egp' in department.collection.overdue, 'the collection block of the page');
    assert.ok(typeof department.rotation.ratePercent === 'number');
  }
});
