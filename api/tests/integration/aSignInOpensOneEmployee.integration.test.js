'use strict';
/**
 * 10 Dec 2026, database review: a sign-in is tied to its employee by staff.user_id (migration 474), and the signed-in employee is found by it
 * (lib/authTenant.js findActiveStaff). Nothing stopped one sign-in being tied to two staff rows: the owner opening a login for an address whose sign-in
 * already belonged to another employee (whose own email had since been edited) tied it a second time and reset its password, and that sign-in then
 * opened either employee, whichever the database returned first.
 *
 * One sign-in is one employee (migration 483, unique per tenant): the database refuses a second tie, the route says so before it writes anything, the
 * employee's own login is still re-opened as before, and the sign-in still opens its employee. Real app and MariaDB.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-one-login-it';
let pool; let app; let owner;

const one = async (sql, params) => (await pool.query(sql, params))[0][0];
const staffRow = (id, userId, name, email, phone) => pool.query(
  "INSERT INTO staff (id, tenant_id, user_id, name, email, phone, role, is_active, joined_at) VALUES (?, ?, ?, ?, ?, ?, 'SALES', 1, '2024-01-01')",
  [id, T, userId, name, email, phone]);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  // Mona's sign-in is tied to her row; her row's email was edited since, so the sign-in's address names no staff row any more.
  await pool.query("INSERT INTO users (id, tenant_id, email, password_hash, role, name) VALUES ('u-mona', ?, 'mona.login@example.test', 'old-hash', 'staff', 'منى')", [T]);
  await staffRow('st-mona', 'u-mona', 'منى', 'mona.new@example.test', '1019800001');
  app = await startApp(pool);
  owner = await signInStaff(pool, app, { tenantId: T, id: 'st-ol-owner', role: 'ADMIN', name: 'المالك' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('the database ties a sign-in to one employee; rows with no sign-in are not limited', { skip }, async () => {
  await assert.rejects(staffRow('st-mona-2', 'u-mona', 'منى ٢', 'mona.two@example.test', '1019800002'), error => error.code === 'ER_DUP_ENTRY');
  await staffRow('st-free-1', null, 'بدون دخول ١', 'free.one@example.test', '1019800003');
  await staffRow('st-free-2', null, 'بدون دخول ٢', 'free.two@example.test', '1019800004');
});

test('a login for a new employee on an address whose sign-in is another employee\'s is refused, and nothing is written', { skip }, async () => {
  const res = await app.call('POST', '/api/admin/staff-account', {
    session: owner, body: { email: 'mona.login@example.test', password: 'a-long-password-1', name: 'موظفة جديدة', role: 'SALES' },
  });
  assert.equal(res.status, 409, res.text);
  assert.equal(res.body.code, 'LOGIN_TIED_TO_ANOTHER_EMPLOYEE');
  const mona = await one("SELECT name, email, user_id FROM staff WHERE tenant_id=? AND id='st-mona'", [T]);
  assert.deepEqual({ ...mona }, { name: 'منى', email: 'mona.new@example.test', user_id: 'u-mona' }, 'the other employee is left as she was');
  assert.equal(Number((await one("SELECT COUNT(*) n FROM staff WHERE tenant_id=? AND user_id='u-mona'", [T])).n), 1);
  assert.equal(await one("SELECT id FROM staff WHERE tenant_id=? AND name='موظفة جديدة'", [T]), undefined, 'no second employee');
  assert.equal((await one("SELECT password_hash FROM users WHERE tenant_id=? AND id='u-mona'", [T])).password_hash, 'old-hash', 'the sign-in\'s password is not reset');
});

test('the owner re-opening the employee\'s own login still works, and the sign-in opens that employee', { skip }, async () => {
  const res = await app.call('POST', '/api/admin/staff-account', {
    session: owner, body: { email: 'mona.login@example.test', password: 'a-long-password-2', name: 'منى', role: 'SALES', staffId: 'st-mona' },
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.uid, 'u-mona');
  const { findActiveStaff } = require('../../lib/authTenant');
  const found = await findActiveStaff({ tenantId: T, user: { uid: 'u-mona', email: 'mona.login@example.test', tenant_id: T } }, 'mona.login@example.test',
    { query: pool.query.bind(pool) });
  assert.equal(found.id, 'st-mona');
});
