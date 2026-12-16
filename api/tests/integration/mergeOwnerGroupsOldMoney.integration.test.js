'use strict';
// 16 Dec 2026, the owner on سمر محمد محمود (old money on one course in two files, 2800 and 1300): «أسيب ٢٨٠٠ بس». tools/merge-duplicate-clients.cjs
// --owner-groups: without --old-money=larger such a group fails and nothing changes; with it the kept file holds the larger figure, the payments all move,
// and the undo puts both files' old money back as it was.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-merge-old-money-it';
let pool; let tool; let backupDir;

const prior = async () => (await pool.query('SELECT subscriber_id AS s, item_key AS k, prior_paid AS p FROM client_item_money WHERE tenant_id=? ORDER BY s, k', [T]))[0]
  .map(row => `${row.s}:${row.k}:${Number(row.p)}`);
const open = async id => (await pool.query('SELECT deleted_at FROM subscribers WHERE tenant_id=? AND id=?', [T, id]))[0][0].deleted_at === null;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  tool = require('../../tools/merge-duplicate-clients.cjs');
  backupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'merge-old-money-'));
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('om-c1', ?, 'الصحة النفسية', '', '', '', '', 'GENERAL', 'RECORDED', 6000), ('om-c2', ?, 'الإرشاد', '', '', '', '', 'GENERAL', 'RECORDED', 3000)", [T, T]);
  await pool.query('INSERT INTO subscribers (id, tenant_id, client_code, name, phone, branch, is_active, created_at) VALUES ?', [[
    ['om-a', T, 'OM1', 'سمر محمد محمود', '01055556666', 'DAQQI', 1, '2025-01-01'],
    ['om-b', T, 'OM2', 'سمر محمد محمود', '01077778888', 'DAQQI', 1, '2025-06-01'],
  ]]);
  await pool.query("INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, payment_type, payment_method, status, date, course_id, course_expected) VALUES ('om-p1', ?, 'om-a', 500, 500, 'EGP', 'COURSE', 'CASH', 'paid', '2026-11-01', 'om-c2', 3000)", [T]);
  await pool.query("INSERT INTO client_item_money (tenant_id, subscriber_id, item_key, prior_paid) VALUES (?, 'om-a', 'om-c1', 2800), (?, 'om-a', 'om-c2', 2520), (?, 'om-b', 'om-c1', 1300)", [T, T, T]);
});
after(async () => {
  if (!ENABLED) return;
  for (const t of ['payments', 'enrollments', 'client_item_money', 'activity_logs', 'client_list_facts', 'subscribers', 'courses']) await pool.query(`DELETE FROM ${t} WHERE tenant_id=?`, [T]).catch(() => {});
  await pool.end();
  fs.rmSync(backupDir, { recursive: true, force: true });
});

test('owner group with old money on the same course: fails without --old-money=larger, nothing changes', { skip }, async () => {
  const done = await tool.applyMerges(pool, { tenantId: T, options: { ownerGroups: [['OM1', 'OM2']] }, backupDir });
  assert.equal(done.failed.length, 1);
  assert.match(done.failed[0].error, /money would not add up/);
  assert.ok(await open('om-b'));
  assert.deepEqual(await prior(), ['om-a:om-c1:2800', 'om-a:om-c2:2520', 'om-b:om-c1:1300']);
});

test('with --old-money=larger the kept file holds 2800, the payment stays, and the undo puts 1300 back', { skip }, async () => {
  const done = await tool.applyMerges(pool, { tenantId: T, options: { ownerGroups: [['OM1', 'OM2']], largerOldMoney: true }, backupDir });
  assert.equal(done.failed.length, 0, JSON.stringify(done.failed));
  assert.equal(done.closed, 1);
  assert.ok(!(await open('om-b')));
  assert.deepEqual(await prior(), ['om-a:om-c1:2800', 'om-a:om-c2:2520']);
  const [[pay]] = await pool.query("SELECT subscriber_id FROM payments WHERE tenant_id=? AND id='om-p1'", [T]);
  assert.equal(pay.subscriber_id, 'om-a');
  const count = await tool.undoMerges(pool, T, JSON.parse(fs.readFileSync(done.file, 'utf8')));
  assert.equal(count, 1);
  assert.ok(await open('om-b'));
  assert.deepEqual(await prior(), ['om-a:om-c1:2800', 'om-a:om-c2:2520', 'om-b:om-c1:1300']);
});
