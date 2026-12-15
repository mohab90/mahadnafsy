'use strict';
/**
 * QA 20: HR (manage_hr) edits an employee's bank, national id and phone, but not an
 * administrator's: those go through the owner, like the administrator's role and email.
 * Over HTTP on a real MariaDB; runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-hr-bank-it';
let pool; let app; let support; let hr;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  support = require('./support/http');
  await support.ensureTenant(pool, T);
  app = await support.startApp(pool);
  hr = await support.signInStaff(pool, app, { tenantId: T, id: 'st-hrb-hr', role: 'HR', permissions: ['view_hr', 'manage_hr'] });
  await pool.query(
    `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at, bank_name, branch_id)
     VALUES ('st-hrb-admin', ?, 'مدير', 'adm-hrb@example.test', '1011110000', 'ADMIN', 1, '2025-01-01', 'بنك أ', 'branch-other'),
            ('st-hrb-emp', ?, 'موظف', 'emp-hrb@example.test', '1011110001', 'SALES', 1, '2025-01-01', 'بنك أ', 'branch-other')`, [T, T]);
});
after(async () => { if (ENABLED) { await app.close(); await pool.end(); } });

test('HR cannot change an administrator\'s bank', { skip }, async () => {
  const res = await app.call('PUT', '/api/admin/hr/employees/st-hrb-admin', { session: hr, body: { bank_name: 'بنك تاني' } });
  assert.equal(res.status, 403, res.text);
  const [[row]] = await pool.query("SELECT bank_name FROM staff WHERE id='st-hrb-admin'");
  assert.equal(row.bank_name, 'بنك أ');
});

test('HR still changes an employee\'s bank, and an administrator\'s notes', { skip }, async () => {
  const emp = await app.call('PUT', '/api/admin/hr/employees/st-hrb-emp', { session: hr, body: { bank_name: 'بنك تاني' } });
  assert.equal(emp.status, 200, emp.text);
  const notes = await app.call('PUT', '/api/admin/hr/employees/st-hrb-admin', { session: hr, body: { bank_name: 'بنك أ', hr_notes: 'ملاحظة' } });
  assert.equal(notes.status, 200, notes.text);
});
