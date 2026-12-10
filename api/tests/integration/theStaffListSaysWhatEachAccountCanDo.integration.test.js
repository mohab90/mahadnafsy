'use strict';
/**
 * Report 32a4b5df, over HTTP on a real MariaDB: R-04 a staff row is refused an e-mail address that is not one (the sign-in code goes to it, so the employee would be
 * locked out with nothing to say why), and R-05 the staff list carries each account's real permissions (it said `null` for every account that had no override).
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

const T = 'tenant-stafflist-it';
let pool; let app; let admin;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-sl-admin', role: 'ADMIN', name: 'الأدمن' });
  await pool.query(
    `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at, permissions_json)
     VALUES ('st-sl-sales', ?, 'مبيعات', 'sales-sl@example.test', '1011112223', 'SALES', 1, '2025-01-01', NULL),
            ('st-sl-custom', ?, 'مخصص', 'custom-sl@example.test', '1011112224', 'SALES', 1, '2025-01-01', '["view_leads"]')`, [T, T]);
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('a staff row with an address that is not an e-mail is refused, a real one is saved', { skip }, async () => {
  for (const email of ['not-an-email', 'ali@', 'ali@gmail', 'a b@c.com']) {
    const res = await app.call('POST', '/api/admin/staff', { session: admin, body: { id: `st-sl-bad-${email.length}`, name: 'موظف', email, role: 'sales' } });
    assert.equal(res.status, 400, `${email}: ${res.text}`);
    assert.equal(res.body.code, 'EMAIL_INVALID');
  }
  const [[none]] = await pool.query("SELECT COUNT(*) AS n FROM staff WHERE tenant_id=? AND id LIKE 'st-sl-bad-%'", [T]);
  assert.equal(Number(none.n), 0, 'nothing was written');
  const ok = await app.call('POST', '/api/admin/staff', { session: admin, body: { id: 'st-sl-good', name: 'موظف سليم', email: 'Good.Staff@Example.test', role: 'sales' } });
  assert.equal(ok.status, 200, ok.text);
  const [[row]] = await pool.query("SELECT email FROM staff WHERE id='st-sl-good' AND tenant_id=?", [T]);
  assert.equal(row.email, 'good.staff@example.test');
});

test('the staff list says what each account can do, not null for an account on its job defaults', { skip }, async () => {
  const res = await app.call('GET', '/api/admin/staff', { session: admin });
  assert.equal(res.status, 200, res.text);
  const byId = Object.fromEntries(res.body.map(row => [row.id, row]));
  assert.equal(byId['st-sl-sales'].permissions, null, 'no override is still said as null');
  assert.ok(Array.isArray(byId['st-sl-sales'].effectivePermissions) && byId['st-sl-sales'].effectivePermissions.includes('view_leads'), 'the job defaults are spelled out');
  assert.deepEqual(byId['st-sl-custom'].effectivePermissions.includes('view_leads'), true);
  assert.ok(!byId['st-sl-custom'].effectivePermissions.includes('manage_payments'), 'an override is the whole list');
});
