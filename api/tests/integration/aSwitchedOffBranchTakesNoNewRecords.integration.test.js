'use strict';
/**
 * 17 Nov 2026, the owner: «فرع التجمع متقفل في الإعدادات وعملاء بيتسجلوا عليه». A branch switched off in الإعدادات ← الفروع (branches.is_active = 0, or Tagamoa
 * with no active row at all) takes no NEW client from a staff save, a conversion or a round booking (leads still collect on it, 18 Nov) — while what is already filed under
 * it stays, and is listed for the manager to move. Real MariaDB, the real handlers and libs. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-off-branch-it';
let pool; let capturePublicLead; let enabled; let records; let miscRouter;

async function clean() {
  for (const table of ['leads', 'subscribers', 'payments', 'branches']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
}
const setBranch = (key, active) => pool.query(
  `INSERT INTO branches (id, tenant_id, branch_key, slug, label, branch_type, is_active, internal_only) VALUES (?,?,?,?,?, 'physical', ?, 0)
   ON DUPLICATE KEY UPDATE is_active=VALUES(is_active)`, [`${T}-${key}`, T, key, key.toLowerCase(), key, active]);
const handler = (router, method, path) => router.stack.find(l => l.route?.path === path && l.route.methods[method]).route.stack.at(-1).handle;
async function call(method, path, body = {}) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await handler(miscRouter, method, path)({ query: {}, params: {}, body, tenantId: T, isSuperAdmin: true, staffRecord: null, headers: {}, ip: '1' }, res);
  return res;
}
const branchOf = async id => (await pool.query('SELECT branch FROM leads WHERE id=? AND tenant_id=?', [id, T]))[0][0]?.branch;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  ({ capturePublicLead } = require('../../lib/publicLead'));
  enabled = require('../../lib/enabledBranches');
  records = require('../../lib/disabledBranchRecords');
  miscRouter = require('../../routes/misc/disabledBranchRecords');
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await setBranch('DAQQI', 1);
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('Tagamoa with no active row is off; a branch with an inactive row is off; switching it on turns it on — except the stopped Tagamoa', { skip }, async () => {
  assert.equal(await enabled.isBranchDisabled('TAGAMOA', T), true, 'built in but hidden until turned on');
  assert.equal(await enabled.isBranchDisabled('الدقي', T), false, 'any spelling of an enabled branch');
  await setBranch('ONLINE_SAUDI', 0);
  assert.equal(await enabled.isBranchDisabled('SAUDI', T), true);
  await setBranch('ONLINE_SAUDI', 1);
  assert.equal(await enabled.isBranchDisabled('SAUDI', T), false, 'switching a branch on turns it on');
  // 26 Nov 2026, the owner: «التجمع واقف» — a settings row switched on does not reopen it.
  await setBranch('TAGAMOA', 1);
  assert.equal(await enabled.isBranchDisabled('التجمع', T), true);
  await setBranch('TAGAMOA', 0);
  assert.equal(await enabled.isBranchDisabled('TAGAMOA', T), true);
});

// 18 Nov 2026, the owner: «الليدز سيبها عادي… بنجمع ليدز عشان لما يفتح نكلمهم» — a lead keeps the closed branch; only clients are kept off it.
test('a public form that asks for the switched-off branch keeps the lead on it (collected for the opening); an enabled one is honoured', { skip }, async () => {
  const off = await capturePublicLead({ tenantId: T, name: 'منى', phone: '01012340001', branch: 'TAGAMOA', source: 'form' });
  assert.equal(await branchOf(off.id), 'TAGAMOA');
  const on = await capturePublicLead({ tenantId: T, name: 'هدى', phone: '01012340002', branch: 'DAQQI', source: 'form' });
  assert.equal(await branchOf(on.id), 'DAQQI');
});

test('what is already on the switched-off branch is kept and listed; the manager moves it, and only to a branch that is on', { skip }, async () => {
  await pool.query(
    `INSERT INTO leads (id, tenant_id, name, phone, source, status, branch, branch_id, hidden, created_at) VALUES ('off-l1', ?, 'ليد قديم', '01012340009', 'form', 'new', 'TAGAMOA', 'branch-tagamoa', 0, NOW())`, [T]);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, client_code, name, phone, branch, branch_id, is_active, created_at) VALUES ('off-s1', ?, 'OFF1', 'عميلة قديمة', '01012340010', 'TAGAMOA', 'branch-tagamoa', 1, NOW())`, [T]);
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, branch, branch_id, amount, currency, payment_type, method, date, status)
     VALUES ('off-p1', ?, 'off-s1', 'TAGAMOA', 'branch-tagamoa', 750, 'EGP', 'COURSE', 'CASH', NOW(), 'paid')`, [T]).catch(async () => {
    await pool.query(
      `INSERT INTO payments (id, tenant_id, subscriber_id, branch, branch_id, amount, currency, payment_type, date, status)
       VALUES ('off-p1', ?, 'off-s1', 'TAGAMOA', 'branch-tagamoa', 750, 'EGP', 'COURSE', NOW(), 'paid')`, [T]);
  });
  const report = await records.disabledBranchRecords(pool, T);
  assert.ok(report.branches.some(b => b.key === 'TAGAMOA'));
  assert.ok(report.counts.leads >= 1 && report.counts.clients === 1 && report.counts.payments === 1);
  assert.equal(report.paidByCurrency.EGP, 750);
  assert.ok(report.leads.some(l => l.id === 'off-l1') && report.clients.some(c => c.id === 'off-s1'));

  const listed = await call('get', '/api/admin/disabled-branch-records');
  assert.equal(listed.body.counts.clients, 1);

  const toOff = await call('post', '/api/admin/disabled-branch-records/move', { kind: 'clients', ids: ['off-s1'], toBranch: 'TAGAMOA' });
  assert.equal(toOff.statusCode, 400, 'never moved onto a branch that is off');
  const moved = await call('post', '/api/admin/disabled-branch-records/move', { kind: 'clients', ids: ['off-s1'], toBranch: 'DAQQI' });
  assert.equal(moved.body.moved, 1);
  const [[row]] = await pool.query("SELECT branch, branch_id FROM subscribers WHERE id='off-s1'");
  assert.deepEqual([row.branch, row.branch_id], ['DAQQI', 'branch-daqqi']);
  const [[pay]] = await pool.query("SELECT branch FROM payments WHERE id='off-p1'");
  assert.equal(pay.branch, 'TAGAMOA', 'the payment keeps the branch it was taken at');
  const again = await call('post', '/api/admin/disabled-branch-records/move', { kind: 'clients', ids: ['off-s1'], toBranch: 'DAQQI' });
  assert.equal(again.body.moved, 0, 'a record not on an off branch is not touched by this');
});

test('a staff member editing a record that is already on the switched-off branch is not blocked; moving one onto it is', { skip }, async () => {
  assert.equal(await enabled.movesOntoDisabledBranch('TAGAMOA', 'TAGAMOA', T), false);
  assert.equal(await enabled.movesOntoDisabledBranch('TAGAMOA', 'DAQQI', T), true);
  assert.equal(await enabled.movesOntoDisabledBranch('DAQQI', 'TAGAMOA', T), false);
  assert.equal(await enabled.movesOntoDisabledBranch(null, 'DAQQI', T), false);
});

// 6 Dec 2026 (U8): the stopped Tagamoa branch is not offered by the branch list even when its row in الإعدادات ← الفروع is switched on — the screens'
// pickers («رسالة للموظفين», «قاعدة العملاء»'s filter, the payment dialog) read this list.
test('the branch list leaves out the stopped Tagamoa branch even when its row is on', { skip }, async () => {
  await setBranch('TAGAMOA', 1);
  await setBranch('DAQQI', 1);
  await require("../../lib/db").cacheInvalidate(`branches:${T}`);
  const keys = (await require('../../lib/branchesRepo').listBranches(T)).map(row => row.branch_key);
  assert.ok(keys.includes('DAQQI'), 'the open branch is listed: ' + keys.join(','));
  assert.ok(!keys.includes('TAGAMOA'), 'the stopped branch is offered again');
});
