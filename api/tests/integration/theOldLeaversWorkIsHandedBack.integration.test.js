'use strict';
/**
 * 9 Dec 2026: accounts closed before «داتا متابعة» existed kept their work (228 open leads on five deleted sales accounts, 70 clients on three closed ones).
 * api/tools/hand-back-leavers-work.cjs hands it back through the same handBackWork as leaving does now: a dry run writes nothing; --apply moves the open
 * leads and the clients to the pool with the leaver's mark, leaves a won lead with its seller, and saves the old owners to a file first.
 * An owner with no staff row at all is handed back too (10 Dec 2026: 331 clients on live named a customer-service id no staff row has).
 * Real MariaDB; the tool runs as the owner would run it, as a separate process.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-old-leavers-it';
const TOOL = path.join(__dirname, '..', '..', 'tools', 'hand-back-leavers-work.cjs');
let pool; let cwd;

async function clean() {
  for (const table of ['tasks', 'lead_timeline', 'activity_logs', 'leads', 'subscribers', 'staff']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  }
}
const run = (...extra) => execFileSync(process.execPath, [TOOL, T, ...extra], { cwd, env: process.env, encoding: 'utf8' });

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'old-leavers-'));
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query(
    `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at, deleted_at) VALUES
       ('ol-gone', ?, 'إيمان', 'gone-ol@example.test', '1019600001', 'SALES', 0, '2024-01-01', '2026-10-01'),
       ('ol-here', ?, 'سما', 'here-ol@example.test', '1019600002', 'SALES', 1, '2024-01-01', NULL)`, [T, T]);
  await pool.query(
    `INSERT INTO leads (id, tenant_id, name, phone, source, status, assigned_sales_id, assigned_sales_name) VALUES
       ('ol-open', ?, 'ليد مفتوح', '1019601001', 'test', 'contacted', 'ol-gone', 'إيمان'),
       ('ol-won', ?, 'ليد اشترك', '1019601002', 'test', 'won', 'ol-gone', 'إيمان'),
       ('ol-mine', ?, 'ليد سما', '1019601003', 'test', 'new', 'ol-here', 'سما')`, [T, T, T]);
  // Work on an id no staff row has (deleted long ago): an open lead and two clients of customer service, one of them carrying another name
  // (as one of mariam's 144 clients on live says wafaa).
  await pool.query(
    `INSERT INTO leads (id, tenant_id, name, phone, source, status, assigned_cs_id, assigned_cs_name) VALUES
       ('ol-ghost-lead', ?, 'ليد فاطمة', '1019601004', 'test', 'contacted', 'ol-ghost', 'فاطمة')`, [T]);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, is_active, assigned_cs_id, assigned_cs_name, created_at) VALUES
       ('ol-ghost-client', ?, 'عميلة فاطمة', '1019601005', 1, 'ol-ghost', 'فاطمة', UTC_TIMESTAMP()),
       ('ol-ghost-client-2', ?, 'عميلة تانية', '1019601006', 1, 'ol-ghost', 'وفاء', UTC_TIMESTAMP())`, [T, T]);
});
after(async () => {
  if (!ENABLED) return;
  await clean();
  await pool.end().catch(() => {});
});

const lead = async id => (await pool.query('SELECT assigned_sales_id, followup_pool_at, followup_pool_from FROM leads WHERE tenant_id=? AND id=?', [T, id]))[0][0];
const one = async (sql, params) => (await pool.query(sql, params))[0][0];

test('a dry run names the closed account and its work and writes nothing', { skip }, async () => {
  const out = run();
  assert.match(out, /إيمان \(SALES\): 1 leads/);
  assert.match(out, /فاطمة \(NO STAFF ROW\): 1 leads, 2 clients/, 'an owner no staff row answers to is listed by the name most of the rows carry');
  assert.doesNotMatch(out, /سما/, 'an active colleague is not a leaver');
  assert.equal((await lead('ol-open')).assigned_sales_id, 'ol-gone');
  assert.equal((await one('SELECT assigned_cs_id FROM subscribers WHERE id=?', ['ol-ghost-client'])).assigned_cs_id, 'ol-ghost');
  assert.equal(fs.readdirSync(cwd).length, 0, 'no backup without --apply');
});

test('--apply saves the old owners, then the open lead waits in «داتا متابعة» with her mark; the won lead and the colleague\'s lead stay', { skip }, async () => {
  const out = run('--apply');
  assert.match(out, /0 closed accounts still hold work/);
  const backup = fs.readdirSync(cwd).find(name => name.startsWith('hand-back-leavers-work-'));
  assert.ok(backup, 'the old owners are saved first');
  assert.ok(JSON.parse(fs.readFileSync(path.join(cwd, backup), 'utf8')).leads.some(row => row.id === 'ol-open' && row.assigned_sales_id === 'ol-gone'));
  const open = await lead('ol-open');
  assert.equal(open.assigned_sales_id, null);
  assert.ok(open.followup_pool_at);
  assert.equal(open.followup_pool_from, 'ol-gone');
  assert.equal((await lead('ol-won')).assigned_sales_id, 'ol-gone', 'a won lead keeps its seller');
  assert.equal((await lead('ol-mine')).assigned_sales_id, 'ol-here');
  const [[trail]] = await pool.query("SELECT COUNT(*) n FROM lead_timeline WHERE tenant_id=? AND lead_id='ol-open' AND event_type='follow_up_pool'", [T]);
  assert.equal(Number(trail.n), 1, 'the move is in the lead\'s timeline');
  const ghostClient = await one('SELECT assigned_cs_id, assigned_cs_name, followup_pool_at, followup_pool_from FROM subscribers WHERE id=?', ['ol-ghost-client']);
  assert.equal(ghostClient.assigned_cs_id, null, 'the client of an id with no staff row waits in «داتا متابعة»');
  assert.equal(ghostClient.assigned_cs_name, null);
  assert.ok(ghostClient.followup_pool_at);
  assert.equal(ghostClient.followup_pool_from, 'ol-ghost');
  assert.equal((await one('SELECT assigned_cs_id FROM subscribers WHERE id=?', ['ol-ghost-client-2'])).assigned_cs_id, null);
  const ghostLead = await one('SELECT assigned_cs_id, followup_pool_from FROM leads WHERE id=?', ['ol-ghost-lead']);
  assert.deepEqual({ ...ghostLead }, { assigned_cs_id: null, followup_pool_from: 'ol-ghost' });
  const ghostTrail = await one("SELECT description FROM lead_timeline WHERE tenant_id=? AND lead_id='ol-ghost-lead' AND event_type='follow_up_pool'", [T]);
  assert.match(ghostTrail.description, /فاطمة/, 'the timeline names the person most of the rows carry');
  assert.ok(JSON.parse(fs.readFileSync(path.join(cwd, backup), 'utf8')).clients.some(row => row.id === 'ol-ghost-client' && row.assigned_cs_id === 'ol-ghost'));
});
