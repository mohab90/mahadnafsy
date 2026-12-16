'use strict';
/**
 * 13 Dec 2026, the owner: «اه خلي كل الإيصال مع بعضه» (QA items 2, 8 and 78). A receipt of several items — a course and its carnet, a book — is saved in
 * one transaction: one item refused, none is saved and the desk is told which; sent again after a lost answer, it is found saved, not saved twice.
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

const T = 'tenant-receipt-whole-it';
const COURSE = 'co-rw-1';
let pool; let app; let admin;
const item = (id, extra = {}) => ({ id, amount: 1000, currency: 'EGP', courseId: COURSE, paymentType: 'COURSE', paymentMethod: 'خزنة الدقي - كاش', status: 'pending', at: '2026-12-12', ...extra });
const receipt = (subscriberId, payments) => app.call('POST', '/api/admin/subscriber-payments/receipt', { session: admin, body: { subscriber_id: subscriberId, payments } });
const paymentsOf = async subscriberId => (await pool.query('SELECT id, payment_type, amount FROM payments WHERE tenant_id = ? AND subscriber_id = ? ORDER BY id', [T, subscriberId]))[0];

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, title_en, description, short_description, instructor, thumbnail, category, type, price_egp)
     VALUES (?, ?, 'دبلومة', 'Diploma', '', '', '', '', 'GENERAL', 'RECORDED', 3000)`, [COURSE, T]);
  for (const [id, phone] of [['sub-rw-1', '01044420001'], ['sub-rw-2', '01044420002'], ['sub-rw-3', '01044420003']]) {
    await pool.query(
      `INSERT INTO subscribers (id, tenant_id, name, name_en, phone, branch, branch_id, is_active, created_at)
       VALUES (?, ?, 'منى أحمد', 'Mona Ahmed Hassan', ?, 'ONLINE_EGYPT', 'branch-online-egypt', 1, UTC_TIMESTAMP())`, [id, T, phone]);
  }
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-rw-admin', role: 'ADMIN', name: 'المدير' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('a receipt whose second item is refused saves nothing, and says which item and why', { skip }, async () => {
  const res = await receipt('sub-rw-1', [item('rw-1-a'), item('rw-1-b', { paymentType: 'BOOK', courseId: undefined, itemTitle: 'كتاب', amount: 0 })]);
  assert.equal(res.status, 400, res.text);
  assert.equal(res.body.code, 'AMOUNT_INVALID');
  assert.equal(res.body.item, 2);
  assert.equal(res.body.savedNone, true);
  assert.match(res.body.error, /البند 2 من 2/);
  assert.match(res.body.error, /ماتسجلش أي بند/);
  assert.deepEqual(await paymentsOf('sub-rw-1'), [], 'the first item was not kept alone');
  // Corrected and sent again, the same ids are saved — not refused as a duplicate.
  const again = await receipt('sub-rw-1', [item('rw-1-a'), item('rw-1-b', { paymentType: 'BOOK', courseId: undefined, itemTitle: 'كتاب', amount: 150 })]);
  assert.equal(again.status, 200, again.text);
  assert.deepEqual((await paymentsOf('sub-rw-1')).map(row => [row.id, Number(row.amount)]), [['rw-1-a', 1000], ['rw-1-b', 150]]);
});

test('a whole receipt is saved together, each item its own payment with its own answer', { skip }, async () => {
  const res = await receipt('sub-rw-2', [item('rw-2-a'), item('rw-2-b', { paymentType: 'BOOK', courseId: undefined, itemTitle: 'كتاب الإرشاد', amount: 200 })]);
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.ok, true);
  assert.deepEqual(res.body.items.map(answer => answer.id), ['rw-2-a', 'rw-2-b']);
  assert.equal(res.body.subscriberId, 'sub-rw-2');
  assert.deepEqual((await paymentsOf('sub-rw-2')).map(row => row.payment_type), ['COURSE', 'BOOK']);
});

test('sent again after its answer was lost, the receipt is found saved and not saved twice', { skip }, async () => {
  const payments = [item('rw-3-a'), item('rw-3-b', { paymentType: 'BOOK', courseId: undefined, itemTitle: 'كتاب', amount: 120 })];
  assert.equal((await receipt('sub-rw-3', payments)).status, 200);
  const again = await receipt('sub-rw-3', payments);
  assert.equal(again.status, 200, again.text);
  assert.equal(again.body.recovered, true);
  assert.deepEqual(again.body.items.map(answer => answer.id), ['rw-3-a', 'rw-3-b']);
  assert.equal((await paymentsOf('sub-rw-3')).length, 2);
});

test('a receipt with no items, too many, or items without their own ids is refused before anything is written', { skip }, async () => {
  assert.equal((await receipt('sub-rw-3', [])).body.code, 'RECEIPT_ITEMS_INVALID');
  assert.equal((await receipt('sub-rw-3', Array.from({ length: 21 }, (_, index) => item(`rw-many-${index}`)))).body.code, 'RECEIPT_ITEMS_INVALID');
  assert.equal((await receipt('sub-rw-3', [item('rw-same'), item('rw-same')])).body.code, 'RECEIPT_ITEM_ID_REQUIRED');
  assert.equal((await receipt('sub-rw-3', [{ amount: 10 }])).body.code, 'RECEIPT_ITEM_ID_REQUIRED');
});
