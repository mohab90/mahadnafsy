'use strict';
/**
 * 13 Dec 2026, the owner: one person, one record, linked across the system. A client whose old lead is converted, or
 * who holds the number as their second number, filled a site form: the words went onto the converted lead's notes —
 * a card nobody serving the client reads — or, under the second number, opened a new lead. Now a client on the number
 * (first or second) is the answer before any lead, and the words go on the client's history.
 * Real MariaDB. Only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-formclient2-it';
let pool; let capturePublicLead;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  ({ capturePublicLead } = require('../../lib/publicLead'));
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'Form client IT', 'suspended')", [T, T]);
});
after(async () => { if (!ENABLED) return; await pool.end().catch(() => {}); });

const historyOf = async id => (await pool.query("SELECT label FROM activity_logs WHERE tenant_id=? AND entity_id=? AND action='public_form_again'", [T, id]))[0];

test('a client whose lead is converted hears the form on their own history', { skip }, async () => {
  await pool.query("INSERT INTO leads (id, tenant_id, client_code, name, phone, source, status, branch, hidden, created_at) VALUES ('ld-fc2-1', ?, 'C9601', 'عميلة', '1066660001', 'site', 'converted', 'ONLINE_EGYPT', 0, NOW())", [T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, client_code, lead_id, name, phone, branch) VALUES ('sub-fc2-1', ?, 'C9601', 'ld-fc2-1', 'عميلة', '1066660001', 'ONLINE_EGYPT')", [T]);
  const result = await capturePublicLead({ tenantId: T, name: 'عميلة', phone: '01066660001', notes: 'عايزة أسأل عن الشهادة', source: 'site', branch: 'ONLINE_EGYPT' });
  assert.equal(result.clientId, 'sub-fc2-1');
  assert.equal((await historyOf('sub-fc2-1')).length, 1);
});

test('a client under their second number is not a new lead', { skip }, async () => {
  await pool.query("INSERT INTO subscribers (id, tenant_id, client_code, name, phone, phone2, branch) VALUES ('sub-fc2-2', ?, 'C9602', 'عميل', '1066669999', '1066660002', 'ONLINE_EGYPT')", [T]);
  const result = await capturePublicLead({ tenantId: T, name: 'عميل', phone: '01066660002', notes: 'سؤال', source: 'site', branch: 'ONLINE_EGYPT' });
  assert.equal(result.clientId, 'sub-fc2-2');
  const [[{ n }]] = await pool.query("SELECT COUNT(*) n FROM leads WHERE tenant_id=? AND phone LIKE '%066660002'", [T]);
  assert.equal(Number(n), 0);
});
