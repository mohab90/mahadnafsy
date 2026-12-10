'use strict';
// 10 Dec 2026, the owner: «في كميه عملاء مكررة رهيبه داخل السيستم لازم نعمل مسح ودمج لاكثر العملاء». tools/merge-duplicate-clients.cjs: one person in two files becomes the
// file with the most money, with all of the other's money on it and the group's total unchanged; a family on one number is left apart; a second run merges nothing;
// the backup written first holds every row the merge touched; and the undo puts it back. A lead keeps its seller and branch.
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
const T = 'tenant-merge-clients-it';
let pool; let tool; let backupDir;

const sub = async id => (await pool.query('SELECT * FROM subscribers WHERE tenant_id=? AND id=?', [T, id]))[0][0];
const money = async id => (await pool.query('SELECT COUNT(*) AS n, COALESCE(SUM(amount), 0) AS total FROM payments WHERE tenant_id=? AND subscriber_id=?', [T, id]))[0][0];
const groupTotal = async () => (await pool.query("SELECT COUNT(*) AS n, COALESCE(SUM(amount), 0) AS total FROM payments WHERE tenant_id=? AND subscriber_id IN ('mc-a1','mc-a2')", [T]))[0][0];

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  tool = require('../../tools/merge-duplicate-clients.cjs');
  backupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'merge-clients-'));
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('mc-c1', ?, 'دبلومة', '', '', '', '', 'GENERAL', 'RECORDED', 6000), ('mc-c2', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 3000)", [T, T]);
  await pool.query("INSERT INTO leads (id, tenant_id, name, phone, source, branch, assigned_sales_id, assigned_sales_name) VALUES ('mc-l2', ?, 'ساره محمود عبدالله', '01011110000', 'sheet', 'DAQQI', 'mc-seller', 'Seller Two')", [T]);
  const row = (id, code, name, phone, lead, created) => [id, T, code, name, phone, 'DAQQI', 1, lead, created];
  await pool.query('INSERT INTO subscribers (id, tenant_id, client_code, name, phone, branch, is_active, lead_id, created_at) VALUES ?', [[
    // one person: the sheet imported her twice, the second time without the number
    row('mc-a1', 'MC1', 'سارة محمود عبد الله', '01011112222', null, '2025-01-01'), row('mc-a2', 'MC2', 'ساره محمود عبدالله', null, 'mc-l2', '2025-06-01'),
    // a family on one number: two first names
    row('mc-f1', 'MC3', 'منى احمد السيد', '01033334444', null, '2025-01-01'), row('mc-f2', 'MC4', 'هدى احمد السيد', '1033334444', null, '2025-02-01'),
  ]]);
  await pool.query("UPDATE subscribers SET notes='اتصلت بيها' WHERE id='mc-a2'");
  const pay = (id, s, amount, course) => [id, T, s, amount, amount, 'EGP', 'COURSE', 'CASH', 'paid', '2026-11-01', course, 6000];
  await pool.query('INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, payment_type, payment_method, status, date, course_id, course_expected) VALUES ?',
    [[pay('mc-p1', 'mc-a1', 700, 'mc-c1'), pay('mc-p2', 'mc-a1', 300, 'mc-c1'), pay('mc-p3', 'mc-a2', 500, 'mc-c2'), pay('mc-p4', 'mc-f1', 900, 'mc-c1')]]);
  await pool.query("INSERT INTO enrollments (id, tenant_id, subscriber_id, course_id, enrolled_at, status) VALUES ('mc-e1', ?, 'mc-a1', 'mc-c1', NOW(), 'active'), ('mc-e2', ?, 'mc-a2', 'mc-c2', NOW(), 'active')", [T, T]);
  await pool.query("INSERT INTO client_item_money (tenant_id, subscriber_id, item_key, prior_paid) VALUES (?, 'mc-a2', 'mc-c2', 200)", [T]);
});
after(async () => {
  if (!ENABLED) return;
  for (const t of ['payments', 'enrollments', 'client_item_money', 'activity_logs', 'client_list_facts', 'subscribers', 'leads', 'courses']) await pool.query(`DELETE FROM ${t} WHERE tenant_id=?`, [T]).catch(() => {});
  await pool.end();
  fs.rmSync(backupDir, { recursive: true, force: true });
});

test('the plan: the same person is merged into the file with the most money; a family on one number is left apart', { skip }, async () => {
  const { plans } = await tool.plan(pool, T);
  const same = plans.find(entry => entry.people.some(item => item.id === 'mc-a1'));
  assert.equal(same.skipped, undefined);
  assert.equal(same.keep, 'mc-a1', 'paid 1,000 against 700');
  assert.deepEqual(same.merge.map(item => item.id), ['mc-a2']);
  const family = plans.find(entry => entry.people.some(item => item.id === 'mc-f1'));
  assert.equal(family.kind, 'family');
  assert.match(family.skipped, /أهل/);
});

let backupFile;
test('--apply: all the money on the kept file, the total unchanged, the other file closed not erased, the lead keeps its seller and branch', { skip }, async () => {
  const before = await groupTotal();
  const done = await tool.applyMerges(pool, { tenantId: T, backupDir, actor: 'test' });
  backupFile = done.file;
  assert.equal(done.merged, 1);
  assert.deepEqual(done.failed, []);
  const kept = await money('mc-a1');
  assert.deepEqual([Number(kept.n), Number(kept.total)], [Number(before.n), Number(before.total)], 'every payment, and the same total, on the kept file');
  assert.equal(Number((await money('mc-a2')).n), 0);
  const [[prior]] = await pool.query("SELECT subscriber_id FROM client_item_money WHERE tenant_id=? AND item_key='mc-c2'", [T]);
  assert.equal(prior.subscriber_id, 'mc-a1', 'the money paid before the system moves too');
  const [enrolled] = await pool.query('SELECT course_id FROM enrollments WHERE tenant_id=? AND subscriber_id=? ORDER BY course_id', [T, 'mc-a1']);
  assert.deepEqual(enrolled.map(item => item.course_id), ['mc-c1', 'mc-c2']);
  const gone = await sub('mc-a2');
  assert.ok(gone.deleted_at, 'closed');
  assert.equal(gone.merged_into_id, 'mc-a1');
  const keep = await sub('mc-a1');
  assert.equal(keep.lead_id, 'mc-l2', 'the lead it lacked');
  assert.match(keep.notes, /اتصلت بيها/);
  assert.equal(keep.branch, 'DAQQI');
  const [[lead]] = await pool.query("SELECT assigned_sales_id, branch FROM leads WHERE id='mc-l2'");
  assert.deepEqual([lead.assigned_sales_id, lead.branch], ['mc-seller', 'DAQQI']);
  const [logs] = await pool.query("SELECT entity_id, actor FROM activity_logs WHERE tenant_id=? AND action='merged' ORDER BY entity_id", [T]);
  assert.deepEqual(logs.map(item => item.entity_id), ['mc-a1', 'mc-a2'], 'who and why, on both files');
  assert.ok((await sub('mc-f1')).deleted_at === null && (await sub('mc-f2')).deleted_at === null, 'the family is untouched');
});

test('the backup written first holds every row the merge touched', { skip }, async () => {
  const backup = JSON.parse(fs.readFileSync(backupFile, 'utf8'));
  assert.deepEqual(backup.before.subscribers.map(item => item.id).sort(), ['mc-a1', 'mc-a2']);
  assert.deepEqual(backup.before.related['payments.subscriber_id'].map(item => item.id), ['mc-p3']);
  assert.deepEqual(backup.before.related['enrollments.subscriber_id'].map(item => item.id), ['mc-e2']);
  assert.equal(backup.before.related['client_item_money.subscriber_id'][0].item_key, 'mc-c2');
  assert.equal(backup.clients.length, 1);
  assert.equal(backup.clients[0].gone.id, 'mc-a2');
});

test('a second run merges nothing', { skip }, async () => {
  const { plans } = await tool.plan(pool, T);
  assert.equal(plans.filter(entry => !entry.skipped).length, 0);
  const done = await tool.applyMerges(pool, { tenantId: T, backupDir, actor: 'test' });
  assert.equal(done.merged, 0);
});

test('--undo puts the files and their money back', { skip }, async () => {
  await tool.undoMerges(pool, T, JSON.parse(fs.readFileSync(backupFile, 'utf8')));
  assert.equal(Number((await money('mc-a2')).total), 500);
  assert.equal(Number((await money('mc-a1')).total), 1000);
  const gone = await sub('mc-a2');
  assert.equal(gone.deleted_at, null);
  assert.equal(gone.lead_id, 'mc-l2');
  assert.equal((await sub('mc-a1')).notes, null);
});

// The rules that leave a group apart, on the plan alone.
const client = (id, fields = {}) => ({
  id, code: id, name: 'سارة محمود عبد الله', phone: null, phone2: null, branch: 'DAQQI', paid: 0, pays: 0, courses: 0, login: false, created_at: '2025-01-01',
  phones: new Set(), mail: '', national: '', lead: '', prior: new Set(), words: ['ساره', 'محمود', 'عبدالله'], ...fields,
});
test('left apart: both files with a site login, two branches, a kept file in التجمع, old money on one course twice, a short name, two numbers', () => {
  const planOf = (files, options = {}) => tool.planGroup(files, options);
  assert.equal(planOf([client('a', { login: true }), client('b', { login: true })]).kind, 'logins');
  assert.equal(planOf([client('a'), client('b', { branch: 'ONLINE_EGYPT' })]).kind, 'branches');
  assert.equal(planOf([client('a', { branch: 'ONLINE_EGYPT' }), client('b', { branch: 'ONLINE_SAUDI' })]).kind, 'markets');
  assert.equal(planOf([client('a', { branch: 'TAGAMOA', paid: 10 }), client('b', { branch: 'TAGAMOA' })]).kind, 'tagamoa');
  assert.equal(planOf([client('a', { prior: new Set(['c1']) }), client('b', { prior: new Set(['c1']) })]).kind, 'prior');
  assert.equal(planOf([client('a', { name: 'فاطمة جمال', words: ['فاطمه', 'جمال'] }), client('b', { name: 'فاطمه جمال', words: ['فاطمه', 'جمال'] })]).kind, 'review');
  const twoNumbers = [client('a', { phones: new Set(['1011112222']) }), client('b', { phones: new Set(['1099998888']) })];
  assert.equal(planOf(twoNumbers).kind, 'review', 'three words on two numbers');
  const four = n => client(n, { name: 'سارة محمود عبد الله حسن', words: ['ساره', 'محمود', 'عبدالله', 'حسن'], phones: new Set([n === 'a' ? '1011112222' : '1099998888']) });
  assert.equal(planOf([four('a'), four('b')]).kind, 'review');
  assert.equal(planOf([four('a'), four('b')], { differentNumbers: true }).skipped, undefined, 'four words on two numbers: only when asked');
  assert.equal(planOf([client('a', { phone_shared_with: 'b' }), client('b')]).kind, 'shared');
});
