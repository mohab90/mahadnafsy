'use strict';
/**
 * Code-quality report 17 Nov 2026 (silent capped exports): the payments, clients and leads CSV downloads ended at 20,000 / 10,000 / 10,000 rows without saying so, and the payments
 * file's date filter never matched (its pattern had lost its backslashes), so «from this day» gave the whole list. They now stream every row (lib/csvExport.js), the days asked for
 * narrow the file, a branch accountant gets only their branch, and an account without the permission gets a refusal, not an empty file.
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

const T = 'tenant-export-it';
const PAYMENTS = 20050;      // more than the old 20,000 cap
const LEADS = 10040;         // more than the old 10,000 cap
let pool; let app; let admin; let sales;

const lines = text => text.replace(/^﻿/, '').split('\r\n').filter(Boolean);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query(`INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at) VALUES ('sub-ex-1', ?, 'عميل التصدير', '01055500001', 'ex1@example.test', 'DAQQI', 'branch-daqqi', 1, UTC_TIMESTAMP())`, [T]);
  for (let from = 0; from < PAYMENTS; from += 2000) {
    const rows = [];
    for (let i = from; i < Math.min(PAYMENTS, from + 2000); i++) {
      // the first 50 are from January 2026 and the rest from June 2026; every tenth is at the other branch
      rows.push([`pay-ex-${i}`, T, 'sub-ex-1', 100, 'EGP', 100, i < 50 ? '2026-01-15 10:00:00' : '2026-06-15 10:00:00', i % 10 === 0 ? 'ONLINE_EGYPT' : 'DAQQI', i % 10 === 0 ? 'branch-online-egypt' : 'branch-daqqi', 'paid', 'COURSE', 'cash']);
    }
    await pool.query('INSERT INTO payments (id, tenant_id, subscriber_id, amount, currency, amount_egp, date, branch, branch_id, status, payment_type, payment_method) VALUES ?', [rows]);
  }
  for (let from = 0; from < LEADS; from += 2000) {
    const rows = [];
    for (let i = from; i < Math.min(LEADS, from + 2000); i++) rows.push([`lead-ex-${i}`, T, `ليد ${i}`, `0106${String(i).padStart(7, '0')}`, `lead${i}@example.test`, 'new', 'website', 0]);
    await pool.query('INSERT INTO leads (id, tenant_id, name, phone, email, status, source, hidden) VALUES ?', [rows]);
  }
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-export-admin', role: 'ADMIN', name: 'المدير' });
  sales = await signInStaff(pool, app, { tenantId: T, id: 'st-export-hr', role: 'HR', name: 'موارد' });
});
after(async () => {
  if (!ENABLED) return;
  for (const table of ['payments', 'leads', 'subscribers', 'staff', 'users']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('the payments file holds every payment, 20,050 of them, past the old 20,000 cap', { skip }, async () => {
  const res = await app.call('GET', '/api/admin/export/payments', { session: admin });
  assert.equal(res.status, 200, res.text.slice(0, 200));
  const rows = lines(res.text);
  assert.equal(rows.length, 1 + PAYMENTS);
  assert.equal(new Set(rows.slice(1).map(row => row.split(',')[0])).size, PAYMENTS, 'no row twice, none missing');
});

test('the days asked for narrow the payments file (the date filter used to match nothing)', { skip }, async () => {
  const january = await app.call('GET', '/api/admin/export/payments?dateFrom=2026-01-01&dateTo=2026-01-31', { session: admin });
  assert.equal(lines(january.text).length, 1 + 50);
  const later = await app.call('GET', '/api/admin/export/payments?dateFrom=2026-02-01', { session: admin });
  assert.equal(lines(later.text).length, 1 + PAYMENTS - 50);
});

test('a branch narrows the payments file to its own money', { skip }, async () => {
  const res = await app.call('GET', '/api/admin/export/payments?branch=DAQQI', { session: admin });
  assert.equal(res.status, 200, res.text.slice(0, 200));
  const online = Math.ceil(PAYMENTS / 10);   // every tenth payment (from the first) is at the other branch
  assert.equal(lines(res.text).length, 1 + PAYMENTS - online, 'DAQQI payments only');
});

test('the leads file holds every lead, past the old 10,000 cap', { skip }, async () => {
  const res = await app.call('GET', '/api/admin/export/leads', { session: admin });
  assert.equal(res.status, 200, res.text.slice(0, 200));
  assert.equal(lines(res.text).length, 1 + LEADS);
});

test('an account without the financial permission is refused, not given an empty file', { skip }, async () => {
  const res = await app.call('GET', '/api/admin/export/payments', { session: sales });
  assert.equal(res.status, 403, res.text.slice(0, 200));
  assert.doesNotMatch(res.text, /^﻿/);
});
