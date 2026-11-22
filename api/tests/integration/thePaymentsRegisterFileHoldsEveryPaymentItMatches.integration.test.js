'use strict';
/**
 * 21 Nov 2026: the payments register's «تصدير CSV» stopped at 20,000 rows — the browser asked the page route for 200 rows at a time, held them all, and cut at 20,000.
 * GET /api/admin/finance/payments-register/export now writes every payment the filters match from the server (lib/csvExport.js, keyset pages), with the register's columns.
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

const T = 'tenant-regexport-it';
const PAYMENTS = 20050;   // more than the old 20,000 cap
let pool; let app; let admin; let hr;

const lines = text => text.replace(/^﻿/, '').split('\r\n').filter(Boolean);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query(`INSERT INTO subscribers (id, tenant_id, name, phone, email, client_code, is_active, created_at) VALUES ('sub-rx-1', ?, 'عميلة الملف', '01055500011', 'rx1@example.test', 'RX1', 1, UTC_TIMESTAMP())`, [T]);
  for (let from = 0; from < PAYMENTS; from += 2000) {
    const rows = [];
    for (let i = from; i < Math.min(PAYMENTS, from + 2000); i++) {
      // the first 50 are January 2026, the rest June 2026 (several share one instant: the keyset must not drop or repeat them); every tenth is pending
      rows.push([`pay-rx-${i}`, T, 'sub-rx-1', 100, 'EGP', 100, i < 50 ? '2026-01-15 10:00:00' : '2026-06-15 10:00:00', i % 10 === 0 ? 'pending' : 'paid', 'COURSE', i % 2 ? 'كاش' : 'فودافون كاش 7722']);
    }
    await pool.query('INSERT INTO payments (id, tenant_id, subscriber_id, amount, currency, amount_egp, date, status, payment_type, payment_method) VALUES ?', [rows]);
  }
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-rx-admin', role: 'ADMIN', name: 'المدير' });
  hr = await signInStaff(pool, app, { tenantId: T, id: 'st-rx-hr', role: 'HR', name: 'موارد' });
});
after(async () => {
  if (!ENABLED) return;
  for (const table of ['payments', 'subscribers', 'staff', 'users']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('the file holds every paid payment past 20,000, each once, with the register\'s headings', { skip }, async () => {
  const res = await app.call('GET', '/api/admin/finance/payments-register/export', { session: admin });
  assert.equal(res.status, 200, res.text.slice(0, 200));
  const rows = lines(res.text);
  const paid = PAYMENTS - Math.ceil(PAYMENTS / 10);
  assert.equal(rows.length, 1 + paid);
  assert.equal(rows[0], 'رقم العملية,التاريخ,العميل,كود العميل,الخدمة,النوع,القناة,المبلغ,العملة,القائم بالعملية,رقم العملية (تحويل),اسم المحوّل,تليفون / حساب المحوّل,الحالة');
  assert.match(rows[1], /عميلة الملف,RX1,/);
  assert.match(rows[1], /,مؤكدة$/);
});

test('the filters narrow the file as they narrow the page: status, days, channel', { skip }, async () => {
  const pending = await app.call('GET', '/api/admin/finance/payments-register/export?status=pending', { session: admin });
  assert.equal(lines(pending.text).length, 1 + Math.ceil(PAYMENTS / 10));
  const january = await app.call('GET', '/api/admin/finance/payments-register/export?status=all&from=2026-01-01&to=2026-01-31', { session: admin });
  assert.equal(lines(january.text).length, 1 + 50);
  const page = await app.call('GET', '/api/admin/finance/payments-register?status=all&from=2026-01-01&to=2026-01-31&pageSize=200', { session: admin });
  assert.equal(page.body.total, 50);
  const vodafone = await app.call('GET', `/api/admin/finance/payments-register/export?status=all&channel=${encodeURIComponent('فودافون كاش 7722')}`, { session: admin });
  assert.equal(lines(vodafone.text).length, 1 + PAYMENTS / 2);
});

test('an account without the finance permissions gets a refusal, not a file', { skip }, async () => {
  const res = await app.call('GET', '/api/admin/finance/payments-register/export', { session: hr });
  assert.equal(res.status, 403);
});
