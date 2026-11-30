'use strict';
/**
 * 1 Dec 2026: the accounts may open a refund request and record income, and could pick no client for either (GET /api/staff/subscribers asks view_subscribers). They
 * get the id, the code, the name and the branch of whom they type, inside their own finance scope; every other door stays as it was.
 * Real app and MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');
const T = 'tenant-client-picker-it';
let pool; let app;
const pick = (session, query) => app.call('GET', `/api/staff/client-picker?${new URLSearchParams(query)}`, { session });
const sign = (id, role, extra = {}) => signInStaff(pool, app, { tenantId: T, id: `st-cp-${id}`, role, ...extra });

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, client_code, name, phone, email, national_id, branch, branch_id, is_active, created_at) VALUES
      ('sub-cp-d', ?, 'CP-1', 'منى الدقي', '1055500001', 'cp1@example.test', '29001010000001', 'DAQQI', 'branch-daqqi', 1, NOW()),
      ('sub-cp-o', ?, 'CP-2', 'منى أونلاين', '1055500002', 'cp2@example.test', NULL, 'ONLINE_EGYPT', 'branch-online-egypt', 1, NOW())`, [T, T]);
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, currency, payment_type, date, status, branch, branch_id) VALUES
      ('pay-cp-d', ?, 'sub-cp-d', 500, 'EGP', 'OTHER', '2026-11-20', 'paid', 'DAQQI', 'branch-daqqi'), ('pay-cp-o', ?, 'sub-cp-o', 700, 'EGP', 'OTHER', '2026-11-20', 'paid', 'ONLINE_EGYPT', 'branch-online-egypt')`, [T, T]);
  app = await startApp(pool);
});
after(async () => { if (!ENABLED) return; if (app) await app.close(); await pool.end().catch(() => {}); });

test('the accounts find a client by name, number, code or id, read four fields of them, and open a refund for them', { skip }, async () => {
  const accounts = await sign('acc', 'ACCOUNTANT');
  assert.equal((await app.call('GET', '/api/staff/subscribers?limit=1', { session: accounts })).status, 403, 'the clients\' files stay shut to them');
  const found = await pick(accounts, { q: 'منى' });
  assert.equal(found.status, 200, found.text);
  assert.deepEqual(found.body.map(row => row.id).sort(), ['sub-cp-d', 'sub-cp-o']);
  for (const row of found.body) assert.deepEqual(Object.keys(row).sort(), ['branch', 'clientCode', 'id', 'name'], 'no phone, no id number, no money');
  for (const query of [{ q: '1055500001' }, { q: 'CP-1' }, { id: 'sub-cp-d' }, { q: 'منى', branch: 'DAQQI' }]) assert.deepEqual((await pick(accounts, query)).body.map(row => row.id), ['sub-cp-d'], JSON.stringify(query));
  for (const query of [{}, { q: ' ' }, { q: 'م' }, { q: '%%' }]) assert.deepEqual((await pick(accounts, query)).body, [], `not a list: ${JSON.stringify(query)}`);
  assert.equal((await app.call('GET', '/api/admin/clients/sub-cp-d/money', { session: accounts })).status, 200, 'what the form then asks about them is theirs already');
  const payments = await app.call('GET', '/api/admin/payments?subscriberId=sub-cp-d&status=paid', { session: accounts });
  assert.deepEqual(payments.body.map(row => row.id), ['pay-cp-d']);
  const refund = await app.call('POST', '/api/admin/refund-requests/by-admin', { session: accounts, body: { subscriber_id: 'sub-cp-d', payment_id: 'pay-cp-d', amount: 100, currency: 'EGP', reason: 'اختبار' } });
  assert.equal(refund.status, 200, refund.text);
});

test('the finance scope holds: a branch\'s accounts pick from their branch only', { skip }, async () => {
  const dokki = await sign('acc-d', 'ACCOUNTANT', { branchId: 'branch-daqqi', dataScope: 'branch:DAQQI' });
  assert.deepEqual((await pick(dokki, { q: 'منى' })).body.map(row => row.id), ['sub-cp-d']);
  assert.deepEqual((await pick(dokki, { id: 'sub-cp-o' })).body, []);
  assert.deepEqual((await app.call('GET', '/api/admin/payments?subscriberId=sub-cp-o', { session: dokki })).body, []);
});

test('who may record neither a refund nor a payment is refused', { skip }, async () => {
  for (const [id, role, permissions] of [['hr', 'HR', null], ['tr', 'TRAINER', null], ['mk', 'MARKETING_MANAGER', null], ['grid', 'ACCOUNTANT', ['view_dashboard', 'view_financial']]]) {
    const session = await sign(id, role, { permissions });
    assert.equal((await pick(session, { q: 'منى' })).status, 403, id);
  }
  assert.equal((await pick(null, { q: 'منى' })).status, 401);
});
