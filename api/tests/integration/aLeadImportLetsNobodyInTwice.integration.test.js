'use strict';
/**
 * 13 Dec 2026, the owner: no lead twice by phone or email. The admin's lead import (CSV / Excel) told repeats apart
 * by the number on visible leads and on the client's first number only, and kept the number as typed. A person whose
 * lead is archived, who is a client under their second number, or whose lead has their email but no number came in
 * again; and the number kept as typed (01…) was another spelling of the same person for every later check.
 * Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-leadimport-it';
let pool; let app; let admin;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-li-admin', role: 'ADMIN', name: 'المدير' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('an archived lead, a client\'s second number and a lead\'s email are all somebody already there', { skip }, async () => {
  await pool.query("INSERT INTO leads (id, tenant_id, name, email, phone, source, status, branch, hidden, created_at) VALUES ('lead-li-1', ?, 'مؤرشف', '', '1012349201', 'facebook', 'lost', 'ONLINE_EGYPT', 1, NOW())", [T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, client_code, name, phone, phone2, branch) VALUES ('sub-li-2', ?, 'C9202', 'عميلة', '1099999202', '01012349202', 'ONLINE_EGYPT')", [T]);
  await pool.query("INSERT INTO leads (id, tenant_id, name, email, phone, source, status, branch, hidden, created_at) VALUES ('lead-li-3', ?, 'بالإيميل', 'dup.li@example.test', NULL, 'facebook', 'new', 'ONLINE_EGYPT', 0, NOW())", [T]);
  const res = await app.call('POST', '/api/admin/leads/import', { session: admin, body: { leads: [
    { name: 'مؤرشف تاني', phone: '01012349201' },
    { name: 'عميلة تاني', phone: '+201012349202' },
    { name: 'بالإيميل تاني', email: 'Dup.LI@example.test' },
    { name: 'جديد', phone: '01012349203' },
  ] } });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.imported, 1, JSON.stringify(res.body));
  assert.equal(res.body.skipped, 3, JSON.stringify(res.body));
  const [rows] = await pool.query("SELECT phone FROM leads WHERE tenant_id=? AND name='جديد'", [T]);
  assert.deepEqual(rows.map(r => r.phone), ['1012349203'], 'kept in the one shape every lead has');
});
