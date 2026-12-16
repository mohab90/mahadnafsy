'use strict';
/**
 * The links between tables are real keys now (migration 492, 15 Dec 2026, the owner: «تعديلات ربط الجدوال دي لازم تتعمل لازم لازم», QA 74).
 * A new row may name only a row that exists; a row that belongs to a deleted sign-in goes with it; an employee whose sign-in is deleted
 * stays, untied; a client who still has a plan cannot be deleted; and a row from before the keys that names nothing stays as it was and
 * can still be changed. Real MariaDB. Only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-table-links-it';
let pool;

const refused = async (promise, code) => {
  await assert.rejects(promise, error => error.code === code, `refused with ${code}`);
};

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await require('./support/http').ensureTenant(pool, T);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, is_active, created_at) VALUES ('tl-sub', ?, 'عميلة', '01055500001', 1, NOW())", [T]);
  await pool.query("INSERT INTO users (id, tenant_id, email, password_hash, role, name) VALUES ('tl-user', ?, 'tl@example.test', 'x', 'staff', 'موظفة')", [T]);
  await pool.query("INSERT INTO staff (id, tenant_id, user_id, name, email, phone, role, is_active, joined_at) VALUES ('tl-staff', ?, 'tl-user', 'موظفة', 'tl@example.test', '1055500002', 'SALES', 1, '2025-01-01')", [T]);
  await pool.query("INSERT INTO user_sessions (tenant_id, session_id, user_id, session_version) VALUES (?, 'tl-session', 'tl-user', 1)", [T]);
});
after(async () => { if (ENABLED) await pool.end().catch(() => {}); });

test('the keys are on the database the server builds', { skip }, async () => {
  const [[{ n }]] = await pool.query(
    "SELECT COUNT(*) AS n FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME IN ('fk_installment_plans_subscriber_id', 'fk_user_sessions_user_id', 'fk_staff_user_id')");
  assert.equal(Number(n), 3);
});

test('a plan for a client who is not on file is refused; for a client on file it is written', { skip }, async () => {
  await refused(pool.query("INSERT INTO installment_plans (id, tenant_id, subscriber_id, total_amount) VALUES ('tl-plan-x', ?, 'no-such-client', 1000)", [T]), 'ER_NO_REFERENCED_ROW_2');
  await pool.query("INSERT INTO installment_plans (id, tenant_id, subscriber_id, total_amount) VALUES ('tl-plan', ?, 'tl-sub', 1000)", [T]);
  const [rows] = await pool.query("SELECT id FROM installment_plans WHERE tenant_id=? AND subscriber_id='tl-sub'", [T]);
  assert.deepEqual(rows.map(r => r.id), ['tl-plan']);
});

test('a client who still has a plan cannot be deleted', { skip }, async () => {
  await refused(pool.query("DELETE FROM subscribers WHERE id='tl-sub'"), 'ER_ROW_IS_REFERENCED_2');
  const [[{ n }]] = await pool.query("SELECT COUNT(*) AS n FROM subscribers WHERE id='tl-sub'");
  assert.equal(Number(n), 1);
});

test('a row from before the keys that names nothing stays, and its other columns can still be changed', { skip }, async () => {
  await pool.query("SET STATEMENT foreign_key_checks=0 FOR INSERT INTO installment_plans (id, tenant_id, subscriber_id, total_amount) VALUES ('tl-plan-old', ?, 'gone-client', 500)", [T]);
  await pool.query("UPDATE installment_plans SET total_amount=600 WHERE id='tl-plan-old'");
  const [[row]] = await pool.query("SELECT subscriber_id, total_amount FROM installment_plans WHERE id='tl-plan-old'");
  assert.deepEqual({ ...row, total_amount: Number(row.total_amount) }, { subscriber_id: 'gone-client', total_amount: 600 });
});

test('deleting a sign-in removes its sessions and leaves the employee, untied from it', { skip }, async () => {
  await pool.query("DELETE FROM users WHERE id='tl-user'");
  const [[{ sessions }]] = await pool.query("SELECT COUNT(*) AS sessions FROM user_sessions WHERE user_id='tl-user'");
  assert.equal(Number(sessions), 0);
  const [[staff]] = await pool.query("SELECT id, user_id FROM staff WHERE id='tl-staff'");
  assert.deepEqual({ ...staff }, { id: 'tl-staff', user_id: null });
});
