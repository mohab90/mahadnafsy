'use strict';
/**
 * 24 Nov 2026, the owner: (a) every refund that pays money out names the registered box it leaves from — required, the box goes down, a disbursement number; (b) the
 * sales rep who booked the client is told, and the refund comes off their target in the month it is paid out (the month the payment came in keeps its figure).
 * PUT /api/admin/finance/refunds/:id on real MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-refundbox-it';
const ROUTE = '/api/admin/finance/refunds/:id';
const IN_BOX = 'خزنة الدقي - كاش';
const OUT_BOX = 'انستا باي';
const ACCOUNTS = { id: 'st-rb-acc', name: 'الحسابات', role: 'admin', data_scope: 'all' };
let pool; let router; let currentBalances; let buildStaffTargetBoard; let cairoToday;

async function clean() {
  await pool.query('DELETE FROM journal_entry_lines WHERE entry_id IN (SELECT id FROM journal_entries WHERE tenant_id=?)', [T]).catch(() => {});
  for (const table of ['journal_entries', 'financial_audit_log', 'refunds', 'refund_requests', 'notifications', 'activity_logs', 'client_events', 'receipt_counters', 'payments', 'subscribers', 'staff', 'tenant_settings']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  }
}

async function decide(id, body) {
  const layer = router.stack.find(item => item.route?.path === ROUTE && item.route.methods.put);
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; }, set() { return this; } };
  const req = { params: { id }, body, query: {}, headers: {}, tenantId: T, user: { uid: 'u', email: 'acc@example.test' }, staffRecord: ACCOUNTS, isSuperAdmin: true, ip: '1', get: () => undefined };
  const handlers = layer.route.stack.map(entry => entry.handle).filter(fn => !['requireAuth', 'requireAdminOrStaff'].includes(fn.name));
  await handlers[handlers.length - 1](req, res, () => {});
  return res;
}

const lastMonthDay = () => { const d = new Date(`${cairoToday().slice(0, 7)}-01T00:00:00Z`); d.setUTCDate(d.getUTCDate() - 10); return d.toISOString().slice(0, 10); };
const repRevenue = async month => (await buildStaffTargetBoard(T, { month, onlyStaffId: 'st-rb-rep' }, pool)).rows?.[0]?.extras?.revenue;
const boxBalance = async box => [...(await currentBalances(pool, { tenantId: T }))].find(([key]) => key.startsWith(`${box}|`))?.[1].balance ?? 0;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  router = require('../../routes/finance/refunds');
  ({ currentBalances } = require('../../lib/boxBalances'));
  ({ buildStaffTargetBoard } = require('../../lib/staffTargetBoard'));
  ({ cairoToday } = require('../../lib/dates'));
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  const { setTenantSetting } = require('../../lib/tenantSettings');
  await setTenantSetting('content', { 'finance.payment_methods': `${IN_BOX}||${OUT_BOX}` }, { tenantId: T, db: pool });
  await pool.query("INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at, monthly_target, monthly_target_type) VALUES ('st-rb-rep', ?, 'سيلز التجربة', 'rep-rb@example.test', '1033000009', 'SALES', 1, '2025-01-01', 10000, 'egp')", [T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id, assigned_sales_id) VALUES ('sub-rb-1', ?, 'عميلة الاسترداد', '1033000001', 'ONLINE_EGYPT', 'branch-online-egypt', 'st-rb-rep')", [T]);
  // Booked LAST month by the rep, into the Dokki cash box.
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, status, payment_type, payment_method, date, branch_id, staff_id, created_at)
     VALUES ('pay-rb-1', ?, 'sub-rb-1', 1000, 1000, 'EGP', 'paid', 'COURSE', ?, ?, 'branch-online-egypt', 'st-rb-rep', NOW())`, [T, IN_BOX, lastMonthDay()]);
  await pool.query(
    `INSERT INTO refund_requests (id, tenant_id, subscriber_id, payment_id, amount, currency, status, branch_id)
     VALUES ('rr-rb-1', ?, 'sub-rb-1', 'pay-rb-1', 1000, 'EGP', 'PENDING', 'branch-online-egypt')`, [T]);
});
after(async () => { if (!ENABLED) return; await clean(); await pool.end(); });

test('an approval without a box, or with a box that is not registered, is refused and moves no money', { skip }, async () => {
  const none = await decide('rr-rb-1', { status: 'APPROVED' });
  assert.equal(none.statusCode, 400);
  assert.equal(none.body.code, 'REFUND_BOX_REQUIRED');
  const stranger = await decide('rr-rb-1', { status: 'APPROVED', box: 'ويسترن يونيون' });
  assert.equal(stranger.statusCode, 400, JSON.stringify(stranger.body));
  // S10 (6 Dec 2026): with no list of boxes at all, any typed name passed and the money left a box nobody keeps — only a box holding money now.
  const { setTenantSetting } = require('../../lib/tenantSettings');
  await setTenantSetting('content', { 'finance.payment_methods': '' }, { tenantId: T, db: pool });
  const noList = await decide('rr-rb-1', { status: 'APPROVED', box: 'أي خزنة' });
  await setTenantSetting('content', { 'finance.payment_methods': `${IN_BOX}||${OUT_BOX}` }, { tenantId: T, db: pool });
  assert.equal(noList.statusCode, 400, JSON.stringify(noList.body));
  assert.equal(noList.body.code, 'BOX_NOT_KNOWN');
  const [[{ n }]] = await pool.query("SELECT COUNT(*) AS n FROM payments WHERE tenant_id=? AND amount<0", [T]);
  assert.equal(Number(n), 0);
});

test('the whole refund leaves the named box with a disbursement number, comes off the rep in THIS month, and the rep is told', { skip }, async () => {
  const month = cairoToday().slice(0, 7);
  const lastMonth = lastMonthDay().slice(0, 7);
  assert.equal(await repRevenue(lastMonth), 1000);
  assert.equal(await boxBalance(IN_BOX), 1000);

  const res = await decide('rr-rb-1', { status: 'APPROVED', box: OUT_BOX, force: true, forceReason: 'خزنة الصرف فاضية في الاختبار' });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));

  const [[row]] = await pool.query("SELECT amount, amount_egp, payment_method, staff_id, disbursement_no, date FROM payments WHERE tenant_id=? AND amount<0", [T]);
  assert.equal(Number(row.amount), -1000);
  assert.equal(row.payment_method, OUT_BOX, 'out of the box the decision named');
  assert.equal(row.staff_id, 'st-rb-rep', 'on the rep who booked it');
  assert.ok(Number(row.disbursement_no) > 0, 'a disbursement receipt number');
  const [[original]] = await pool.query("SELECT status FROM payments WHERE id='pay-rb-1'");
  assert.equal(original.status, 'paid', 'the money that came in last month stays where it came in');

  assert.equal(await boxBalance(OUT_BOX), -1000, 'the named box goes down');
  assert.equal(await boxBalance(IN_BOX), 1000, 'the box the payment came into is untouched');
  assert.equal(await repRevenue(lastMonth), 1000, 'last month keeps its figure');
  assert.equal(await repRevenue(month), -1000, 'the refund comes off the rep this month');

  const [[note]] = await pool.query("SELECT recipient_staff_id, title FROM notifications WHERE tenant_id=? AND type='refund' ORDER BY created_at DESC LIMIT 1", [T]);
  assert.equal(note?.recipient_staff_id, 'st-rb-rep');
  const [[request]] = await pool.query("SELECT status, refund_method FROM refund_requests WHERE id='rr-rb-1'");
  assert.deepEqual([request.status, request.refund_method], ['APPROVED', OUT_BOX]);
});
