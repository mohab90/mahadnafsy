'use strict';
/**
 * 17 Dec 2026 review: six screens of a client's file (payments, privacy export, course access, progress, QR card, devices) checked only the
 * permission, so a sales rep who typed another rep's client id read that client's payments and could sign their devices out. They now
 * follow the rule that opens the file itself (lib/clientFileScope.js). Real MariaDB, over HTTP.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-client-scope-it';
let pool; let app; let admin; let rep;
const SCREENS = [
  ['GET', 'payments', ['view_orders']],
  ['GET', 'privacy-export', ['export_subscribers']],
  ['GET', 'course-access', ['view_subscribers']],
  ['GET', 'progress', ['view_subscribers']],
  ['GET', 'qr', ['view_subscribers']],
  ['GET', 'devices', ['manage_subscribers']],
  ['DELETE', 'devices', ['manage_subscribers']],
];

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-cs-admin', role: 'ADMIN', name: 'المدير' });
  rep = await signInStaff(pool, app, {
    tenantId: T, id: 'st-cs-rep', role: 'SALES', name: 'سيلز', dataScope: 'assigned_sales',
    permissions: ['view_subscribers', 'view_orders', 'export_subscribers', 'manage_subscribers'],
  });
  for (const [id, owner, phone] of [['sub-cs-mine', 'st-cs-rep', '01055520001'], ['sub-cs-other', 'st-cs-someone', '01055520002']]) {
    await pool.query(
      `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, assigned_sales_id, created_at)
       VALUES (?, ?, 'عميل', ?, ?, 'ONLINE_EGYPT', 'branch-online-egypt', 1, ?, UTC_TIMESTAMP())`, [id, T, phone, `${id}@example.test`, owner]);
  }
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('a rep cannot open another rep\'s client through any of the six screens', { skip }, async () => {
  for (const [method, screen] of SCREENS) {
    const r = await app.call(method, `/api/admin/subscribers/sub-cs-other/${screen}`, { session: rep });
    assert.equal(r.status, 404, `${method} ${screen}: ${r.text}`);
    assert.equal(r.body?.code, 'CLIENT_NOT_IN_SCOPE', `${method} ${screen}`);
  }
});

test('a rep still opens their own client, and the administration every client', { skip }, async () => {
  for (const [method, screen] of SCREENS) {
    const own = await app.call(method, `/api/admin/subscribers/sub-cs-mine/${screen}`, { session: rep });
    assert.notEqual(own.body?.code, 'CLIENT_NOT_IN_SCOPE', `${method} ${screen}: ${own.text}`);
    assert.ok(own.status < 500, `${method} ${screen}: ${own.status} ${own.text}`);
    const any = await app.call(method, `/api/admin/subscribers/sub-cs-other/${screen}`, { session: admin });
    assert.notEqual(any.body?.code, 'CLIENT_NOT_IN_SCOPE', `${method} ${screen}`);
    assert.ok(any.status < 500, `${method} ${screen}: ${any.status} ${any.text}`);
  }
});
