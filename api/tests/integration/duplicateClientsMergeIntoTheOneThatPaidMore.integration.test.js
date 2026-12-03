'use strict';
// 3 Dec 2026, the owner: «هنعمل دمج ذكي بين الحسابات في حساب واحد … جمعهم في حساب واحد بمدفوعاتهم … خلي حساب واحد فيه رقمين … ولو نفس الكورس مشترك في الحسابين خد
// الحساب اللى مدفوعاته اكبر». tools/merge-duplicates-3dec.cjs: two files of one person on one number become the one that paid more, with the other's payments and its
// number as the second; a family on one number (two first names) is left apart; a client's extra site login goes, a staff login never; and the undo puts it all back.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-merge-dups-it';
let pool; let tool;

async function clean() {
  for (const t of ['payments', 'enrollments', 'client_history', 'client_list_facts', 'subscribers', 'courses', 'users', 'staff']) await pool.query(`DELETE FROM ${t} WHERE tenant_id=?`, [T]).catch(() => {});
}
async function inTx(work) {
  const conn = await pool.getConnection();
  try { await conn.beginTransaction(); const out = await work(conn); await conn.commit(); return out; } catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
}
const sub = async id => (await pool.query('SELECT * FROM subscribers WHERE tenant_id=? AND id=?', [T, id]))[0][0];
const paymentsOf = async id => (await pool.query('SELECT id FROM payments WHERE tenant_id=? AND subscriber_id=? ORDER BY id', [T, id]))[0].map(row => row.id);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  tool = require('../../tools/merge-duplicates-3dec.cjs');
  await clean();
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('md-course', ?, 'دبلومة', '', '', '', '', 'GENERAL', 'RECORDED', 6000)", [T]);
  const row = (id, code, name, phone, uid) => [id, T, code, name, phone, 'ONLINE_EGYPT', 1, uid, `2025-0${id.slice(-1)}-01`];
  await pool.query('INSERT INTO subscribers (id, tenant_id, client_code, name, phone, branch, is_active, firebase_uid, created_at) VALUES ?', [[
    row('md-a1', 'MD1', 'أمل محمد', '1017880001', null), row('md-a2', null, 'امل محمد علي', '1017880009', 'md-u-self'),
    row('md-f1', 'MD3', 'رحمه سامي', '1017880002', null), row('md-f2', 'MD4', 'روميلا سامي', '01017880002', null),
  ]]);
  const pay = (id, s, amount) => [id, T, s, amount, amount, 'EGP', 'COURSE', 'CASH', 'paid', '2026-11-01', 'md-course', 6000];
  await pool.query('INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, payment_type, payment_method, status, date, course_id, course_expected) VALUES ?',
    [[pay('md-p1', 'md-a1', 1000), pay('md-p2', 'md-a2', 3000), pay('md-p3', 'md-a2', 500)]]);
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('one person on one number: the file that paid more keeps both files\' payments and both numbers; a family is left apart; the undo puts it back', { skip }, async () => {
  const groups = [{ table: 'subscribers', number: '1017880001', ids: ['md-a1', 'md-a2'] }, { table: 'subscribers', number: '1017880002', ids: ['md-f1', 'md-f2'] }];
  const plans = await tool.planClients(pool, T, groups);
  const same = plans.find(entry => entry.number === '1017880001');
  assert.equal(same.keep, 'md-a2', 'the one that paid 3,500 is kept');
  assert.deepEqual(same.merge, ['md-a1']);
  assert.ok(plans.find(entry => entry.number === '1017880002').skipped, 'two first names on one number stay two files');

  const tables = await tool.clientTables(pool);
  const backup = await inTx(conn => tool.mergeClient(conn, { tenantId: T, keepId: 'md-a2', mergeId: 'md-a1', tables, actor: 'test' }));
  assert.deepEqual(await paymentsOf('md-a2'), ['md-p1', 'md-p2', 'md-p3']);
  const kept = await sub('md-a2');
  assert.equal(kept.client_code, 'MD1', 'the code it lacked comes from the other file');
  assert.equal(kept.phone2, '1017880001', 'the other number is its second');
  assert.ok((await sub('md-a1')).deleted_at, 'the other file is closed, not erased');

  await inTx(conn => tool.undoClient(conn, T, JSON.parse(JSON.stringify(backup))));
  assert.deepEqual(await paymentsOf('md-a1'), ['md-p1']);
  assert.equal((await sub('md-a1')).client_code, 'MD1');
  assert.equal((await sub('md-a1')).deleted_at, null);
  assert.equal((await sub('md-a2')).client_code, null);
  assert.equal((await sub('md-a2')).phone2, null);
});

test('a file staff had closed moves nothing — its money was typed again on the live file — and only gives up its number', { skip }, async () => {
  await pool.query("INSERT INTO subscribers (id, tenant_id, client_code, name, phone, branch, is_active, deleted_at) VALUES ('md-c1', ?, 'MD5', 'امل رجب', '01017880003', 'ONLINE_EGYPT', 1, NOW()), ('md-c2', ?, 'MD6', 'أمل رجب صبح', '1017880003', 'ONLINE_EGYPT', 1, NULL)", [T, T]);
  await pool.query("INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, payment_type, payment_method, status, date, course_id, course_expected) VALUES ('md-p9', ?, 'md-c1', 900, 900, 'EGP', 'COURSE', 'CASH', 'paid', '2026-09-30', 'md-course', 6000), ('md-p8', ?, 'md-c2', 900, 900, 'EGP', 'COURSE', 'CASH', 'paid', '2026-09-30', 'md-course', 6000)", [T, T]);
  const tables = await tool.clientTables(pool);
  const backup = await inTx(conn => tool.mergeClient(conn, { tenantId: T, keepId: 'md-c2', mergeId: 'md-c1', tables, actor: 'test' }));
  assert.deepEqual(await paymentsOf('md-c2'), ['md-p8'], 'the 900 is not counted twice');
  assert.equal((await sub('md-c1')).phone, null, 'the number is free for the live file');
  await inTx(conn => tool.undoClient(conn, T, JSON.parse(JSON.stringify(backup))));
  assert.equal((await sub('md-c1')).phone, '01017880003');
});

test('a client with two site logins keeps the one they sign in with; a staff login on the number is never touched; the undo brings the other back', { skip }, async () => {
  await pool.query("INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at) VALUES ('md-u-staff', ?, 'موظف', 'md-staff@x.test', '1017880009', 'SALES', 1, '2025-01-01')", [T]);
  const user = (id, email, phone, role, logins) => [id, T, email, 'x', phone, role, logins];
  await pool.query('INSERT INTO users (id, tenant_id, email, password_hash, phone, role, login_count) VALUES ?', [[
    user('md-u-self', 'md-amal@gmail.com', null, 'user', 0), user('md-u-made', '1017880009@mahad.com', '1017880009', 'user', 7),
    user('md-u-staff', 'md-staff@x.test', null, 'staff', 50),
  ]]);
  const plans = (await tool.planLogins(pool, T)).filter(entry => entry.client === 'md-a2');
  assert.equal(plans.length, 1);
  assert.equal(plans[0].keep, 'md-u-made', 'the login they actually sign in with');
  assert.deepEqual(plans[0].remove, ['md-u-self']);
  const backup = await inTx(conn => tool.mergeLogins(conn, { tenantId: T, entry: plans[0] }));
  const [left] = await pool.query('SELECT id FROM users WHERE tenant_id=? ORDER BY id', [T]);
  assert.deepEqual(left.map(row => row.id), ['md-u-made', 'md-u-staff']);
  assert.equal((await sub('md-a2')).firebase_uid, 'md-u-made');

  await inTx(conn => tool.undoLogins(conn, T, JSON.parse(JSON.stringify(backup))));
  const [back] = await pool.query('SELECT id FROM users WHERE tenant_id=? ORDER BY id', [T]);
  assert.deepEqual(back.map(row => row.id), ['md-u-made', 'md-u-self', 'md-u-staff']);
  assert.equal((await sub('md-a2')).firebase_uid, 'md-u-self');
});

test('a login tied to the file that was merged away signs in to the file it went into', { skip }, async () => {
  await pool.query('INSERT INTO subscribers (id, tenant_id, client_code, name, phone, branch, is_active, firebase_uid) VALUES ?', [[
    ['md-b1', T, 'MDB1', 'سلمى رأفت', '1017880031', 'ONLINE_EGYPT', 1, 'md-u-b1'], ['md-b2', T, 'MDB2', 'سلمى رأفت', '1017880032', 'ONLINE_EGYPT', 1, 'md-u-b2']]]);
  const tables = await tool.clientTables(pool);
  await inTx(conn => tool.mergeClient(conn, { tenantId: T, keepId: 'md-b2', mergeId: 'md-b1', tables, actor: 'test' }));
  assert.equal((await sub('md-b1')).merged_into_id, 'md-b2');
  const { resolveSubscriberRow } = require('../../lib/subscriberIdentity');
  const row = await resolveSubscriberRow({ tenantId: T, user: { uid: 'md-u-b1' } }, ['id', 'client_code'], pool);
  assert.equal(row?.id, 'md-b2', 'the old login sees the merged file');
  assert.equal((await resolveSubscriberRow({ tenantId: T, user: { uid: 'md-u-b2' } }, ['id'], pool))?.id, 'md-b2', 'and the kept login still does');
});
