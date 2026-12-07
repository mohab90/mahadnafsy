'use strict';
/**
 * 7 Dec 2026 review (P7): the archived clients' list read who archived each one and what each paid with two reads per row. It reads the page, then both
 * figures in one grouped read each: the latest archive's actor, and the paid money in pounds (refunds off, a waiting payment out). Over HTTP, real MariaDB.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');
const T = 'tenant-archive-it';
let pool; let app; let manager;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query(`INSERT INTO subscribers (id, tenant_id, name, is_active, client_code, deleted_at) VALUES
    ('ar-1', ?, 'مؤرشف أول', 0, 'AR1', NOW() - INTERVAL 1 DAY), ('ar-2', ?, 'مؤرشف تاني', 0, 'AR2', NOW()), ('ar-3', ?, 'مش مؤرشف', 1, 'AR3', NULL)`, [T, T, T]);
  const pay = (id, sub, amount, status) => pool.query(
    "INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, payment_type, payment_method, status, date) VALUES (?, ?, ?, ?, ?, 'EGP', 'COURSE', 'CASH', ?, NOW())",
    [id, T, sub, amount, amount, status]);
  await pay('ar-p1', 'ar-1', 1000, 'paid');
  await pay('ar-p2', 'ar-1', -300, 'paid');
  await pay('ar-p3', 'ar-1', 500, 'pending');
  const log = (id, sub, actor, daysAgo) => pool.query(
    "INSERT INTO activity_logs (id, tenant_id, action, entity, entity_id, label, actor, at) VALUES (?, ?, 'archived', 'subscriber', ?, 'أرشفة', ?, NOW() - INTERVAL ? DAY)",
    [id, T, sub, actor, daysAgo]);
  await log('ar-l1', 'ar-1', 'أول مرة', 5);
  await log('ar-l2', 'ar-1', 'آخر مرة', 1);
  app = await startApp(pool);
  manager = await signInStaff(pool, app, { tenantId: T, id: 'st-ar', role: 'ADMIN', permissions: ['delete_subscribers', 'view_subscribers'] });
});
after(async () => {
  if (!ENABLED) return;
  for (const table of ['activity_logs', 'payments', 'subscribers']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('each archived client once, newest first, with the latest archive\'s actor and the paid money net of refunds', { skip }, async () => {
  const answer = await app.call('GET', '/api/admin/subscribers/archived', { session: manager });
  assert.equal(answer.status, 200, answer.text);
  const rows = answer.body.map(row => ({ id: row.id, by: row.archived_by, paid: Number(row.total_paid) }));
  assert.deepEqual(rows, [{ id: 'ar-2', by: null, paid: 0 }, { id: 'ar-1', by: 'آخر مرة', paid: 700 }]);
});

test('the search still narrows the page', { skip }, async () => {
  const answer = await app.call('GET', '/api/admin/subscribers/archived?q=AR1', { session: manager });
  assert.deepEqual(answer.body.map(row => row.id), ['ar-1']);
});
