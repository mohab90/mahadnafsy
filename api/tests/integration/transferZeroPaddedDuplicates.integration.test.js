'use strict';
// Seed rows stand for data already in the database: they go in as they are, with the table links unchecked (migration 492 keys new writes only).
/**
 * «بنضيف تحويلات بصفر زيادة على اليمين أو الشمال» (owner, 23 Nov 2026). Real MariaDB.
 *  - A transfer whose number is an existing one with zeros added or taken off at either end is refused on create, edit and sheet import, in Arabic naming the
 *    transfer already there; a different number, and a short one, is accepted. The stored key (migration 434) is the key the code computes.
 *  - tools/remove-zero-padded-duplicate-transfers.cjs: dry run writes nothing; --apply backs up first, removes the extra ones, keeps the linked / shortest /
 *    oldest, never touches a linked one, a group of two linked ones, a group of different amounts or a short number; a second --apply is a no-op; the key
 *    it adds makes the database refuse the next one; --undo puts the table back as it was.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
process.env.AUDIT_HMAC_SECRET = process.env.AUDIT_HMAC_SECRET || 'integration-audit-secret-0123456789abcdef';
const { zeroStrippedKeyOf } = require('../../lib/transferReferenceKey');

const T = 'tenant-zeropad-it';
const OTHER = 'tenant-zeropad-other-it';
const TOOL = path.resolve(__dirname, '..', '..', 'tools', 'remove-zero-padded-duplicate-transfers.cjs');
let pool; let lib; let workDir;

const base = { amount: 900, currency: 'EGP', receivedOn: '2026-11-10', method: 'انستا باي 7720' };
const run = (...args) => execFileSync(process.execPath, [TOOL, '--tenant', T, ...args], { cwd: workDir, env: process.env, encoding: 'utf8' });
const rows = async () => JSON.stringify((await pool.query('SELECT * FROM incoming_transfers WHERE tenant_id IN (?) ORDER BY id', [[T, OTHER]]))[0]);
const ids = async () => (await pool.query('SELECT id FROM incoming_transfers WHERE tenant_id=? ORDER BY id', [T]))[0].map(row => row.id);
async function seed(id, reference, { amount = 500, createdAt = '2026-11-01 10:00:00', paymentId = null, tenant = T, by = 'المحاسب' } = {}) {
  await pool.query(
    `SET STATEMENT foreign_key_checks=0 FOR INSERT INTO incoming_transfers (id, tenant_id, amount, currency, method, reference, received_on, recorded_by_name, payment_id, created_at)
     VALUES (?,?,?,'EGP','فودافون كاش 7722',?, '2026-11-05', ?, ?, ?)`, [id, tenant, amount, reference, by, paymentId, createdAt]);
}
const clear = () => pool.query('DELETE FROM incoming_transfers WHERE tenant_id IN (?)', [[T, OTHER]]);
const dropLock = async () => { process.env.MAHAD_SCHEMA_MIGRATION_ACTIVE = '1'; try { await pool.query('ALTER TABLE incoming_transfers DROP INDEX uq_incoming_transfer_zero_key'); } catch { /* not there */ } finally { delete process.env.MAHAD_SCHEMA_MIGRATION_ACTIVE; } };

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  lib = require('../../lib/incomingTransfers');
  workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zeropad-'));
  await clear();
});
after(async () => {
  if (!ENABLED) return;
  await dropLock();
  await clear();
  await pool.end();
});

test('the key the database stores is the key the code computes', { skip }, async () => {
  const samples = ['123456', '0123456', '1234560', '01234560', ' 0123 456-0 ', '12345', '000000000', 'TX0012345', '0AB1234', '1230', 'ab12340'];
  for (const [index, reference] of samples.entries()) await seed(`zk-${index}`, reference, { createdAt: '2026-11-01 10:00:0' + (index % 10) });
  const [stored] = await pool.query('SELECT id, reference, reference_zero_key AS k FROM incoming_transfers WHERE tenant_id=? ORDER BY id', [T]);
  assert.equal(stored.length, samples.length);
  for (const row of stored) assert.equal(row.k, zeroStrippedKeyOf(row.reference), `«${row.reference}»`);
  await clear();
});

test('create, edit and sheet import refuse a number with zeros added or taken off, in Arabic, naming the one already there; other numbers are accepted', { skip }, async () => {
  await lib.recordTransfer(pool, { tenantId: T, transfer: { ...base, reference: '123456' }, actor: { name: 'المحاسب' } });
  for (const reference of ['0123456', '1234560', '01234560', ' 0123 456-0 ']) {
    await assert.rejects(
      lib.recordTransfer(pool, { tenantId: T, transfer: { ...base, method: 'فودافون كاش 7722', reference } }),
      error => error.code === 'TRANSFER_ZERO_DUPLICATE' && error.statusCode === 409 && /صفر زيادة/.test(error.message) && /123456/.test(error.message)
        && /انستا باي 7720/.test(error.message) && /٩٠٠/.test(error.message) && /2026-11-10/.test(error.message) && /المحاسب/.test(error.message),
      reference);
  }
  // an existing number with an extra zero, then the one without: also refused
  await lib.recordTransfer(pool, { tenantId: T, transfer: { ...base, reference: '7654320' } });
  await assert.rejects(lib.recordTransfer(pool, { tenantId: T, transfer: { ...base, reference: '765432' } }), error => error.code === 'TRANSFER_ZERO_DUPLICATE');
  // different numbers, a short number with zeros, a number with zeros inside: all fine
  for (const reference of ['123457', '1203456', '100', '1000', '0100', null]) {
    await lib.recordTransfer(pool, { tenantId: T, transfer: { ...base, reference } });
  }
  // another tenant is not compared
  await lib.recordTransfer(pool, { tenantId: OTHER, transfer: { ...base, reference: '0123456' } });

  const edited = await lib.recordTransfer(pool, { tenantId: T, transfer: { ...base, reference: '998877' } });
  await assert.rejects(lib.updateTransfer(pool, { tenantId: T, transferId: edited, transfer: { ...base, reference: '01234560' } }),
    error => error.code === 'TRANSFER_ZERO_DUPLICATE' && /123456/.test(error.message));
  await lib.updateTransfer(pool, { tenantId: T, transferId: edited, transfer: { ...base, amount: 950, reference: '998877' } });
  await lib.updateTransfer(pool, { tenantId: T, transferId: edited, transfer: { ...base, reference: '9988770' } }); // its own number, written with a zero

  const result = await lib.importTransfers(pool, { tenantId: T, transfers: [
    { ...base, reference: '0123456' }, { ...base, reference: '123456' }, { ...base, reference: '5544332' }] });
  assert.deepEqual({ created: result.created, existing: result.existing, failed: result.failed.length }, { created: 1, existing: 1, failed: 1 });
  assert.match(result.failed[0].error, /صفر زيادة/);
  assert.equal(result.failed[0].index, 0);
  await clear();
});

test('the tool: dry run writes nothing; --apply backs up, removes, locks; again is a no-op; --undo restores', { skip }, async () => {
  await dropLock();
  await clear();
  // A: padded left; B: padded right and both; D: the padded one is linked, so it stays; E: two linked; F: different amounts; G: short numbers; H: other tenant
  await seed('a-1', '123456'); await seed('a-2', '0123456', { createdAt: '2026-11-02 10:00:00' });
  await seed('b-1', '7777770', { createdAt: '2026-11-01 09:00:00' }); await seed('b-2', '777777', { createdAt: '2026-11-03 09:00:00' }); await seed('b-3', '07777770', { createdAt: '2026-11-02 09:00:00' });
  await seed('d-1', '445566', { createdAt: '2026-11-01 08:00:00' }); await seed('d-2', '04455660', { createdAt: '2026-11-04 08:00:00', paymentId: 'pay-d' });
  await seed('e-1', '556677', { paymentId: 'pay-e1' }); await seed('e-2', '5566770', { paymentId: 'pay-e2' });
  await seed('f-1', '667788', { amount: 500 }); await seed('f-2', '0667788', { amount: 600 });
  await seed('g-1', '1230'); await seed('g-2', '12300'); await seed('g-3', '123');
  await seed('h-1', '123456', { tenant: OTHER });
  await seed('i-1', '332211', { createdAt: '2026-11-01 07:00:00' }); await seed('i-2', '3322110', { createdAt: '2026-11-01 07:00:00' }); // same age: the shorter one stays
  const seeded = await rows();

  const dry = run();
  assert.equal(await rows(), seeded, 'a dry run changes nothing');
  assert.match(dry, /KEEP .*#a-1/);
  assert.match(dry, /REMOVE.*#a-2/);
  assert.match(dry, /different amounts — needs the accountant/);
  assert.match(dry, /two of them are tied to a payment or order — needs the accountant/);
  assert.ok(!/g-1|g-2|g-3|h-1/.test(dry), 'short numbers and other tenants are not listed');
  assert.equal(fs.readdirSync(workDir).length, 0, 'a dry run writes no file');

  const backup = path.join(workDir, 'backup.json');
  run('--apply', '--backup', backup);
  const kept = ['a-1', 'b-2', 'd-2', 'e-1', 'e-2', 'f-1', 'f-2', 'g-1', 'g-2', 'g-3', 'i-1'].sort();
  assert.deepEqual(await ids(), kept);
  const saved = JSON.parse(fs.readFileSync(backup, 'utf8'));
  assert.deepEqual(saved.rows.map(item => item.row.id).sort(), ['a-2', 'b-1', 'b-3', 'd-1', 'i-2']);
  const [[audit]] = await pool.query("SELECT COUNT(*) AS n FROM audit_logs WHERE tenant_id=? AND action='incoming_transfer.deleted' AND entity_id IN ('a-2','b-1','b-3','d-1','i-2')", [T]);
  assert.equal(Number(audit.n), 5);

  // the lock is not added while a group is left for the accountant, so this run left it off; settle the two blocked groups, then run again
  assert.equal((await pool.query("SELECT COUNT(*) AS n FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='incoming_transfers' AND index_name='uq_incoming_transfer_zero_key'"))[0][0].n, 0);
  const afterApply = await rows();
  const again = run('--apply', '--backup', path.join(workDir, 'second.json'));
  assert.equal(await rows(), afterApply, 'a second --apply changes nothing');
  assert.match(again, /removed 0 of 0/);
  assert.ok(!fs.existsSync(path.join(workDir, 'second.json')), 'nothing to remove, no backup');

  await pool.query("SET STATEMENT foreign_key_checks=0 FOR UPDATE incoming_transfers SET reference='667788x1' WHERE id='f-2'");
  await pool.query("DELETE FROM incoming_transfers WHERE id='e-2'");
  assert.match(run('--apply', '--backup', path.join(workDir, 'third.json')), /uq_incoming_transfer_zero_key added/);
  await assert.rejects(seed('z-1', '0556677'), error => error.code === 'ER_DUP_ENTRY' && /zero_key/.test(error.message), 'the database itself refuses the next one');
  await seed('z-2', '556688'); // a different number still goes in
  await pool.query("DELETE FROM incoming_transfers WHERE id='z-2'");

  // undo puts back exactly the rows the first --apply removed; the lock goes first (they would not fit under it)
  const before = await rows();
  const undoDry = run('--undo', backup);
  assert.equal(await rows(), before, 'a dry --undo changes nothing');
  assert.match(undoDry, /would restore #a-2/);
  run('--undo', backup, '--apply');
  const removedBefore = ['a-2', 'b-1', 'b-3', 'd-1', 'i-2'];
  assert.deepEqual(await ids(), [...kept.filter(id => id !== 'e-2'), ...removedBefore].sort());
  const restored = JSON.parse(await rows());
  for (const row of JSON.parse(seeded).filter(item => removedBefore.includes(item.id))) assert.deepEqual(restored.find(item => item.id === row.id), row, `${row.id} is as it was`);
  const [[lock]] = await pool.query("SELECT COUNT(*) AS n FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='incoming_transfers' AND index_name='uq_incoming_transfer_zero_key'");
  assert.equal(Number(lock.n), 0);
  run('--undo', backup, '--apply'); // twice: nothing more
  assert.equal((await ids()).length, kept.length - 1 + removedBefore.length);
});
