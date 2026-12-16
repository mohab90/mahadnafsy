'use strict';
/** QA 55: the site's lead form answers the same whether or not the number is a client's, and one network cannot fill it without end. Real app and
 *  MariaDB. Only with DB_*. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
process.env.LEAD_FORM_RATE_LIMIT_PER_HOUR = '4';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-lead-flood-it';
let pool; let app;
const send = (phone, name = 'زائرة') => app.call('POST', '/api/leads-public', { body: { name, phone, source: 'flood-it' }, tenantId: T });

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  const http = require('./support/http');
  await http.ensureTenant(pool, T);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id, is_active, created_at) VALUES ('sub-flood', ?, 'عميلة قديمة', '01066699771', 'ONLINE_EGYPT', 'branch-online-egypt', 1, NOW())", [T]);
  app = await http.startApp(pool);
});
after(async () => { if (ENABLED) { await app?.close(); await pool.end().catch(() => {}); } });

test('a client\'s number and a new one get the same answer', { skip }, async () => {
  const client = await send('01066699771');
  const fresh = await send('01066699772');
  assert.equal(client.status, 200, client.text);
  assert.equal(fresh.status, 200, fresh.text);
  assert.deepEqual(client.body, fresh.body);
  assert.deepEqual(client.body, { ok: true });
});

test('past the hour\'s allowance one network is refused, in Arabic', { skip }, async () => {
  await send('01066699773');
  await send('01066699774');
  const refused = await send('01066699775');
  assert.equal(refused.status, 429, refused.text);
  assert.equal(refused.body.code, 'RATE_LIMITED');
  const [[{ n }]] = await pool.query("SELECT COUNT(*) AS n FROM leads WHERE tenant_id=? AND source='flood-it'", [T]);
  assert.equal(Number(n), 3, 'the refused one filed nothing');
});
