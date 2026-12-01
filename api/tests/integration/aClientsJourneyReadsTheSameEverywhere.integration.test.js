'use strict';
/**
 * 2 Dec 2026, the owner: «رحلة العميل تبقى مظبوطة 100% … مدفوعاته وشهاداته وكل شئ مترابط». One person from a lead to a client: booked, paid in parts, a certificate paid and
 * corrected, part of the money refunded, the course transferred, the owner and the branch changed. After each step the same figures are read from every screen that shows them.
 * Real MariaDB, over HTTP. Only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff } = require('./support/http');
const T = 'tenant-default';
let pool; let app; let admin; let S; let cert; let seq = 0;
const one = async (sql, params = []) => (await pool.query(sql, params))[0][0];
const rowsOf = body => (Array.isArray(body) ? body : body.rows || body.data || body.subscribers || []);
const call = async (method, url, body, expected = 200) => {
  const res = await app.call(method, url, { session: admin, ...(body ? { body } : {}) });
  assert.equal(res.status, expected, `${method} ${url} ${res.text}`);
  return res.body;
};
const get = url => call('GET', url);
const today = () => require('../../lib/dates').cairoToday();
const pay = payment => call('POST', '/api/admin/subscriber-payments', { subscriber_id: S, payment: { currency: 'EGP', paymentMethod: 'كاش', status: 'paid', date: today(), transactionId: `JR${++seq}`, ...payment } });
// The client's money as each screen answers it; the figures the test expects are typed, not computed from the same code.
async function screens() {
  const money = await get(`/api/admin/clients/${S}/money`);
  const code = (await one('SELECT client_code AS c FROM subscribers WHERE id=?', [S])).c;
  const file = (await get(`/api/staff/client/${code}`)).data;
  const list = rowsOf(await get('/api/staff/subscribers?paged=1&limit=100')).find(row => row.id === S);
  const live = status => status === 'paid' || status === 'refunded' || status === 'partially_refunded';
  const net = rows => Math.round(rows.filter(row => live(String(row.status || 'paid'))).reduce((sum, row) => sum + (row.status === 'refunded' ? 0 : Number(row.amount)), 0));
  const payments = rowsOf(await get('/api/admin/payments?limit=500')).filter(row => (row.subscriberId || row.subscriber_id) === S);
  const desk = rowsOf(await get('/api/admin/certificate-requests')).find(row => row.id === cert);
  const outstanding = rowsOf(await get('/api/admin/payments/outstanding')).find(row => row.id === S);
  const [[books]] = await pool.query("SELECT COALESCE(SUM(amount),0) AS n FROM payments WHERE tenant_id=? AND subscriber_id=? AND deleted_at IS NULL AND status='paid'", [T, S]);
  return { money, file, list, net: { payments: net(payments), file: net(file.paymentHistory), books: Number(books.n) }, desk, outstanding: Number(outstanding?.outstanding || 0) };
}
const course = (seen, item) => seen.money.items.find(row => row.item === item);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-jr', role: 'ADMIN' });
  await pool.query("INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at, branch_id) VALUES ('st-jr-a', ?, 'مندوبة أولى', 'a.jr@example.test', '1011150001', 'SALES', 1, '2025-01-01', 'branch-online-egypt'), ('st-jr-b', ?, 'مندوبة تانية', 'b.jr@example.test', '1011150002', 'SALES', 1, '2025-01-01', 'branch-online-egypt')", [T, T]);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('co-jr', ?, 'كورس الرحلة', '', '', '', '', 'GENERAL', 'RECORDED', 1000), ('co-jr-2', ?, 'الكورس التاني', '', '', '', '', 'GENERAL', 'RECORDED', 1500)", [T, T]);
  await pool.query("INSERT INTO leads (id, tenant_id, name, email, phone, source, status, branch, assigned_sales_id, assigned_sales_name, hidden, created_at) VALUES ('ld-jr', ?, 'ليلى سامي فؤاد', '', '1055500777', 'facebook', 'interested', 'ONLINE_EGYPT', 'st-jr-a', 'مندوبة أولى', 0, NOW())", [T]);
});
after(async () => { if (!ENABLED) return; if (app) await app.close(); await pool.end().catch(() => {}); });

test('the lead becomes the client, with their name, number, owner and source', { skip }, async () => {
  await call('POST', '/api/admin/leads/ld-jr/convert', { courseId: 'co-jr', accessMode: 'full' });
  const row = await one('SELECT id, name, phone, assigned_sales_id AS owner, lead_id AS lead FROM subscribers WHERE tenant_id=? AND lead_id=?', [T, 'ld-jr']);
  S = row.id;
  assert.deepEqual([row.name, row.phone.slice(-9), row.owner], ['ليلى سامي فؤاد', '055500777', 'st-jr-a']);
  assert.equal((await one("SELECT status AS s FROM leads WHERE id='ld-jr'")).s, 'converted');
});
test('paid in two parts: every screen has the same paid and the same left', { skip }, async () => {
  await pay({ paymentType: 'course', courseId: 'co-jr', amount: 400, courseExpected: 1000, bookingType: 'new_booking' });
  let seen = await screens();
  assert.deepEqual([course(seen, 'co-jr').paid, course(seen, 'co-jr').remaining, seen.outstanding], [400, 600, 600], JSON.stringify(seen.money.items));
  assert.deepEqual(seen.net, { payments: 400, file: 400, books: 400 });
  await pay({ paymentType: 'course', courseId: 'co-jr', amount: 350, bookingType: 'installment' });
  seen = await screens();
  assert.deepEqual([course(seen, 'co-jr').paid, course(seen, 'co-jr').remaining, seen.outstanding], [750, 250, 250]);
  assert.deepEqual(seen.net, { payments: 750, file: 750, books: 750 });
});
test('a certificate is paid: on its own line, at the desk and nowhere on the course', { skip }, async () => {
  await pay({ paymentType: 'certificate', courseId: 'co-jr', certType: 'AIN_SHAMS', amount: 500, courseExpected: 800, nameEn: 'Laila Samy Fouad', courseStartDate: '2026-09-01', courseEndDate: '2026-11-01', bookingType: 'new_booking' });
  cert = (await one('SELECT id FROM certificate_requests WHERE tenant_id=? AND subscriber_id=?', [T, S])).id;
  const seen = await screens();
  const line = seen.money.certificates.find(row => row.id === cert);
  assert.deepEqual([line.paid, line.remaining, Number(seen.desk.paid), Number(seen.desk.remaining), course(seen, 'co-jr').paid], [500, 300, 500, 300, 750], JSON.stringify([line, seen.desk]));
  assert.deepEqual(seen.net, { payments: 1250, file: 1250, books: 1250 });
});
test('a payment corrected is corrected everywhere', { skip }, async () => {
  const wrong = await one("SELECT id FROM payments WHERE tenant_id=? AND subscriber_id=? AND amount=350", [T, S]);
  await call('PATCH', `/api/admin/payments/${wrong.id}`, { amount: 300, reason: 'اتكتب غلط' });
  const seen = await screens();
  assert.deepEqual([course(seen, 'co-jr').paid, course(seen, 'co-jr').remaining], [700, 300]);
  assert.deepEqual(seen.net, { payments: 1200, file: 1200, books: 1200 });
});
test('part of the money refunded leaves every screen', { skip }, async () => {
  const paid = await one("SELECT id FROM payments WHERE tenant_id=? AND subscriber_id=? AND amount=400", [T, S]);
  await pool.query("INSERT INTO refund_requests (id, tenant_id, subscriber_id, payment_id, amount, currency, status, branch_id) VALUES ('rr-jr', ?, ?, ?, 100, 'EGP', 'PENDING', 'branch-online-egypt')", [T, S, paid.id]);
  await call('PUT', '/api/admin/finance/refunds/rr-jr', { status: 'APPROVED', amount: 100, refund_amount: 100, box: 'كاش', decision_note: 'جزء' });
  const seen = await screens();
  assert.deepEqual([course(seen, 'co-jr').paid, seen.money.certificates[0].paid], [600, 500], JSON.stringify(seen.money.items));
  assert.deepEqual(seen.net, { payments: 1100, file: 1100, books: 1100 });
});
test('the course transferred: the money, the list, the file and the certificate go with it', { skip }, async () => {
  await call('POST', `/api/admin/subscribers/${S}/course-transfer`, { item: 'co-jr', toItem: 'co-jr-2' });
  const seen = await screens();
  assert.equal(course(seen, 'co-jr'), undefined);
  assert.deepEqual([course(seen, 'co-jr-2').paid, seen.money.certificates[0].paid, Number(seen.desk.paid)], [600, 500, 500], JSON.stringify(seen.money.items));
  assert.deepEqual(seen.net, { payments: 1100, file: 1100, books: 1100 });
  const held = await one("SELECT GROUP_CONCAT(course_id) AS c FROM enrollments WHERE tenant_id=? AND subscriber_id=? AND status='active'", [T, S]);
  assert.equal(held.c, 'co-jr-2');
});
// The lead is the sale: who sold it and where. The targets and the conversion figures count it, so a client handed over or moved to another branch leaves it as it was.
test('the owner changed on the client is the owner in every list of clients; the sale stays its own', { skip }, async () => {
  await call('POST', '/api/admin/subscribers', { id: S, assignedSalesId: 'st-jr-b', assignedSalesName: 'مندوبة تانية', changedFields: ['assignedSalesId', 'assignedSalesName'] });
  const lead = await one("SELECT assigned_sales_id AS id, assigned_sales_name AS n FROM leads WHERE id='ld-jr'");
  const seen = await screens();
  assert.deepEqual([lead.id, lead.n, seen.list.assignedSalesId, seen.list.assignedSalesName], ['st-jr-a', 'مندوبة أولى', 'st-jr-b', 'مندوبة تانية'], JSON.stringify(lead));
});
test('the branch changed on the client is the branch everywhere', { skip }, async () => {
  await call('POST', '/api/admin/subscribers', { id: S, branch: 'DAQQI', changedFields: ['branch'] });
  const seen = await screens();
  const row = await one('SELECT branch, branch_id AS id FROM subscribers WHERE id=?', [S]);
  const everyone = rowsOf(await get('/api/admin/subscribers')).find(client => client.id === S);
  assert.deepEqual([row.branch, row.id, seen.file.branch, everyone.branch, seen.desk.branch], ['DAQQI', 'branch-daqqi', 'DAQQI', 'DAQQI', 'DAQQI']);
  assert.equal(seen.list, undefined, 'out of the online clients');
  assert.ok(rowsOf(await get('/api/staff/subscribers?paged=1&limit=100&branch=DAQQI')).some(client => client.id === S) || rowsOf(await get('/api/admin/client-db/page?branch=DAQQI')).some(client => client.id === S), 'in the list of Dokki');
});
