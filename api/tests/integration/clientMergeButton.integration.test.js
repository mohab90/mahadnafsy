'use strict';
/**
 * 10 Dec 2026, the owner: «محتاج يبقي زر اسمه دمج انا اعرف ادمج حساب علي حساب تاني في قاعده العملاء». The «دمج» button over HTTP (routes/misc/clientMerge.js,
 * lib/clientMerge.js): the preview shows both files; the merge moves every payment, course and the money paid before the system onto the kept file with the
 * totals unchanged, closes the other (never erases it), keeps the kept file's seller and branch and the lead's; it writes who and why on both files; it refuses
 * the same file, an archived file, and two branches until confirmed; old money on one course in both files keeps the larger figure, and two site logins keep
 * the one the admin chose and close the other (the owner, 10 Dec 2026: «المبلغ الأكبر»، «لازم العميل يكون له حساب واحد»); a sales account cannot merge; «تراجع»
 * puts both files back, once. Real MariaDB, the real app. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-client-merge-it';
let pool; let app; let admin; let sales; let collection;

const sub = async id => (await pool.query('SELECT * FROM subscribers WHERE tenant_id=? AND id=?', [T, id]))[0][0];
const money = async ids => {
  const [[pay]] = await pool.query('SELECT COUNT(*) AS n, COALESCE(SUM(amount), 0) AS total FROM payments WHERE tenant_id=? AND subscriber_id IN (?)', [T, ids]);
  const [[prior]] = await pool.query('SELECT COALESCE(SUM(prior_paid), 0) AS total FROM client_item_money WHERE tenant_id=? AND subscriber_id IN (?)', [T, ids]);
  return { n: Number(pay.n), total: Number(pay.total), prior: Number(prior.total) };
};
const merge = (session, body) => app.call('POST', '/api/admin/clients/merge', { session, body });
const preview = (session, keepId, mergeId) => app.call('GET', `/api/admin/clients/merge/preview?keepId=${keepId}&mergeId=${mergeId}`, { session });

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-cm-admin', role: 'ADMIN', name: 'المدير وليد' });
  sales = await signInStaff(pool, app, { tenantId: T, id: 'st-cm-sales', role: 'SALES', name: 'بياع' });
  // Collection holds manage_subscribers: merging is still the administration's.
  collection = await signInStaff(pool, app, { tenantId: T, id: 'st-cm-coll', role: 'COLLECTION', name: 'تحصيل' });

  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('cm-c1', ?, 'دبلومة العلاج', '', '', '', '', 'GENERAL', 'RECORDED', 6000), ('cm-c2', ?, 'كورس الإرشاد', '', '', '', '', 'GENERAL', 'RECORDED', 3000)", [T, T]);
  await pool.query("INSERT INTO leads (id, tenant_id, name, phone, source, branch, assigned_sales_id, assigned_sales_name) VALUES ('cm-l2', ?, 'سارة محمود', '01022220000', 'sheet', 'ONLINE_EGYPT', 'seller-lead', 'بياع الليد')", [T]);
  await pool.query(
    `INSERT INTO users (id, tenant_id, email, password_hash, name, role, is_active, session_version) VALUES
       ('u-cm-b', ?, 'sara.b@example.test', 'x', 'سارة', 'user', 1, 1), ('u-cm-l1', ?, 'l1@example.test', 'x', 'ل1', 'user', 1, 1), ('u-cm-l2', ?, 'l2@example.test', 'x', 'ل2', 'user', 1, 1)`, [T, T, T]);
  const row = (id, code, name, phone, branch, seller, lead, login, deleted) => [id, T, code, name, phone, branch, 1, seller, seller ? `بياع ${seller}` : null, lead, login, deleted];
  await pool.query('INSERT INTO subscribers (id, tenant_id, client_code, name, phone, branch, is_active, assigned_sales_id, assigned_sales_name, lead_id, firebase_uid, deleted_at) VALUES ?', [[
    row('cm-a', 'CM1', 'سارة محمود عبد الله', '01011112222', 'DAQQI', 's1', null, null, null),
    row('cm-b', 'CM2', 'ساره محمود', '01022220000', 'DAQQI', 's2', 'cm-l2', 'u-cm-b', null),
    row('cm-c', 'CM3', 'سارة محمود', '01033330000', 'ONLINE_EGYPT', 's3', null, null, null),
    row('cm-d', 'CM4', 'سارة قديمة', '01044440000', 'DAQQI', null, null, null, new Date('2026-01-01')),
    row('cm-e', 'CM5', 'منى دخول', '01055550000', 'DAQQI', null, null, 'u-cm-l1', null),
    row('cm-f', 'CM6', 'منى دخول تاني', '01066660000', 'DAQQI', null, null, 'u-cm-l2', null),
    row('cm-g', 'CM7', 'هدى فلوس', '01077770000', 'DAQQI', null, null, null, null),
    row('cm-h', 'CM8', 'هدى فلوس تاني', '01088880000', 'DAQQI', null, null, null, null),
  ]]);
  await pool.query("UPDATE subscribers SET notes='اتصلت بيها' WHERE id='cm-b'");
  await pool.query("INSERT INTO orders (id, tenant_id, subscriber_id, type, item_id, item_title, amount, currency, status, payment_method, customer_name, customer_phone, created_at) VALUES ('cm-o1', ?, 'cm-b', 'COURSE', 'cm-c2', 'كورس', 500, 'EGP', 'paid', 'CASH', 'ساره محمود', '01022220000', NOW())", [T]);
  const pay = (id, s, amount, course) => [id, T, s, amount, amount, 'EGP', 'COURSE', 'CASH', 'paid', '2026-11-01', course, 6000];
  await pool.query('INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, payment_type, payment_method, status, date, course_id, course_expected) VALUES ?',
    [[pay('cm-p1', 'cm-a', 700, 'cm-c1'), pay('cm-p2', 'cm-a', 300, 'cm-c1'), pay('cm-p3', 'cm-b', 500, 'cm-c2'), pay('cm-p4', 'cm-c', 400, 'cm-c2')]]);
  await pool.query("INSERT INTO enrollments (id, tenant_id, subscriber_id, course_id, enrolled_at, status) VALUES ('cm-e1', ?, 'cm-a', 'cm-c1', NOW(), 'active'), ('cm-e2', ?, 'cm-b', 'cm-c2', NOW(), 'active')", [T, T]);
  await pool.query("INSERT INTO client_item_money (tenant_id, subscriber_id, item_key, agreed_price, prior_paid) VALUES (?, 'cm-b', 'cm-c2', NULL, 200), (?, 'cm-g', 'cm-c1', NULL, 100), (?, 'cm-h', 'cm-c1', 5500, 150), (?, 'cm-h', 'cm-c2', NULL, 80)", [T, T, T, T]);
  await pool.query("INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, payment_type, payment_method, status, date) VALUES ('cm-p5', ?, 'cm-g', 400, 400, 'EGP', 'COURSE', 'CASH', 'paid', '2026-11-02'), ('cm-p6', ?, 'cm-f', 600, 600, 'EGP', 'COURSE', 'CASH', 'paid', '2026-11-03'), ('cm-p7', ?, 'cm-e', 100, 100, 'EGP', 'COURSE', 'CASH', 'paid', '2026-11-03')", [T, T, T]);
  // The second login (cm-f's) is the one the client uses: three sign-ins and a session against one sign-in.
  await pool.query("INSERT INTO login_history (tenant_id, user_id, email, status, created_at) VALUES (?, 'u-cm-l1', 'l1@example.test', 'success', '2026-10-01 10:00:00'), (?, 'u-cm-l2', 'l2@example.test', 'success', '2026-11-01 10:00:00'), (?, 'u-cm-l2', 'l2@example.test', 'success', '2026-11-20 10:00:00'), (?, 'u-cm-l2', 'l2@example.test', 'success', '2026-12-01 10:00:00')", [T, T, T, T]);
  await pool.query("INSERT INTO user_sessions (tenant_id, session_id, user_id, session_version, created_at, last_seen_at) VALUES (?, 'cm-s1', 'u-cm-l2', 1, '2026-12-01 10:00:00', '2026-12-05 09:00:00')", [T]);
  await pool.query("UPDATE users SET active_session_id='cm-s1' WHERE id='u-cm-l2'");
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('a sales account and a collection officer can neither see the preview nor merge', { skip }, async () => {
  for (const session of [sales, collection]) {
    assert.equal((await preview(session, 'cm-a', 'cm-b')).status, 403);
    assert.equal((await merge(session, { keepId: 'cm-a', mergeId: 'cm-b' })).status, 403);
  }
  assert.equal((await sub('cm-b')).deleted_at, null);
  assert.equal((await money(['cm-b'])).n, 1);
});

test('the preview: both files side by side with money, courses, seller, branch and login, and what the kept file becomes', { skip }, async () => {
  const r = await preview(admin, 'cm-a', 'cm-b');
  assert.equal(r.status, 200, r.text);
  assert.equal(r.body.keep.code, 'CM1');
  assert.equal(r.body.merge.code, 'CM2');
  assert.equal(r.body.keep.paid, 1000);
  assert.equal(r.body.merge.paid, 700, '500 paid and 200 before the system');
  assert.deepEqual(r.body.merge.courses, ['كورس الإرشاد']);
  assert.equal(r.body.merge.seller, 'بياع s2');
  assert.equal(r.body.merge.login.email, 'sara.b@example.test');
  assert.equal(r.body.keep.branchName, 'فرع الدقي');
  assert.deepEqual(r.body.refusals, []);
  assert.equal(r.body.canMerge, true);
  assert.equal(r.body.after.paid, 1700);
  assert.equal(r.body.after.payments, 3);
});

test('refused with an Arabic reason, nothing written: the same file, an archived file, two site logins with no login chosen', { skip }, async () => {
  const cases = [
    [{ keepId: 'cm-a', mergeId: 'cm-a' }, 'SAME_FILE'],
    [{ keepId: 'cm-a', mergeId: 'cm-d' }, 'ARCHIVED'],
    [{ keepId: 'cm-e', mergeId: 'cm-f' }, 'CHOOSE_LOGIN'],
    [{ keepId: 'cm-e', mergeId: 'cm-f', keepLogin: 'u-cm-b' }, 'CHOOSE_LOGIN'],
  ];
  for (const [body, code] of cases) {
    const r = await merge(admin, { ...body, confirmBranches: true });
    assert.equal(r.status, 409, `${code}: ${r.text}`);
    assert.equal(r.body.code, code);
    assert.match(r.body.error, /[ء-ي]/, 'the reason is in Arabic');
  }
  assert.equal((await sub('cm-f')).deleted_at, null);
  assert.equal((await sub('cm-h')).deleted_at, null);
  assert.equal((await sub('cm-f')).firebase_uid, 'u-cm-l2');
  const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM client_merge_audit WHERE tenant_id=?', [T]);
  assert.equal(Number(n), 0);
});

test('two branches: refused until the admin confirms the file kept', { skip }, async () => {
  const r = await merge(admin, { keepId: 'cm-a', mergeId: 'cm-c' });
  assert.equal(r.status, 409, r.text);
  assert.equal(r.body.code, 'BRANCHES_DIFFER');
  assert.equal((await sub('cm-c')).deleted_at, null);
  assert.equal((await money(['cm-c'])).n, 1);
});

let undoId;
test('the merge: every payment, course and old money on the kept file, totals unchanged; the other closed not erased; sellers and branches kept; who and why on both', { skip }, async () => {
  const before = await money(['cm-a', 'cm-b']);
  const r = await merge(admin, { keepId: 'cm-a', mergeId: 'cm-b', reason: 'نفس العميلة اتسجلت مرتين' });
  assert.equal(r.status, 200, r.text);
  undoId = r.body.id;
  assert.ok(undoId);
  assert.deepEqual(await money(['cm-a']), before, 'the same payments, total and old money, all on the kept file');
  assert.deepEqual(await money(['cm-b']), { n: 0, total: 0, prior: 0 });
  const [enrolled] = await pool.query('SELECT course_id FROM enrollments WHERE tenant_id=? AND subscriber_id=? ORDER BY course_id', [T, 'cm-a']);
  assert.deepEqual(enrolled.map(item => item.course_id), ['cm-c1', 'cm-c2']);
  const gone = await sub('cm-b');
  assert.ok(gone.deleted_at, 'closed');
  assert.equal(gone.merged_into_id, 'cm-a');
  const keep = await sub('cm-a');
  assert.deepEqual([keep.branch, keep.assigned_sales_id, keep.name], ['DAQQI', 's1', 'سارة محمود عبد الله'], 'the kept file keeps its own branch, seller and name');
  assert.equal(keep.firebase_uid, 'u-cm-b', 'the site login it lacked');
  assert.equal(keep.lead_id, 'cm-l2');
  assert.equal(keep.phone2, '01022220000');
  assert.match(keep.notes, /اتصلت بيها/);
  const [[order]] = await pool.query("SELECT subscriber_id, customer_name, customer_phone FROM orders WHERE id='cm-o1'");
  assert.deepEqual([order.subscriber_id, order.customer_name, order.customer_phone], ['cm-a', 'سارة محمود عبد الله', '01011112222'], 'what moved carries the kept file\'s name and number');
  const [[lead]] = await pool.query("SELECT assigned_sales_id, branch FROM leads WHERE id='cm-l2'");
  assert.deepEqual([lead.assigned_sales_id, lead.branch], ['seller-lead', 'ONLINE_EGYPT'], 'the lead keeps its seller and branch');
  const [logs] = await pool.query("SELECT entity_id, actor, actor_name, label FROM activity_logs WHERE tenant_id=? AND action='merged' ORDER BY entity_id", [T]);
  assert.deepEqual(logs.map(item => item.entity_id), ['cm-a', 'cm-b']);
  for (const log of logs) { assert.equal(log.actor, 'st-cm-admin@example.test'); assert.equal(log.actor_name, 'المدير وليد'); assert.match(log.label, /نفس العميلة اتسجلت مرتين/); }
  const [[audit]] = await pool.query('SELECT keep_id, merged_id, actor, reason, reverted_at FROM client_merge_audit WHERE tenant_id=? AND id=?', [T, undoId]);
  assert.deepEqual([audit.keep_id, audit.merged_id, audit.actor, audit.reason, audit.reverted_at], ['cm-a', 'cm-b', 'المدير وليد', 'نفس العميلة اتسجلت مرتين', null]);
  // The merged file cannot be merged again.
  assert.equal((await merge(admin, { keepId: 'cm-a', mergeId: 'cm-b' })).body.code, 'ARCHIVED');
});

test('a sales account cannot undo', { skip }, async () => {
  assert.equal((await app.call('POST', `/api/admin/clients/merge/${undoId}/undo`, { session: sales })).status, 403);
  assert.ok((await sub('cm-b')).deleted_at);
});

test('«تراجع» puts both files and their money back, once', { skip }, async () => {
  const r = await app.call('POST', `/api/admin/clients/merge/${undoId}/undo`, { session: admin });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(await money(['cm-a']), { n: 2, total: 1000, prior: 0 });
  assert.deepEqual(await money(['cm-b']), { n: 1, total: 500, prior: 200 });
  const gone = await sub('cm-b');
  assert.deepEqual([gone.deleted_at, gone.merged_into_id, gone.phone, gone.firebase_uid, gone.lead_id, gone.client_code], [null, null, '01022220000', 'u-cm-b', 'cm-l2', 'CM2']);
  const keep = await sub('cm-a');
  assert.deepEqual([keep.firebase_uid, keep.lead_id, keep.phone2, keep.notes], [null, null, null, null]);
  const [[order]] = await pool.query("SELECT subscriber_id, customer_name FROM orders WHERE id='cm-o1'");
  assert.deepEqual([order.subscriber_id, order.customer_name], ['cm-b', 'ساره محمود']);
  const [[enrolled]] = await pool.query("SELECT subscriber_id FROM enrollments WHERE id='cm-e2'");
  assert.equal(enrolled.subscriber_id, 'cm-b');
  const [[audit]] = await pool.query('SELECT reverted_at, reverted_by FROM client_merge_audit WHERE id=?', [undoId]);
  assert.ok(audit.reverted_at);
  assert.equal(audit.reverted_by, 'المدير وليد');
  const [logs] = await pool.query("SELECT entity_id FROM activity_logs WHERE tenant_id=? AND action='unmerged' ORDER BY entity_id", [T]);
  assert.deepEqual(logs.map(item => item.entity_id), ['cm-a', 'cm-b']);
  const again = await app.call('POST', `/api/admin/clients/merge/${undoId}/undo`, { session: admin });
  assert.equal(again.status, 409);
  assert.equal(again.body.code, 'ALREADY_UNDONE');
});

test('two branches confirmed: merged, and the kept file stays in its own branch', { skip }, async () => {
  const r = await merge(admin, { keepId: 'cm-a', mergeId: 'cm-c', confirmBranches: true });
  assert.equal(r.status, 200, r.text);
  assert.equal((await sub('cm-a')).branch, 'DAQQI');
  assert.deepEqual(await money(['cm-a']), { n: 3, total: 1400, prior: 0 });
  assert.equal((await sub('cm-c')).merged_into_id, 'cm-a');
});

test('a merge whose money would not add up is refused and rolled back, nothing written', { skip }, async () => {
  await pool.query("INSERT INTO subscribers (id, tenant_id, client_code, name, phone, branch, is_active) VALUES ('cm-x', ?, 'CM9', 'نادية', '01099990000', 'DAQQI', 1), ('cm-y', ?, 'CM10', 'نادية', '01099991111', 'DAQQI', 1)", [T, T]);
  await pool.query("INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, payment_type, payment_method, status, date) VALUES ('cm-p9', ?, 'cm-y', 250, 250, 'EGP', 'COURSE', 'CASH', 'paid', '2026-11-01')", [T]);
  // Something under the merge changes a payment's amount on its way across. On a connection of its own: lib/db refuses DDL at run time.
  const ddl = await require('mysql2/promise').createConnection({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
  await ddl.query("CREATE TRIGGER cm_bump BEFORE UPDATE ON payments FOR EACH ROW BEGIN IF NEW.subscriber_id <> OLD.subscriber_id THEN SET NEW.amount_egp = OLD.amount_egp + 1; END IF; END");
  try {
    const r = await merge(admin, { keepId: 'cm-x', mergeId: 'cm-y' });
    assert.equal(r.status, 409, r.text);
    assert.equal(r.body.code, 'MONEY_CHANGED');
  } finally { await ddl.query('DROP TRIGGER IF EXISTS cm_bump'); await ddl.end(); }
  assert.deepEqual(await money(['cm-y']), { n: 1, total: 250, prior: 0 });
  const [[pay]] = await pool.query("SELECT amount_egp FROM payments WHERE id='cm-p9'");
  assert.equal(Number(pay.amount_egp), 250);
  assert.equal((await sub('cm-y')).deleted_at, null);
  const [[{ n }]] = await pool.query("SELECT COUNT(*) AS n FROM client_merge_audit WHERE tenant_id=? AND merged_id='cm-y'", [T]);
  assert.equal(Number(n), 0);
});

const items = async ids => (await pool.query('SELECT subscriber_id, item_key, agreed_price, prior_paid FROM client_item_money WHERE tenant_id=? AND subscriber_id IN (?) ORDER BY subscriber_id, item_key', [T, ids]))[0]
  .map(row => [row.subscriber_id, row.item_key, row.agreed_price == null ? null : Number(row.agreed_price), row.prior_paid == null ? null : Number(row.prior_paid)]);

test('old money on one course in both files: the preview shows both figures and the larger; the merge keeps the larger, not the sum; «تراجع» puts both rows back', { skip }, async () => {
  const p = await preview(admin, 'cm-g', 'cm-h');
  assert.equal(p.status, 200, p.text);
  assert.deepEqual(p.body.refusals, []);
  assert.equal(p.body.canMerge, true);
  assert.deepEqual(p.body.priorShared, [{ item: 'cm-c1', title: 'دبلومة العلاج', keep: 100, merge: 150, kept: 150 }]);
  assert.equal(p.body.after.paid, 400 + 100 + 150 + 80 - 100, 'the smaller old figure is not counted');
  const beforeItems = await items(['cm-g', 'cm-h']);
  const r = await merge(admin, { keepId: 'cm-g', mergeId: 'cm-h' });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(await money(['cm-g']), { n: 1, total: 400, prior: 230 }, 'payments unchanged; old money 150 (the larger) + 80');
  assert.deepEqual(await money(['cm-h']), { n: 0, total: 0, prior: 0 });
  assert.deepEqual(await items(['cm-g', 'cm-h']), [['cm-g', 'cm-c1', 5500, 150], ['cm-g', 'cm-c2', null, 80]], 'the price agreed on the other file, as the kept one had none');
  assert.ok((await sub('cm-h')).deleted_at);
  const u = await app.call('POST', `/api/admin/clients/merge/${r.body.id}/undo`, { session: admin });
  assert.equal(u.status, 200, u.text);
  assert.deepEqual(await items(['cm-g', 'cm-h']), beforeItems, 'both files\' rows exactly as they were');
  assert.deepEqual(await money(['cm-g']), { n: 1, total: 400, prior: 100 });
  assert.deepEqual(await money(['cm-h']), { n: 0, total: 0, prior: 230 });
  assert.equal((await sub('cm-h')).deleted_at, null);
});

test('two site logins: the preview shows both with their sign-ins and chooses the one used more; the merge keeps the chosen one and closes the other; «تراجع» reopens it', { skip }, async () => {
  const p = await preview(admin, 'cm-e', 'cm-f');
  assert.equal(p.status, 200, p.text);
  assert.deepEqual(p.body.refusals, []);
  assert.equal(p.body.canMerge, true);
  const options = p.body.logins.options.map(item => [item.fileId, item.id, item.email, item.signIns]);
  assert.deepEqual(options, [['cm-e', 'u-cm-l1', 'l1@example.test', 1], ['cm-f', 'u-cm-l2', 'l2@example.test', 4]]);
  assert.equal(p.body.logins.suggested, 'u-cm-l2', 'the login used more');
  assert.equal(new Date(p.body.logins.options[1].lastSignIn).toISOString().slice(0, 10), '2026-12-05');
  const [[closedBefore]] = await pool.query("SELECT session_version FROM users WHERE id='u-cm-l1'");
  const before = await money(['cm-e', 'cm-f']);
  const r = await merge(admin, { keepId: 'cm-e', mergeId: 'cm-f', keepLogin: 'u-cm-l2' });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(await money(['cm-e']), before, 'payments unchanged, all on the kept file');
  assert.equal((await sub('cm-e')).firebase_uid, 'u-cm-l2', 'the kept file signs in with the chosen login');
  assert.equal((await sub('cm-f')).firebase_uid, null);
  assert.ok((await sub('cm-f')).deleted_at);
  const [[closed]] = await pool.query("SELECT id, is_active, session_version, active_session_id FROM users WHERE id='u-cm-l1'");
  assert.deepEqual([closed.id, Number(closed.is_active), closed.session_version, closed.active_session_id], ['u-cm-l1', 0, closedBefore.session_version + 1, null], 'closed, never deleted');
  const [[kept]] = await pool.query("SELECT is_active, active_session_id FROM users WHERE id='u-cm-l2'");
  assert.deepEqual([Number(kept.is_active), kept.active_session_id], [1, 'cm-s1'], 'the login in use keeps its session');
  const u = await app.call('POST', `/api/admin/clients/merge/${r.body.id}/undo`, { session: admin });
  assert.equal(u.status, 200, u.text);
  assert.deepEqual([(await sub('cm-e')).firebase_uid, (await sub('cm-f')).firebase_uid], ['u-cm-l1', 'u-cm-l2']);
  const [[reopened]] = await pool.query("SELECT is_active FROM users WHERE id='u-cm-l1'");
  assert.equal(Number(reopened.is_active), 1);
  assert.deepEqual(await money(['cm-e']), { n: 1, total: 100, prior: 0 });
  assert.deepEqual(await money(['cm-f']), { n: 1, total: 600, prior: 0 });
  const [[name]] = await pool.query("SELECT name FROM users WHERE id='u-cm-l2'");
  assert.notEqual(name.name, 'منى دخول', 'the login went back to its own file and does not carry the kept file\'s name');
});
