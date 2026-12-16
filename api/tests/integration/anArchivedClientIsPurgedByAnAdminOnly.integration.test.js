'use strict';
/**
 * 16 Dec 2026, the owner: «تمام بس بردو عاوز يكون في مسح نهائي بعد الارشفه صلاحيه للادمن فقط».
 * POST /api/admin/subscribers/:id/purge { reason, confirm }: only an archived client, only an admin, with a reason and the client's code typed back.
 * Every personal field goes, the money stays with no name on it, and the client leaves the archive for good. Real MariaDB, over HTTP.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-purge-it';
let pool; let app; let admin; let sales;

const client = (id, code, archived) => pool.query(
  `INSERT INTO subscribers (id, tenant_id, name, phone, email, client_code, branch, is_active, deleted_at, created_at)
   VALUES (?, ?, 'عميل المسح', ?, ?, ?, 'ONLINE_EGYPT', ?, ${archived ? 'NOW()' : 'NULL'}, UTC_TIMESTAMP())`,
  [id, T, `0105${code.replace(/\D/g, '').padStart(7, '0')}`, `${id}@example.test`, code, archived ? 0 : 1]);
const purge = (id, body, session = admin) => app.call('POST', `/api/admin/subscribers/${id}/purge`, { session, body });
const row = async id => (await pool.query('SELECT name, phone, email, purged_at, purged_by, deleted_at FROM subscribers WHERE tenant_id=? AND id=?', [T, id]))[0][0];

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-pg-admin', role: 'ADMIN', name: 'المدير' });
  sales = await signInStaff(pool, app, { tenantId: T, id: 'st-pg-sales', role: 'SALES', name: 'سيلز', permissions: ['delete_subscribers', 'view_subscribers'] });
});
after(async () => {
  if (!ENABLED) return;
  for (const table of ['activity_logs', 'payments', 'subscribers']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('someone who is not an admin cannot purge, even with the delete permission', { skip }, async () => {
  await client('sub-pg-1', 'PG1', true);
  const answer = await purge('sub-pg-1', { reason: 'مكرر', confirm: 'PG1' }, sales);
  assert.equal(answer.status, 403, answer.text);
  assert.equal((await row('sub-pg-1')).name, 'عميل المسح');
});

test('only an archived client: a client still in the list is refused', { skip }, async () => {
  await client('sub-pg-2', 'PG2', false);
  const answer = await purge('sub-pg-2', { reason: 'مكرر', confirm: 'PG2' });
  assert.equal(answer.status, 409, answer.text);
  assert.equal(answer.body.code, 'NOT_ARCHIVED');
  assert.equal((await row('sub-pg-2')).name, 'عميل المسح');
});

test('it needs a reason and the code typed back, and touches nothing otherwise', { skip }, async () => {
  await client('sub-pg-3', 'PG3', true);
  assert.equal((await purge('sub-pg-3', { confirm: 'PG3' })).status, 400);
  const wrong = await purge('sub-pg-3', { reason: 'مكرر', confirm: 'PG9' });
  assert.equal(wrong.status, 400);
  assert.equal(wrong.body.code, 'CONFIRM_MISMATCH');
  assert.equal((await row('sub-pg-3')).purged_at, null);
});

test('an admin purges: the personal data goes, the payment stays, the archive no longer lists it and it cannot be restored', { skip }, async () => {
  await client('sub-pg-4', 'PG4', true);
  await pool.query(
    "INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, payment_type, payment_method, status, date) VALUES ('pay-pg-4', ?, 'sub-pg-4', 900, 900, 'EGP', 'COURSE', 'CASH', 'paid', NOW())", [T]);
  const answer = await purge('sub-pg-4', { reason: 'بيانات تجربة', confirm: 'PG4' });
  assert.equal(answer.status, 200, answer.text);
  const after = await row('sub-pg-4');
  assert.equal(after.name, '[deleted]');
  assert.equal(after.phone, null);
  assert.notEqual(after.email, 'sub-pg-4@example.test');
  assert.ok(after.purged_at, 'marked purged');
  assert.ok(after.purged_by, 'says who purged it');
  const [[money]] = await pool.query("SELECT amount, deleted_at FROM payments WHERE tenant_id=? AND id='pay-pg-4'", [T]);
  assert.equal(Number(money.amount), 900);
  assert.equal(money.deleted_at, null, 'the money stays in the books');
  const [[log]] = await pool.query("SELECT label, actor FROM activity_logs WHERE tenant_id=? AND entity_id='sub-pg-4' AND action='purged'", [T]);
  assert.match(log.label, /بيانات تجربة/);
  const archive = await app.call('GET', '/api/admin/subscribers/archived', { session: admin });
  assert.equal(archive.status, 200, archive.text);
  assert.ok(!archive.body.some(item => item.id === 'sub-pg-4'), 'gone from the archive');
  assert.equal((await app.call('POST', '/api/admin/subscribers/sub-pg-4/restore', { session: admin })).status, 404);
  assert.equal((await purge('sub-pg-4', { reason: 'تاني', confirm: 'PG4' })).status, 404, 'a second purge finds nobody');
});
