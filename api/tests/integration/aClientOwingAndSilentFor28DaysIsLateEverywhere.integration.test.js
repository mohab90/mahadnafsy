'use strict';
/**
 * 4 Dec 2026, the evaluation: «المتأخرين صفر في كل مكان». Instalment plans are almost unused, so the 28-day rule is read from what clients owe: an online client who
 * owes something and has paid nothing for more than 28 days is late — on the management page's late list and its collection card, in the daily alert to the
 * collection officer and management, and on the online team's board. The same reading as the 40-day list (lib/unpaidClients.js). Real MariaDB.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-late-owing-it';
let pool;

async function clean() {
  for (const t of ['notifications', 'payments', 'enrollments', 'client_item_money', 'subscribers', 'courses', 'staff']) await pool.query(`DELETE FROM ${t} WHERE tenant_id=?`, [T]).catch(() => {});
}
const daysAgo = n => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query("INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at) VALUES ('lo-col', ?, 'منى التحصيل', 'loc@x.test', '1017780101', 'COLLECTION', 1, '2025-01-01')", [T]);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('lo-course', ?, 'دبلومة', '', '', '', '', 'GENERAL', 'RECORDED', 6000)", [T]);
  const sub = (id, branch, officer) => [id, T, id.toUpperCase(), `عميل ${id}`, `10177803${id.slice(-2)}`, branch, 1, officer, officer ? 'منى التحصيل' : null, daysAgo(300)];
  await pool.query('INSERT INTO subscribers (id, tenant_id, client_code, name, phone, branch, is_active, assigned_cs_id, assigned_cs_name, created_at) VALUES ?',
    [[sub('lo-s01', 'ONLINE_EGYPT', 'lo-col'), sub('lo-s02', 'ONLINE_EGYPT', 'lo-col'), sub('lo-s03', 'ONLINE_EGYPT', 'lo-col'), sub('lo-s04', 'DAQQI', 'lo-col'), sub('lo-s05', 'ONLINE_SAUDI', null), sub('lo-s06', 'ONLINE_EGYPT', 'lo-gone')]]);
  const pay = (id, subId, amount, day) => [id, T, subId, amount, amount, 'EGP', 'COURSE', 'CASH', 'paid', day, 'lo-course', 6000];
  await pool.query('INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, payment_type, payment_method, status, date, course_id, course_expected) VALUES ?',
    [[pay('lo-p1', 'lo-s01', 1000, daysAgo(40)),   // owes 5000, silent 40 days: late by 12
      pay('lo-p2', 'lo-s02', 1000, daysAgo(10)),   // paid lately: not late
      pay('lo-p3', 'lo-s03', 6000, daysAgo(120)),  // paid in full: not late
      pay('lo-p4', 'lo-s04', 1000, daysAgo(90)),   // Dokki: its own late list
      pay('lo-p5', 'lo-s05', 2000, daysAgo(100)),  // owes 4000, silent 100 days, nobody collects
      pay('lo-p6', 'lo-s06', 6000, daysAgo(5))]]);  // paid in full, filed on an officer who left
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('the late list: online clients owing and silent for more than 28 days, the longest silent first, with what they owe and who collects', { skip }, async () => {
  const hub = require('../../lib/managementHub');
  const section = await hub.buildSection('late', { tenantId: T, query: { range: 'month' } });
  assert.equal(section.count, 2);
  assert.deepEqual(section.rows.map(row => row.subscriberId), ['lo-s05', 'lo-s01']);
  const [silent, owing] = section.rows;
  assert.deepEqual([silent.amount, silent.ownerName, silent.daysLate >= 71], [4000, null, true]);
  assert.deepEqual([owing.amount, owing.ownerName, owing.lastPaymentDate], [5000, 'منى التحصيل', daysAgo(40)]);
  assert.ok(owing.daysLate >= 11 && owing.daysLate <= 13);
  assert.equal(section.withoutOwner, 1);
  assert.deepEqual(section.byCurrency, { EGP: 9000 });
});

test('the collection card counts the same clients, banded by how long they have been silent', { skip }, async () => {
  const hub = require('../../lib/managementHub');
  const section = await hub.buildSection('collection', { tenantId: T, query: { range: 'month' } });
  assert.deepEqual([section.overdue.clients, section.overdue.egp], [2, 9000]);
  assert.deepEqual(section.aging.map(band => band.count), [1, 0, 1, 0], '40 days in 29–60, 100 days in 3–6 months');
  assert.deepEqual(section.topLate.map(row => row.id), ['lo-s01', 'lo-s05'], 'who owes most first');
});

test('the officer and management are told once a day, with the count refreshed rather than repeated', { skip }, async () => {
  const alert = require('../../lib/installmentLateAlert');
  assert.equal(await alert.alertLateInstalments(pool, { tenantId: T }), 2);
  await alert.alertLateInstalments(pool, { tenantId: T });
  const [rows] = await pool.query('SELECT recipient_staff_id, message FROM notifications WHERE tenant_id=? AND type=?', [T, alert.TYPE]);
  assert.equal(rows.length, 2, 'one for the officer, one for management — not one per run');
  assert.match(rows.find(row => row.recipient_staff_id === 'lo-col').message, /^1 عميل من عملائك/);
  const management = rows.find(row => row.recipient_staff_id === null).message;
  assert.match(management, /^2 عميل أونلاين عليهم فلوس ومدفعوش من أكتر من 28 يوم \(9,000 جنيه\)/);
  assert.match(management, /1 منهم من غير مسؤول تحصيل/);
});

// 6 Dec 2026 (L1): the hub said 2,555 late, the online team's board 1,632 (its officers only) and «مركز الأونلاين» about 0 (unpaid instalments) — one figure now.
test('the online team board and «مركز الأونلاين» show the late list\'s own figure, each officer\'s part of it', { skip }, async () => {
  const today = new Date(Date.now() + 2 * 3600000).toISOString().slice(0, 10);
  const { buildTeamHub } = require('../../lib/teamHub');
  const board = await buildTeamHub('online', { tenantId: T, from: `${today.slice(0, 7)}-01`, to: today, today });
  const card = board.kpis.find(k => k.key === 'overdue');
  assert.equal(card.value, 9000, 'the whole list, the client nobody collects from too');
  assert.match(card.sub, /^2 عميل .* \(منهم 1 من غير مسئول تحصيل في الفريق\)$/);
  // L20: «عملاء الفريق» and the ones of them who paid lately count the same clients — the team's (the officer who left is not on the team).
  const clients = board.kpis.find(k => k.key === 'clients');
  assert.equal(clients.value, 3);
  assert.equal(clients.sub, 'منهم 2 دفعوا في آخر 90 يوم');
  const router = require('../../routes/admin/stafflists');
  const handler = router.stack.find(layer => layer.route?.path === '/api/admin/online-team-summary' && layer.route.methods.get).route.stack.at(-1).handle;
  const res = { body: null, json(value) { this.body = value; return this; }, status() { return this; } };
  await handler({ tenantId: T, query: { range: 'month' } }, res);
  assert.deepEqual([res.body.overdue.count, res.body.overdue.byCurrency.EGP], [2, 9000]);
  assert.deepEqual([res.body.staff['lo-col'].overdueCount, res.body.staff['lo-col'].overdueByCurrency.EGP], [1, 5000]);
  assert.deepEqual(res.body.team.collection, [{ id: 'lo-col', name: 'منى التحصيل' }], 'the team comes named from the server');
});
