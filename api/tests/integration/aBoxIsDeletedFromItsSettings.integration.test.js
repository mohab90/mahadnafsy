'use strict';
/**
 * 25 Nov 2026, the owner: «مسح الخزن مش شغال» — only the boxes the institute ADDED exist. A box is deleted from the boxes page («حذف») or from الإعدادات ← وسائل الدفع:
 *   - one that never moved money is deleted, and is off the list;
 *   - one with history but nothing in it is archived — off the list, its payments and statement kept;
 *   - one that holds money is refused, in Arabic, saying how much and what to do (move it or zero it first) — from either place; nothing is lost.
 * Real MariaDB over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-box-delete-it';
let pool; let app; let admin;

const list = async () => {
  const [[row]] = await pool.query("SELECT config_json FROM tenant_settings WHERE tenant_id = ? AND section = 'content'", [T]);
  const content = typeof row.config_json === 'string' ? JSON.parse(row.config_json) : row.config_json;
  return String(content['finance.payment_methods'] || '').split('||').filter(Boolean);
};
const pay = (id, method, amount, status = 'paid') => pool.query(
  `INSERT INTO payments (id, tenant_id, subscriber_id, amount, currency, amount_egp, payment_type, payment_method, status, date)
   VALUES (?, ?, 'sub-bd', ?, 'EGP', ?, 'COURSE', ?, ?, UTC_TIMESTAMP())`, [id, T, amount, amount, method, status]);
const boxes = async () => (await app.call('GET', '/api/admin/finance/boxes', { session: admin })).body;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query("INSERT IGNORE INTO subscribers (id, tenant_id, name, phone, email, is_active, created_at) VALUES ('sub-bd', ?, 'عميل', '01000000077', 'bd@example.test', 1, UTC_TIMESTAMP())", [T]);
  await require('../../lib/tenantSettings').setTenantSetting('content', {
    'finance.payment_methods': 'خزنة الدقي||فودافون كاش 7722||فودافون كاش 1234||انستا باي 9999||فيزا الدقي',
  }, { tenantId: T, actorId: 'it' });
  await pay('pay-bd-1', 'فودافون كاش 7722', 500);
  await pay('pay-bd-2', 'فودافون كاش 1234', 300);
  await pay('pay-bd-3', 'فودافون كاش 1234', -300);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-bd-admin', role: 'ADMIN', name: 'المدير' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

const remove = (method, currency = 'EGP') => app.call('POST', '/api/admin/finance/boxes/remove', { session: admin, body: { method, currency } });

test('a box that never moved money is deleted from the boxes page and is off the list', { skip }, async () => {
  const res = await remove('انستا باي 9999');
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.result, 'deleted');
  assert.equal((await list()).includes('انستا باي 9999'), false);
  const shown = await boxes();
  assert.equal(JSON.stringify(shown).includes('انستا باي 9999'), false, 'it is not shown');
});

test('a box with history and nothing in it is archived: off the list, its payments kept', { skip }, async () => {
  const res = await remove('فودافون كاش 1234');
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.result, 'archived');
  assert.equal((await list()).includes('فودافون كاش 1234'), false);
  const [[kept]] = await pool.query("SELECT COUNT(*) AS n FROM payments WHERE tenant_id = ? AND payment_method = 'فودافون كاش 1234'", [T]);
  assert.equal(Number(kept.n), 2, 'history is never lost');
});

test('a box that holds money is refused in Arabic, saying how much and what to do — from the boxes page and from the settings list', { skip }, async () => {
  const res = await remove('فودافون كاش 7722');
  assert.equal(res.status, 409, res.text);
  assert.match(res.body.error, /500/);
  assert.match(res.body.error, /حوّل|صفّر/);
  // The settings save (PATCH /api/admin/content) runs this check first; that route answers the default tenant only, so the check is called here.
  const { assertRemovedBoxesEmpty } = require('../../lib/boxBalances');
  const current = (await list()).join('||');
  await assert.rejects(assertRemovedBoxesEmpty(pool, { tenantId: T, before: current, after: 'خزنة الدقي||فيزا الدقي' }),
    error => error.statusCode === 409 && /فودافون كاش 7722/.test(error.message) && /500/.test(error.message));
  assert.match(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', '..', 'routes', 'config.js'), 'utf8'), /assertRemovedBoxesEmpty\(pool/);
  assert.equal((await list()).includes('فودافون كاش 7722'), true, 'nothing changed');
});

test('a listed box whose shown name is not its typed name («خزنة الدقي» shown as «خزنة الدقي - كاش») is deleted too', { skip }, async () => {
  const res = await remove('خزنة الدقي - كاش');
  assert.equal(res.status, 200, res.text);
  assert.equal((await list()).includes('خزنة الدقي'), false);
});

test('removing empty boxes from the settings list passes the check', { skip }, async () => {
  const { assertRemovedBoxesEmpty } = require('../../lib/boxBalances');
  await assertRemovedBoxesEmpty(pool, { tenantId: T, before: (await list()).join('||'), after: 'فودافون كاش 7722' });
});
