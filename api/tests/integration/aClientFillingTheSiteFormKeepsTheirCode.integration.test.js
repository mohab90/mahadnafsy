'use strict';
/**
 * 13 Dec 2026, the owner: «السيستم بيمنع تكرار اي عميل سواء ليد محتمل او عميل فعلي بيمنع تكرار تليفون او إيميل او كود عميل».
 * A client already on the books (imported from a sheet, added at the desk) who fills the site's form is not a stranger:
 * the lead it makes carries the client's own code, and a client whose lead is known adds to that lead. Before this, the
 * form looked at leads only, so the client got a second lead with a new code — the same person under two codes.
 * Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, ensureTenant } = require('./support/http');

const T = 'tenant-formclient-it';
let pool; let app;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

const leadsOn = async phone => (await pool.query('SELECT id, client_code FROM leads WHERE tenant_id=? AND phone LIKE ?', [T, `%${phone.slice(-9)}`]))[0];
const fill = phone => app.call('POST', '/api/registrations', {
  tenantId: T, headers: { 'cf-ipcountry': 'EG' }, body: { name: 'من الموقع', phone, source: 'site' },
});

test('a client with no lead who fills the form gets a lead under their own code', { skip }, async () => {
  await pool.query("INSERT INTO subscribers (id, tenant_id, client_code, name, phone, branch) VALUES ('sub-fc-1', ?, 'C9101', 'عميلة من الشيت', '01012349101', 'ONLINE_EGYPT')", [T]);
  const res = await fill('+201012349101');
  assert.equal(res.status, 200, res.text);
  const leads = await leadsOn('1012349101');
  assert.equal(leads.length, 1, 'one lead');
  assert.equal(leads[0].client_code, 'C9101', 'the client\'s own code, not a new one');
});

test('a client whose lead is known adds to that lead, even when the lead was kept under an older number', { skip }, async () => {
  await pool.query("INSERT INTO leads (id, tenant_id, client_code, name, email, phone, source, status, branch, hidden, created_at) VALUES ('lead-fc-2', ?, 'C9102', 'عميل', '', '1099999102', 'MANUAL', 'converted', 'ONLINE_EGYPT', 0, NOW())", [T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, client_code, lead_id, name, phone, branch) VALUES ('sub-fc-2', ?, 'C9102', 'lead-fc-2', 'عميل', '1012349102', 'ONLINE_EGYPT')", [T]);
  const res = await fill('01012349102');
  assert.equal(res.status, 200, res.text);
  assert.equal((await leadsOn('1012349102')).length, 0, 'no second lead for the same client');
  const [[lead]] = await pool.query("SELECT notes FROM leads WHERE id='lead-fc-2'");
  assert.match(String(lead.notes || ''), /نموذج الموقع/, 'the submission is on the client\'s own lead');
});

test('a number nobody holds still opens a new lead with a new code', { skip }, async () => {
  const res = await fill('01012349103');
  assert.equal(res.status, 200, res.text);
  const leads = await leadsOn('1012349103');
  assert.equal(leads.length, 1);
  assert.ok(leads[0].client_code && leads[0].client_code !== 'C9101');
});
