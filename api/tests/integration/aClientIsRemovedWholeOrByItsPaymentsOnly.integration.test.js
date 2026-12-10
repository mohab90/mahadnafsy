'use strict';
/**
 * 9 Dec 2026, the owner: deleting a client must ask «العميل كله ولا الدفعات بس», and the delete answered «حصل خطأ في السيرفر».
 * POST /api/admin/subscribers/:id/remove { scope: 'payments' | 'client', reason }: all or nothing, one path for the payments (lib/paymentRemoval.js).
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

const T = 'tenant-clientremove-it';
let pool; let app; let admin; let sales;

const client = (id, phone) => pool.query(
  `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at)
   VALUES (?, ?, 'عميل الحذف', ?, ?, 'ONLINE_EGYPT', 'branch-online-egypt', 1, UTC_TIMESTAMP())`, [id, T, phone, `${id}@example.test`]);
const payment = (id, subscriberId, extra = {}) => pool.query(
  `INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, payment_type, payment_method, status, source, \`date\`, created_at)
   VALUES (?, ?, ?, ?, ?, 'EGP', 'OTHER', 'cash', 'paid', ?, UTC_TIMESTAMP(), UTC_TIMESTAMP())`, [id, T, subscriberId, extra.amount ?? 500, extra.amount ?? 500, extra.source || null]);
const remove = (id, body, session = admin) => app.call('POST', `/api/admin/subscribers/${id}/remove`, { session, body });
const alive = async id => (await pool.query('SELECT COUNT(*) AS n FROM payments WHERE tenant_id=? AND subscriber_id=? AND deleted_at IS NULL', [T, id]))[0][0].n;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-cr-admin', role: 'ADMIN', name: 'المدير' });
  sales = await signInStaff(pool, app, { tenantId: T, id: 'st-cr-sales', role: 'SALES', name: 'سيلز' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('it asks which one and why: no scope or no reason is refused and nothing is touched', { skip }, async () => {
  await client('sub-cr-0', '01055500000'); await payment('pay-cr-0', 'sub-cr-0');
  assert.equal((await remove('sub-cr-0', { reason: 'x' })).status, 400);
  assert.equal((await remove('sub-cr-0', { scope: 'everything', reason: 'x' })).status, 400);
  assert.equal((await remove('sub-cr-0', { scope: 'client' })).status, 400);
  assert.equal(await alive('sub-cr-0'), 1);
});

test('payments only: every payment goes, the client stays', { skip }, async () => {
  await client('sub-cr-1', '01055500001'); await payment('pay-cr-1a', 'sub-cr-1'); await payment('pay-cr-1b', 'sub-cr-1', { amount: 700 });
  const answer = await remove('sub-cr-1', { scope: 'payments', reason: 'اتسجلت غلط' });
  assert.equal(answer.status, 200, answer.text);
  assert.equal(answer.body.removedPayments, 2);
  assert.equal(answer.body.archived, false);
  assert.equal(await alive('sub-cr-1'), 0);
  const [[row]] = await pool.query("SELECT deleted_at FROM subscribers WHERE tenant_id=? AND id='sub-cr-1'", [T]);
  assert.equal(row.deleted_at, null, 'the client is still there');
});

test('the whole client: the payments go and the client is archived', { skip }, async () => {
  await client('sub-cr-2', '01055500002'); await payment('pay-cr-2', 'sub-cr-2');
  const answer = await remove('sub-cr-2', { scope: 'client', reason: 'عميل مكرر' });
  assert.equal(answer.status, 200, answer.text);
  assert.equal(answer.body.archived, true);
  assert.equal(await alive('sub-cr-2'), 0);
  const [[row]] = await pool.query("SELECT deleted_at, is_active FROM subscribers WHERE tenant_id=? AND id='sub-cr-2'", [T]);
  assert.ok(row.deleted_at);
});

test('a payment that cannot be taken out stops everything: nothing is half done', { skip }, async () => {
  await client('sub-cr-3', '01055500003'); await payment('pay-cr-3a', 'sub-cr-3'); await payment('pay-cr-3b', 'sub-cr-3', { amount: -200, source: 'refund' });
  const answer = await remove('sub-cr-3', { scope: 'client', reason: 'تجربة' });
  assert.equal(answer.status, 409, answer.text);
  assert.match(answer.body.error, /ولا حاجة اتمسحت/);
  assert.equal(await alive('sub-cr-3'), 2, 'both payments are still there');
  const [[row]] = await pool.query("SELECT deleted_at FROM subscribers WHERE tenant_id=? AND id='sub-cr-3'", [T]);
  assert.equal(row.deleted_at, null, 'and the client was not archived');
});

test('a client with no payments is archived without the money right; a seller who is not on the delete list is refused', { skip }, async () => {
  await client('sub-cr-4', '01055500004');
  const refused = await remove('sub-cr-4', { scope: 'client', reason: 'x' }, sales);
  assert.ok([403].includes(refused.status), refused.text);
  const done = await remove('sub-cr-4', { scope: 'client', reason: 'مكرر' });
  assert.equal(done.status, 200, done.text);
  assert.equal(done.body.removedPayments, 0);
});

test('the register delete still works and the money of a deleted payment is out of the client', { skip }, async () => {
  await client('sub-cr-5', '01055500005'); await payment('pay-cr-5', 'sub-cr-5');
  const gone = await app.call('DELETE', '/api/admin/payments/pay-cr-5', { session: admin, body: { reason: 'اتسجلت غلط' } });
  assert.equal(gone.status, 200, gone.text);
  assert.equal(await alive('sub-cr-5'), 0);
});

// 10 Dec 2026, the owner, as admin: «تعذّر الحذف — ولا حاجة اتمسحت». The live log: «Lead not found» from archiveSubscriber → reopenLeadOfArchivedClient →
// transitionLead. The client's lead was hidden (as 458 live clients' converted leads are), so the archive's lead step threw and rolled the delete back.
test('a client whose lead is hidden is deleted (archived), and the lead goes back to the pipeline still hidden', { skip }, async () => {
  await pool.query("INSERT INTO leads (id, tenant_id, name, email, phone, source, status, branch, hidden, created_at) VALUES ('lead-cr-6', ?, 'ليد مخفي', '', '1055500006', 'MANUAL', 'converted', 'ONLINE_EGYPT', 1, NOW())", [T]);
  await client('sub-cr-6', '01055500006'); await payment('pay-cr-6', 'sub-cr-6');
  await pool.query("UPDATE subscribers SET lead_id='lead-cr-6' WHERE tenant_id=? AND id='sub-cr-6'", [T]);
  const answer = await remove('sub-cr-6', { scope: 'client', reason: 'عميل مكرر' });
  assert.equal(answer.status, 200, answer.text);
  assert.equal(answer.body.archived, true);
  assert.equal(await alive('sub-cr-6'), 0);
  const [[row]] = await pool.query("SELECT deleted_at FROM subscribers WHERE tenant_id=? AND id='sub-cr-6'", [T]);
  assert.ok(row.deleted_at, 'the client is in the archive');
  const [[lead]] = await pool.query("SELECT status, hidden FROM leads WHERE tenant_id=? AND id='lead-cr-6'", [T]);
  assert.equal(lead.status, 'new');
  assert.equal(Number(lead.hidden), 1, 'hidden stays hidden');
  const [[kept]] = await pool.query("SELECT COUNT(*) AS n FROM payments WHERE tenant_id=? AND id='pay-cr-6'", [T]);
  assert.equal(kept.n, 1, 'the payment row is kept (voided), never erased');
});
