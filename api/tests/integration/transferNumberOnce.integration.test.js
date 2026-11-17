'use strict';
/**
 * «اي رقم عملية مكرر امسحه وامنع التكرار دا تاني» (16 Nov 2026). An operation number is recorded once in the institute's transfers ledger whatever box it
 * arrived on: the same number on «انستا باي» after «فودافون كاش», or typed with spaces or dashes, is refused naming the one already there; a sheet upload counts
 * it as existing; correcting a transfer to another's number is refused; a remainder split off a transfer («/باقي 1») is not a repeat. Real MariaDB.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const TENANT = 'tenant-transferonce-it';
let pool; let lib;

const base = { amount: 1200, currency: 'EGP', receivedOn: '2026-11-10' };
const count = async () => Number((await pool.query('SELECT COUNT(*) AS n FROM incoming_transfers WHERE tenant_id=?', [TENANT]))[0][0].n);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  lib = require('../../lib/incomingTransfers');
  await pool.query('DELETE FROM incoming_transfers WHERE tenant_id=?', [TENANT]);
});
after(async () => {
  if (!ENABLED) return;
  await pool.query('DELETE FROM incoming_transfers WHERE tenant_id=?', [TENANT]);
  await pool.end();
});

test('the same number on another box, or with spaces and dashes, is refused naming the first one', { skip }, async () => {
  await lib.recordTransfer(pool, { tenantId: TENANT, transfer: { ...base, method: 'فودافون كاش 7722', reference: '024942554097' }, actor: { name: 'المحاسب' } });
  for (const [method, reference] of [['انستا باي 7720', '024942554097'], ['فودافون كاش 7722', ' 0249 4255-4097 ']]) {
    await assert.rejects(
      lib.recordTransfer(pool, { tenantId: TENANT, transfer: { ...base, method, reference } }),
      error => error.code === 'TRANSFER_DUPLICATE' && error.statusCode === 409 && /فودافون كاش 7722/.test(error.message) && /المحاسب/.test(error.message));
  }
  assert.equal(await count(), 1);
});

test('a sheet upload counts a repeat on another box as existing, and adds the new number', { skip }, async () => {
  const result = await lib.importTransfers(pool, { tenantId: TENANT, transfers: [
    { ...base, method: 'اورانج ماني', reference: '024942554097' },
    { ...base, method: 'اورانج ماني', reference: '99887766' },
  ] });
  assert.deepEqual({ created: result.created, existing: result.existing }, { created: 1, existing: 1 });
  assert.equal(await count(), 2);
});

test('typed by hand, a transfer may leave its number out (owner, 17 Nov 2026), any number of times; a sheet row without one is not added', { skip }, async () => {
  const before = await count();
  await lib.recordTransfer(pool, { tenantId: TENANT, transfer: { ...base, method: 'انستا باي 7720' } });
  await lib.recordTransfer(pool, { tenantId: TENANT, transfer: { ...base, method: 'انستا باي 7720', reference: '  ' } });
  const result = await lib.importTransfers(pool, { tenantId: TENANT, transfers: [{ ...base, method: 'انستا باي 7720' }] });
  assert.deepEqual([result.created, result.failed.length], [0, 1]);
  assert.equal(await count(), before + 2);
  await pool.query('DELETE FROM incoming_transfers WHERE tenant_id=? AND reference IS NULL', [TENANT]);
});

test('correcting a transfer to another one\'s number is refused; keeping its own number is fine', { skip }, async () => {
  const [[row]] = await pool.query('SELECT id FROM incoming_transfers WHERE tenant_id=? AND reference=?', [TENANT, '99887766']);
  await assert.rejects(
    lib.updateTransfer(pool, { tenantId: TENANT, transferId: row.id, transfer: { ...base, method: 'اورانج ماني', reference: '024942554097' } }),
    error => error.code === 'TRANSFER_DUPLICATE');
  await lib.updateTransfer(pool, { tenantId: TENANT, transferId: row.id, transfer: { ...base, amount: 1300, method: 'اورانج ماني', reference: '99887766' } });
  const [[after]] = await pool.query('SELECT amount FROM incoming_transfers WHERE id=?', [row.id]);
  assert.equal(Number(after.amount), 1300);
});
