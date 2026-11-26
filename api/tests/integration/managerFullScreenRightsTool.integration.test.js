'use strict';
/**
 * 25 Nov 2026 (Hazem): tools/manager-full-screen-rights.cjs writes into a MANAGER's saved grid every ticked screen's actions and the keys of handling clients' money.
 * Dry run writes nothing; --apply keeps a backup and bumps the session; --undo puts the grid back; a non-manager is refused. Real MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { execFileSync, spawnSync } = require('node:child_process');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-manager-rights-it';
const GRID = ['view_dashboard', 'view_leads', 'view_financial', 'view_subscribers'];
let pool;
const TOOL = path.join(__dirname, '..', '..', 'tools', 'manager-full-screen-rights.cjs');
const tool = (...args) => execFileSync(process.execPath, [TOOL, '--tenant', T, ...args], { env: process.env, encoding: 'utf8' });
const grid = async () => JSON.parse((await pool.query("SELECT permissions_json FROM staff WHERE tenant_id = ? AND id = 'st-mr-hazem'", [T]))[0][0].permissions_json);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await require('./support/http').ensureTenant(pool, T);
  await pool.query('DELETE FROM staff WHERE tenant_id = ?', [T]);
  await pool.query(
    `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at, permissions_json) VALUES
       ('st-mr-hazem', ?, 'حازم', 'hazem-it@example.test', '1011110001', 'MANAGER', 1, '2025-01-01', ?),
       ('st-mr-acc', ?, 'محاسب', 'acc-it@example.test', '1011110002', 'ACCOUNTANT', 1, '2025-01-01', ?)`, [T, JSON.stringify(GRID), T, JSON.stringify(GRID)]);
});
after(async () => { if (ENABLED) await pool.end().catch(() => {}); });

test('dry run lists what he gains and writes nothing; --apply writes it with a backup; --undo puts it back', { skip }, async () => {
  const dry = tool('--staff', 'hazem-it@example.test');
  for (const key of ['manage_leads', 'manage_financial', 'manage_payments', 'confirm_transfers', 'approve_refunds', 'manage_subscribers', 'view_orders', 'manage_orders']) assert.ok(dry.includes(`+ ${key}`), key);
  assert.match(dry, /dry run/);
  assert.deepEqual(await grid(), GRID);
  const file = path.join(os.tmpdir(), `manager-rights-it-${process.pid}.json`);
  fs.rmSync(file, { force: true });
  assert.match(tool('--staff', 'st-mr-hazem', '--apply', '--backup', file), /applied/);
  const now = await grid();
  for (const key of [...GRID, 'manage_leads', 'manage_payments', 'confirm_transfers']) assert.ok(now.includes(key), key);
  assert.equal(now.includes('delete_leads'), true, 'the leads screen brings its delete (the owner, 26 Nov 2026)');
  assert.equal(now.includes('bulk_whatsapp'), false, 'bulk WhatsApp is not added');
  tool('--undo', file, '--apply');
  assert.deepEqual(await grid(), GRID);
  fs.rmSync(file, { force: true });
});

test('an account that is not a MANAGER is refused', { skip }, async () => {
  const run = spawnSync(process.execPath, [TOOL, '--tenant', T, '--staff', 'acc-it@example.test', '--apply'], { env: process.env, encoding: 'utf8' });
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /not MANAGER/);
});
