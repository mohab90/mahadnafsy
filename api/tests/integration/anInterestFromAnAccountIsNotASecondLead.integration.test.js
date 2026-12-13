'use strict';
/**
 * 13 Dec 2026, the owner: no lead twice by phone or email. «تسجيل اهتمام» from a signed-in account made its own lead,
 * keyed on the account, and met an existing lead only when the number was stored in the very same spelling: the
 * person's lead under their email, or under their number written another way, got a twin. Now the lead the contact
 * details already name is the lead, and nothing of it is rewritten (anyone can type a number).
 * Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInCustomer } = require('./support/http');

// Customer routes are served on the institute's own tenant (as in aClientIsOnePersonEverywhere).
const T = 'tenant-default';
let pool; let app;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  app = await startApp(pool);
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

const leadCount = async () => Number((await pool.query('SELECT COUNT(*) AS n FROM leads WHERE tenant_id=?', [T]))[0][0].n);

test('the lead under the account\'s email is the lead', { skip }, async () => {
  await pool.query("INSERT INTO leads (id, tenant_id, name, email, phone, source, status, branch, hidden, created_at) VALUES ('lead-in-1', ?, 'منى', 'mona.in@example.test', NULL, 'facebook', 'interested', 'ONLINE_EGYPT', 0, NOW())", [T]);
  const session = await signInCustomer(pool, app, { tenantId: T, id: 'sub-in-1', email: 'mona.in@example.test', phone: '01077711001' });
  const leads = await leadCount();
  const res = await app.call('POST', '/api/me/register-interest', { session, body: { name: 'منى', phone: '01077711001', source: 'x' } });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.leadId, 'lead-in-1');
  assert.equal(await leadCount(), leads, 'no second lead');
});

test('the lead under the same number in another spelling is the lead, and is not rewritten', { skip }, async () => {
  await pool.query("INSERT INTO leads (id, tenant_id, name, email, phone, source, status, branch, hidden, created_at) VALUES ('lead-in-2', ?, 'سارة', '', '00201077711002', 'facebook', 'interested', 'ONLINE_EGYPT', 0, NOW())", [T]);
  const session = await signInCustomer(pool, app, { tenantId: T, id: 'sub-in-2', email: 'other.in@example.test', phone: '01077711002' });
  const leads = await leadCount();
  const res = await app.call('POST', '/api/me/register-interest', { session, body: { name: 'اسم تاني', phone: '01077711002', source: 'x' } });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.leadId, 'lead-in-2');
  assert.equal(await leadCount(), leads, 'no second lead');
  const [[lead]] = await pool.query("SELECT name FROM leads WHERE id='lead-in-2'");
  assert.equal(lead.name, 'سارة');
});

test('someone with no lead still gets one', { skip }, async () => {
  const session = await signInCustomer(pool, app, { tenantId: T, id: 'sub-in-3', email: 'new.in@example.test', phone: '01077711003' });
  const leads = await leadCount();
  const res = await app.call('POST', '/api/me/register-interest', { session, body: { name: 'جديد', phone: '01077711003', source: 'x' } });
  assert.equal(res.status, 200, res.text);
  assert.equal(await leadCount(), leads + 1);
});
