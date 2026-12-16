'use strict';
/**
 * 13 Dec 2026, the owner: «اه خلي كل الإيصال مع بعضه». A collection officer's receipt for a new client waits for the manager (the client is added once
 * the transfer is checked). Only its first item waited: the rest of the receipt was answered as «not saved» and reached nothing. The whole receipt now
 * rides on the request, and the manager's approval records every item on the new client, together.
 * Real MariaDB, over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-officer-receipt-it';
const COURSE = 'co-or-1';
let pool; let app; let admin; let officer;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, title_en, description, short_description, instructor, thumbnail, category, type, price_egp)
     VALUES (?, ?, 'دبلومة', 'Diploma', '', '', '', '', 'GENERAL', 'RECORDED', 3000)`, [COURSE, T]);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-or-admin', role: 'ADMIN', name: 'المدير' });
  officer = await signInStaff(pool, app, { tenantId: T, id: 'st-or-col', role: 'collection', name: 'التحصيل', permissions: ['manage_payments', 'manage_subscribers', 'manage_financial', 'view_financial'] });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('an officer\'s receipt for a new client waits whole, and the manager\'s approval books every item on the client', { skip }, async () => {
  const sent = await app.call('POST', '/api/admin/subscriber-payments/receipt', {
    session: officer,
    body: {
      subscriber: { name: 'سارة محمود', phone: '01055530001', branch: 'ONLINE_EGYPT' },
      payments: [
        { id: 'or-a', amount: 1000, currency: 'EGP', courseId: COURSE, paymentType: 'COURSE', isInstallment: true, courseExpected: 3000, paymentMethod: 'كاش', status: 'paid' },
        { id: 'or-b', amount: 150, currency: 'EGP', paymentType: 'BOOK', itemTitle: 'كتاب الإرشاد', paymentMethod: 'كاش', status: 'paid' },
      ],
    },
  });
  assert.equal(sent.status, 202, sent.text);
  assert.equal(sent.body.notSaved, 0, 'no item of the receipt is dropped');
  const [[request]] = await pool.query("SELECT id, body_json FROM subscriber_requests WHERE tenant_id=? AND status='pending'", [T]);
  assert.ok(request, 'a request waits for the manager');
  assert.equal(JSON.parse(request.body_json).rest.length, 1, 'the book rides on the request');
  const listed = await app.call('GET', '/api/admin/subscriber-requests?status=pending', { session: admin });
  assert.equal(listed.body.find(row => row.id === request.id)?.rest?.[0]?.itemTitle, 'كتاب الإرشاد', 'the manager sees the rest of the receipt');

  const approved = await app.call('POST', `/api/admin/subscriber-requests/${request.id}/approve`, { session: admin, body: {} });
  assert.equal(approved.status, 200, approved.text);
  const subscriberId = approved.body.subscriberId;
  assert.ok(subscriberId);
  const [rows] = await pool.query('SELECT payment_type, amount, staff_id FROM payments WHERE tenant_id=? AND subscriber_id=? ORDER BY amount DESC', [T, subscriberId]);
  assert.deepEqual(rows.map(row => [row.payment_type, Number(row.amount)]), [['COURSE', 1000], ['BOOK', 150]], 'both items are on the new client');
  assert.ok(rows.every(row => row.staff_id === 'st-or-col'), 'both credited to the officer who took the money');
});
