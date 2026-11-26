'use strict';
/**
 * 25 Nov 2026, the owner: one box typed under two names (here «فودافون كاش 1010» is «فودافون كاش 1079»), and the pound box shown as «البنك السعودي» is «فودافون كاش 4645». tools/rename-box.cjs renames a stored box so its
 * old payments, expenses and openings still count in the same box (the old name becomes an alias), refuses any change of a currency's total, and — where the old name is
 * a riyal box of its own and the pound box only showed under it through an old merge — undoes that merge alone. Dry run writes nothing; --undo puts everything back.
 * Real MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';

const A = 'tenant-rename-box-a';
const B = 'tenant-rename-box-b';
let pool;

const pay = (tenant, id, method, amount, currency = 'EGP') => pool.query(
  `INSERT INTO payments (id, tenant_id, subscriber_id, amount, currency, amount_egp, payment_type, payment_method, status, date)
   VALUES (?, ?, ?, ?, ?, ?, 'COURSE', ?, 'paid', UTC_TIMESTAMP())`, [id, tenant, `sub-${tenant}`, amount, currency, currency === 'EGP' ? amount : null, method]);
const setList = async (tenant, list) => require('../../lib/tenantSettings').setTenantSetting('content', { 'finance.payment_methods': list }, { tenantId: tenant, actorId: 'it' });
const boxes = async tenant => {
  const { listBoxes } = require('../../lib/boxBalances');
  return Object.fromEntries((await listBoxes(pool, { tenantId: tenant })).boxes.map(box => [`${box.method}|${box.currency}`, box.balance]));
};
const tool = (...args) => execFileSync(process.execPath, [path.join(__dirname, '..', '..', 'tools', 'rename-box.cjs'), ...args], { env: process.env, encoding: 'utf8' });

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  for (const tenant of [A, B]) {
    await require('./support/http').ensureTenant(pool, tenant);
    await pool.query("INSERT IGNORE INTO subscribers (id, tenant_id, name, phone, email, is_active, created_at) VALUES (?, ?, 'عميل', '01000000000', ?, 1, UTC_TIMESTAMP())", [`sub-${tenant}`, tenant, `${tenant}@example.test`]);
    await pool.query('DELETE FROM box_aliases WHERE tenant_id = ?', [tenant]);
    await pool.query('DELETE FROM box_balances WHERE tenant_id = ?', [tenant]);
    await pool.query('DELETE FROM payments WHERE tenant_id = ?', [tenant]);
  }
  await setList(A, 'فودافون كاش 1079||فودافون كاش 1010||فيزا الدقي');
  await pay(A, 'pay-rb-a1', 'فودافون كاش 1079', 1000);
  await pay(A, 'pay-rb-a2', 'فودافون كاش 1010', 400);
  await pool.query("INSERT INTO box_balances (tenant_id, method, currency, opening_amount, baseline_at) VALUES (?, 'فودافون كاش 1010', 'EGP', 250, NULL)", [A]);

  await setList(B, 'البنك السعودي||فودافون كاش 4645||انستا باي');
  await pool.query("INSERT INTO box_aliases (tenant_id, alias, target) VALUES (?, 'فودافون كاش 4645', 'البنك السعودي')", [B]);
  await pay(B, 'pay-rb-b1', 'فودافون كاش 4645', 700);
  await pay(B, 'pay-rb-b2', 'البنك السعودي', 300, 'SAR');
});
after(async () => { if (ENABLED) await pool.end().catch(() => {}); });

test('the dry run shows the change and writes nothing', { skip }, async () => {
  const out = tool('--tenant', A, '--from', 'فودافون كاش 1010', '--to', 'فودافون كاش 1079');
  assert.match(out, /dry run -- rolled back/);
  assert.match(out, /the list after: {2}فودافون كاش 1079\|\|فيزا الدقي/);
  const [[setting]] = await pool.query("SELECT config_json FROM tenant_settings WHERE tenant_id = ? AND section = 'content'", [A]);
  assert.match(JSON.stringify(setting.config_json), /فودافون كاش 1010/, 'the list is unchanged');
  const [aliases] = await pool.query('SELECT * FROM box_aliases WHERE tenant_id = ?', [A]);
  assert.equal(aliases.length, 0);
});

test('«فودافون كاش 1010» becomes «فودافون كاش 1079»: one box holding both boxes\' money, the old name an alias, the totals the same; undo puts it back', { skip }, async () => {
  const was = await boxes(A);
  assert.equal(was['فودافون كاش 1010|EGP'], 650);
  assert.equal(was['فودافون كاش 1079|EGP'], 1000);
  const file = path.join(os.tmpdir(), `rename-box-it-${process.pid}.json`);
  fs.rmSync(file, { force: true });
  const out = tool('--tenant', A, '--from', 'فودافون كاش 1010', '--to', 'فودافون كاش 1079', '--apply', '--backup', file);
  assert.match(out, /applied/);
  const now = await boxes(A);
  assert.equal(now['فودافون كاش 1010|EGP'], undefined, 'the old name is no box');
  const cash = Object.entries(now).filter(([key]) => key.endsWith('|EGP') && !key.startsWith('فيزا') && !key.startsWith('Paymob'));
  assert.equal(cash.length, 1, JSON.stringify(now));
  assert.equal(cash[0][1], 1650, 'the 1000 + 400 typed under each name + the 250 opening of the old one');
  const [[alias]] = await pool.query('SELECT target FROM box_aliases WHERE tenant_id = ? AND alias = ?', [A, 'فودافون كاش 1010']);
  assert.equal(alias.target, 'فودافون كاش 1079');
  const [[audit]] = await pool.query("SELECT COUNT(*) AS n FROM audit_logs WHERE tenant_id = ? AND action = 'finance.box_renamed'", [A]).catch(() => [[{ n: -1 }]]);
  assert.notEqual(audit.n, 0, 'an audit row was written');

  tool('--undo', file, '--apply');
  const back = await boxes(A);
  assert.equal(back['فودافون كاش 1010|EGP'], 650);
  assert.equal(back['فودافون كاش 1079|EGP'], 1000);
  fs.rmSync(file, { force: true });
});

test('a pound box shown as «البنك السعودي» through an old merge goes back to «فودافون كاش 4645»; the riyal bank keeps its riyals', { skip }, async () => {
  const was = await boxes(B);
  assert.equal(was['فودافون كاش 4645|EGP'], 700, 'the code no longer follows a merge into another currency (lib/boxCatalog.js); the tool takes the stale alias away');
  assert.equal(was['البنك السعودي|SAR'], 300);
  const file = path.join(os.tmpdir(), `rename-box-it-b-${process.pid}.json`);
  fs.rmSync(file, { force: true });
  const out = tool('--tenant', B, '--from', 'البنك السعودي', '--to', 'فودافون كاش 4645', '--currency', 'EGP', '--apply', '--backup', file);
  assert.match(out, /only the old merge/);
  const [left] = await pool.query('SELECT * FROM box_aliases WHERE tenant_id = ?', [B]);
  assert.equal(left.length, 0, 'the stale alias is gone');
  const now = await boxes(B);
  assert.equal(now['فودافون كاش 4645|EGP'], 700);
  assert.equal(now['البنك السعودي|EGP'], undefined);
  assert.equal(now['البنك السعودي|SAR'], 300, 'the riyal box is untouched');
  const [[setting]] = await pool.query("SELECT config_json FROM tenant_settings WHERE tenant_id = ? AND section = 'content'", [B]);
  assert.match(JSON.stringify(setting.config_json), /البنك السعودي/, 'the riyal box stays on the list');
  fs.rmSync(file, { force: true });
});

test('the list rule: the old name gives its place to the new one, or just goes when the new one is listed', () => {
  const { renamedList } = require('../../tools/rename-box.cjs');
  assert.deepEqual(renamedList(['كاش', 'فودافون كاش 1010', 'فيزا الدقي'], 'فودافون كاش 1010', 'فودافون كاش 1079'), ['كاش', 'فودافون كاش 1079', 'فيزا الدقي']);
  assert.deepEqual(renamedList(['فودافون كاش 1079', 'فودافون كاش 1010'], 'فودافون كاش 1010', 'فودافون كاش 1079'), ['فودافون كاش 1079']);
});
