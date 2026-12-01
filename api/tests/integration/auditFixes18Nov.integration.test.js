'use strict';
/**
 * 18 Nov 2026 (audit fixes): the screens stopped downloading «the 500 newest» clients and leads, so what they showed has to come from
 * the server over every row:
 *   - قاعدة العملاء says which counts the account may see (customer service saw «محتملون 0 / تسجيلات الموقع 0» on a day of sign-ups);
 *   - «مركز المبيعات» → «المتابعات» lists each rep's open leads from the server, from a day (?createdFrom=);
 *   - a staff profile's figures (GET /admin/hr/staff/:id/activity) count every lead and client the employee holds, past the first 500.
 * Runs only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-audit-18nov-it';
const REP = 'st-audit-rep';
let pool;

async function clean() {
  for (const table of ['payment_proofs', 'communications', 'payments', 'subscribers', 'leads', 'users', 'staff']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
}
const call = async (routerPath, path, { query = {}, params = {}, staffRecord = null, isSuperAdmin = true } = {}) => {
  const router = require(routerPath);
  const layer = router.stack.find(l => l.route?.path === path);
  assert.ok(layer, `no route ${path}`);
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await layer.route.stack.at(-1).handle({ params, query, body: {}, headers: {}, tenantId: T, user: { uid: 'admin' }, staffRecord, isSuperAdmin, ip: '1', get: () => undefined }, res);
  return res;
};

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await clean();
  await pool.query("INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at, commission_rate) VALUES (?, ?, 'مندوب الاختبار', 'rep@audit.t', '01000000000', 'sales', 1, '2025-01-01', 10)", [REP, T]);
  // 700 leads for the rep (more than the 500 a browser page held): 650 from last year, 50 from today, the last 20 converted.
  const leads = [];
  const recent = new Date(Date.now() - 60 * 1000);
  for (let i = 0; i < 700; i += 1) {
    leads.push([`ld-a-${i}`, T, `ليد ${i}`, `1060${String(i).padStart(7, '0')}`, 'facebook', i >= 680 ? 'converted' : 'new', 'ONLINE_EGYPT', 0, REP,
      i < 650 ? new Date('2025-06-01T10:00:00Z') : recent]);
  }
  await pool.query('INSERT INTO leads (id, tenant_id, name, phone, source, status, branch, hidden, assigned_sales_id, created_at) VALUES ?', [leads]);
  // Three contacts on old leads, now.
  await pool.query(`INSERT INTO communications (id, tenant_id, lead_id, type, date, notes) VALUES
    ('cm-a-1', ?, 'ld-a-1', 'call', NOW(), 'اتصال'), ('cm-a-2', ?, 'ld-a-2', 'call', NOW(), 'اتصال'), ('cm-a-3', ?, 'ld-a-3', 'whatsapp', NOW(), 'رسالة')`, [T, T, T]);
  // A client of the rep: 1,000 + 500 paid, 300 refunded (not revenue).
  await pool.query("INSERT INTO subscribers (id, tenant_id, client_code, name, phone, branch, assigned_sales_id) VALUES ('cl-a', ?, 'A1', 'عميل المندوب', '10700000001', 'ONLINE_EGYPT', ?)", [T, REP]);
  await pool.query(`INSERT INTO payments (id, tenant_id, subscriber_id, staff_id, amount, currency, amount_egp, date, status) VALUES
    ('pa-a-1', ?, 'cl-a', 'st-audit-rep', 1000, 'EGP', 1000, NOW(), 'paid'), ('pa-a-2', ?, 'cl-a', 'st-audit-rep', 500, 'EGP', 500, '2025-06-02 10:00:00', 'paid'),
    ('pa-a-3', ?, 'cl-a', 'st-audit-rep', 300, 'EGP', 300, NOW(), 'refunded')`, [T, T, T]);
  await pool.query("INSERT INTO users (id, tenant_id, email, phone, password_hash, name, role, is_active) VALUES ('us-a', ?, 'reg@audit.t', NULL, 'x', 'مسجل', 'user', 1)", [T]);
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('the client database says which counts the account may see, instead of a zero', { skip }, async () => {
  const admin = await call('../../routes/misc/clientDbList', '/api/admin/client-db/summary');
  assert.deepEqual(admin.body.seen, { subscribers: true, leads: true, registrations: true });
  assert.equal(admin.body.registrations, 1);
  assert.equal(admin.body.leads, 680, 'every open lead is counted');
  // Customer service holds no lead permission: the leads and the site sign-ups are not theirs to count.
  const support = await call('../../routes/misc/clientDbList', '/api/admin/client-db/summary', {
    isSuperAdmin: false, staffRecord: { id: 'st-support', role: 'support', permissions: ['view_client_db', 'view_subscribers'] },
  });
  assert.equal(support.statusCode, 200);
  assert.equal(support.body.seen.leads, false);
  assert.equal(support.body.seen.registrations, false);
});

test("the sales hub's follow-ups list is the rep's open leads from the server, from a day", { skip }, async () => {
  const all = await call('../../routes/admin/leads', '/api/admin/leads/table', { query: { assigned: REP, pageSize: '30' } });
  assert.equal(all.body.total, 680, 'every open lead of the rep, not the 500 newest');
  assert.equal(all.body.rows.length, 30);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
  const fromToday = await call('../../routes/admin/leads', '/api/admin/leads/table', { query: { assigned: REP, pageSize: '30', createdFrom: today } });
  assert.equal(fromToday.body.total, 30, "today's 50 less the 20 converted");
  const ignored = await call('../../routes/admin/leads', '/api/admin/leads/table', { query: { assigned: REP, pageSize: '30', createdFrom: "2025-01-01' OR 1=1" } });
  assert.equal(ignored.body.total, 680, 'a malformed day is ignored');
});

test("a staff profile's figures count every lead and client the employee holds", { skip }, async () => {
  const { statusCode, body } = await call('../../routes/hr/staffprofile', '/api/admin/hr/staff/:id/activity', { params: { id: REP } });
  assert.equal(statusCode, 200);
  assert.equal(body.total, 700);
  assert.equal(body.today, 50);
  assert.equal(body.converted, 20);
  assert.equal(body.pending, 680);
  assert.equal(body.callsTotal, 3);
  assert.equal(body.callsToday, 3);
  assert.equal(body.revTotal, 1500, 'paid only: the refunded 300 is not revenue');
  assert.equal(body.bookingsTotal, 2);
  assert.equal(body.commission, 150);
  assert.equal(body.comms.length, 3);
  assert.equal(body.bookings[0].subName, 'عميل المندوب');
  const missing = await call('../../routes/hr/staffprofile', '/api/admin/hr/staff/:id/activity', { params: { id: 'nobody' } });
  assert.equal(missing.statusCode, 404);
});

test("a client's receipts are theirs from the server, and the counts are of every receipt", { skip }, async () => {
  // 600 receipts (past the 500 the list held): 550 approved, 50 pending; the oldest is cl-a's, the rest another client's.
  await pool.query("INSERT INTO subscribers (id, tenant_id, client_code, name, phone, branch) VALUES ('cl-b', ?, 'B1', 'عميل تاني', '10700000002', 'ONLINE_EGYPT')", [T]);
  const rows = [];
  for (let i = 0; i < 600; i += 1) {
    rows.push([`pp-a-${i}`, T, i === 0 ? 'cl-a' : 'cl-b', 'course', 100, 'EGP', 'instapay', i < 550 ? 'APPROVED' : 'PENDING',
      new Date(Date.UTC(2026, 0, 1) + i * 3600 * 1000), 'standard', 0, 'branch-online']);
  }
  await pool.query(`INSERT INTO payment_proofs (id, tenant_id, subscriber_id, item_type, amount, currency, payment_method, status, submitted_at, risk_level, second_review_required, branch_id) VALUES ?`, [rows]);
  try {
    const counts = await call('../../routes/payment-proofs', '/api/admin/payment-proofs', { query: { countOnly: '1' } });
    assert.deepEqual(counts.body.byStatus, { APPROVED: 550, PENDING: 50 });
    const own = await call('../../routes/payment-proofs', '/api/admin/payment-proofs', { query: { subscriber_id: 'cl-a' } });
    assert.equal(own.body.length, 1, 'the oldest receipt of the client, which the newest 500 left out');
    const first = await call('../../routes/payment-proofs', '/api/admin/payment-proofs', { query: { limit: '200' } });
    assert.equal(first.body.length, 200);
    assert.ok(first.body.slice(0, 50).every(row => row.status === 'PENDING'), 'the open ones first');
    const last = await call('../../routes/payment-proofs', '/api/admin/payment-proofs', { query: { limit: '200', offset: '400' } });
    assert.equal(last.body.length, 200, 'the rest a page at a time');
  } finally {
    await pool.query('DELETE FROM payment_proofs WHERE tenant_id=?', [T]);
  }
});
