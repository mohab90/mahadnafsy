'use strict';
// Seed rows stand for data already in the database: they go in as they are, with the table links unchecked (migration 492 keys new writes only).
/**
 * 6 Dec 2026, code review (A4): the signed-in employee was found by the email text on the staff row, so a row whose email was edited to someone else's could
 * answer for their sign-in. A row is now tied to its sign-in (staff.user_id, migration 474): the request finds the employee by that id, an email that matches
 * a row tied to another sign-in is refused, a row tied to nothing is tied on the way, and a row tied to a sign-in that no longer exists answers for its email
 * again. Real MariaDB; runs only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-staff-uid-it';
let pool; let findActiveStaff;

const find = (uid, email) => findActiveStaff({ tenantId: T, user: { uid, email, tenant_id: T } }, email, { query: pool.query.bind(pool) });

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  ({ findActiveStaff } = require('../../lib/authTenant'));
  for (const table of ['staff', 'users']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]);
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query(
    `INSERT INTO users (id, tenant_id, email, password_hash, role, name) VALUES
       ('u-owner', ?, 'boss-uid@example.test', 'x', 'staff', 'المدير'), ('u-hr', ?, 'hr-uid@example.test', 'x', 'staff', 'HR')`, [T, T]);
  await pool.query(
    `SET STATEMENT foreign_key_checks=0 FOR INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at, user_id) VALUES
       ('st-boss', ?, 'المدير', 'boss-uid@example.test', '1019600001', 'ADMIN', 1, '2024-01-01', 'u-owner'),
       ('st-hr', ?, 'HR', 'hr-uid@example.test', '1019600002', 'HR', 1, '2024-01-01', NULL)`, [T, T]);
});
after(async () => {
  if (!ENABLED) return;
  for (const table of ['staff', 'users']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  await pool.end().catch(() => {});
});

test('the employee is the row tied to the sign-in; a row tied to nothing is tied on the way', { skip }, async () => {
  assert.equal((await find('u-owner', 'boss-uid@example.test')).id, 'st-boss');
  const hr = await find('u-hr', 'hr-uid@example.test');
  assert.equal(hr.id, 'st-hr');
  const [[row]] = await pool.query("SELECT user_id FROM staff WHERE id='st-hr'");
  assert.equal(row.user_id, 'u-hr', 'tied to the sign-in that found it');
});

test('a row whose email is edited to another person\'s does not answer for their sign-in', { skip }, async () => {
  // Somebody moves HR's row off its email and writes HR's email on the owner's row: before, the HR sign-in (found by the email text) became the owner.
  await pool.query("SET STATEMENT foreign_key_checks=0 FOR UPDATE staff SET email='hr-old-uid@example.test' WHERE id='st-hr'");
  await pool.query("SET STATEMENT foreign_key_checks=0 FOR UPDATE staff SET email='hr-uid@example.test' WHERE id='st-boss'");
  assert.equal((await find('u-hr', 'hr-uid@example.test')).id, 'st-hr', 'the HR sign-in is still HR\'s row, by its id');
  assert.equal((await find('u-owner', 'boss-uid@example.test')).id, 'st-boss', 'and the owner\'s sign-in still the owner\'s');
  // A sign-in that is tied to no row, carrying the email now written on the owner's row, finds nothing: that row is tied to another sign-in.
  assert.equal(await find('u-stranger', 'hr-uid@example.test'), null);
  await pool.query("SET STATEMENT foreign_key_checks=0 FOR UPDATE staff SET email='boss-uid@example.test' WHERE id='st-boss'");
});

test('a row tied to a sign-in that no longer exists answers for its email again, and is tied to the new one', { skip }, async () => {
  await pool.query("SET STATEMENT foreign_key_checks=0 FOR UPDATE staff SET email='hr-uid@example.test', user_id='u-gone' WHERE id='st-hr'");
  assert.equal((await find('u-hr', 'hr-uid@example.test')).id, 'st-hr');
  const [[row]] = await pool.query("SELECT user_id FROM staff WHERE id='st-hr'");
  assert.equal(row.user_id, 'u-hr');
});
