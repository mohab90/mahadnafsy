'use strict';
/**
 * 4 Dec 2026: confirming or refusing a payment clears its «waiting for review» notifications for everyone; the orders page offers each box once in its filter.
 * Real app and MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-bell-settle-it';
let pool; let app; let manager;

async function payment(id, method = 'instapay') {
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, status, payment_type, payment_method, date, branch_id, staff_id, staff_name, created_at)
     VALUES (?, ?, 'sub-bs-1', 500, 500, 'EGP', 'pending', 'OTHER', ?, NOW(), 'branch-online-egypt', 'st-bs-rec', 'المسجّل', NOW())`, [id, T, method]);
}
async function waitingNote(paymentId, title) {
  const { insertNotification } = require('../../lib/notification');
  await insertNotification(pool, 'payment', title, 'x', { paymentId }, T, null);
}
const unread = async paymentId => (await pool.query(
  "SELECT COUNT(*) AS n FROM notifications WHERE tenant_id=? AND read_at IS NULL AND JSON_UNQUOTE(JSON_EXTRACT(data_json, '$.paymentId'))=?", [T, paymentId]))[0][0].n;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at)
     VALUES ('sub-bs-1', ?, 'عميل الجرس', '01066600555', 'bs1@example.test', 'ONLINE_EGYPT', 'branch-online-egypt', 1, UTC_TIMESTAMP())`, [T]);
  app = await startApp(pool);
  manager = await signInStaff(pool, app, { tenantId: T, id: 'st-bs-mgr', role: 'MANAGER', name: 'المدير' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('refusing a payment clears its waiting notifications; another payment\'s stay', { skip }, async () => {
  const { WAITING_TITLES } = require('../../lib/notification');
  await payment('bs-a');
  await payment('bs-b');
  await waitingNote('bs-a', WAITING_TITLES[0]);
  await waitingNote('bs-a', WAITING_TITLES[1]);
  await waitingNote('bs-b', WAITING_TITLES[1]);
  const refused = await app.call('PATCH', '/api/admin/payments/bs-a/status', { session: manager, body: { status: 'failed', reason: 'التحويل مش موجود' } });
  assert.equal(refused.status, 200, refused.text);
  // The clearing runs right after the commit, without holding the answer.
  for (let tries = 0; tries < 20 && Number(await unread('bs-a')) > 0; tries++) await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(Number(await unread('bs-a')), 0);
  assert.equal(Number(await unread('bs-b')), 1, 'the one still waiting keeps its notification');
});

test('voiding a payment clears them in the same transaction', { skip }, async () => {
  const { WAITING_TITLES } = require('../../lib/notification');
  await payment('bs-c');
  await waitingNote('bs-c', WAITING_TITLES[0]);
  // Deleting money is the owner's and the admin's (requireMoneyDeleteRight).
  const admin = await signInStaff(pool, app, { tenantId: T, id: 'st-bs-admin', role: 'ADMIN', name: 'الأدمن' });
  const voided = await app.call('DELETE', '/api/admin/payments/bs-c', { session: admin, body: { reason: 'مكررة' } });
  assert.equal(voided.status, 200, voided.text);
  assert.equal(Number(await unread('bs-c')), 0);
});

test('the orders page names each spelling\'s box, so the filter offers it once', { skip }, async () => {
  await payment('bs-d', 'فودفوان كاس 1010');
  await payment('bs-e', 'فودافون كاش 1010');
  const page = await app.call('GET', '/api/admin/orders/page?tab=review', { session: manager });
  assert.equal(page.status, 200, page.text);
  const channels = page.body.facets.methodChannels;
  assert.equal(channels['فودفوان كاس 1010'], channels['فودافون كاش 1010']);
  assert.equal(channels['فودافون كاش 1010'], 'فودافون كاش 1010');
});
