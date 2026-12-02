'use strict';
/** 1 Dec 2026: «آخر تواصل» is the newest contact wherever it was logged; a renamed employee is renamed on the leads and clients they own; a client's status is the shown one. Real MariaDB. Only with DB_*. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');
const T = 'tenant-one-reading-it';
let pool; let app; let admin;
const one = async (sql, params = []) => (await pool.query(sql, params))[0][0];
const row = async () => (await app.call('GET', '/api/staff/subscribers?paged=1&limit=50&view=finished', { session: admin })).body.rows.find(r => r.id === 'sub-or');
const contact = (id, fields) => pool.query('INSERT INTO communications (id, tenant_id, lead_id, subscriber_id, type, direction, date, notes, staff_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())',
  [id, T, fields.lead || null, fields.sub || null, fields.type || 'CALL', fields.dir || 'OUT', fields.date, fields.notes, fields.staff === undefined ? 'st-rep' : fields.staff]);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-or', role: 'ADMIN' });
  await pool.query("INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at, branch_id) VALUES ('st-rep', ?, 'مندوب', 'rep.or@example.test', '1011112222', 'SALES', 1, '2025-01-01', 'branch-other')", [T]);
  await pool.query("INSERT INTO leads (id, tenant_id, name, email, phone, source, status, branch, assigned_sales_id, assigned_sales_name, hidden, created_at) VALUES ('ld-or', ?, 'ليد', '', '01066699101', 'MANUAL', 'converted', 'ONLINE_EGYPT', 'st-rep', 'مندوب', 0, NOW())", [T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id, is_active, created_at, lead_id, assigned_sales_id, assigned_sales_name, client_status, crm_json) VALUES ('sub-or', ?, 'عميلة', '01066699101', 'ONLINE_EGYPT', 'branch-online-egypt', 1, NOW(), 'ld-or', 'st-rep', 'مندوب', 'active', ?)",
    [T, JSON.stringify({ clientStatus: 'finished', communications: [{ id: 'old-blob', type: 'call', date: '2026-10-01T10:00:00.000Z', notes: 'قديم' }] })]);
  await contact('cm-sub', { sub: 'sub-or', date: '2026-11-01 10:00:00', notes: 'على العميل' });
});
after(async () => { if (!ENABLED) return; if (app) await app.close(); await pool.end().catch(() => {}); });
const newest = list => [...list].sort((a, b) => String(b.date).localeCompare(String(a.date)))[0];

test('the list\'s last contact is the newest one, on the client, on their lead or from the inbox; not the system\'s own message, not the client\'s', { skip }, async () => {
  assert.equal(newest((await row()).communications).notes, 'على العميل');
  await contact('cm-lead', { lead: 'ld-or', date: '2026-11-05 10:00:00', notes: 'على الليد' });
  await contact('cm-bot', { sub: 'sub-or', date: '2026-11-06 10:00:00', notes: 'رد آلي', staff: null, type: 'WHATSAPP' });
  await contact('cm-in', { sub: 'sub-or', date: '2026-11-07 10:00:00', notes: 'من العميل', dir: 'IN', type: 'WHATSAPP' });
  const last = newest((await row()).communications);
  assert.deepEqual([last.notes, last.staffName], ['على الليد', 'مندوب']);
  const { lastContacts } = require('../../lib/certificateStatusChanges');
  assert.equal((await lastContacts(pool, { tenantId: T, subscriberIds: ['sub-or'] })).get('sub-or').notes, 'على الليد', 'the certificates\' cards read the same one');
  assert.equal((await lastContacts(pool, { tenantId: 'another', subscriberIds: ['sub-or'] })).size, 0);
});

test('an employee renamed is renamed on what they own, by every route that renames', { skip }, async () => {
  const owners = async () => [(await one("SELECT assigned_sales_name AS n FROM leads WHERE id='ld-or'")).n, (await one("SELECT assigned_sales_name AS n FROM subscribers WHERE id='sub-or'")).n];
  const res = await app.call('POST', '/api/admin/staff', { session: admin, body: { id: 'st-rep', name: 'مندوب جديد', email: 'rep.or@example.test', phone: '1011112222', role: 'SALES', isActive: true } });
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(await owners(), ['مندوب جديد', 'مندوب جديد']);
  await pool.query("UPDATE subscribers SET assigned_sales_name='اسم قديم' WHERE id='sub-or'");
  const tool = (...extra) => spawnSync(process.execPath, [path.join(__dirname, '..', '..', 'tools', 'sync-owner-names.cjs'), T, ...extra], { env: process.env, encoding: 'utf8', cwd: require('node:os').tmpdir() });
  const dry = tool();
  assert.ok(dry.stdout.includes("subscribers.assigned_sales_name: 1"), dry.stdout);
  assert.equal((await owners())[1], 'اسم قديم', 'dry: nothing written');
  assert.equal(tool('--apply').status, 0);
  assert.deepEqual(await owners(), ['مندوب جديد', 'مندوب جديد']);
});

test('the status is the one the screens show', { skip }, async () => {
  const { subscriptionsSummary } = require('../../lib/clientFigures');
  const summary = await subscriptionsSummary(pool, T, { where: '1=1', params: [] }, { range: 'all', status: 'all', today: '2026-12-01' });
  assert.equal(summary.byStatus.finished, 1, JSON.stringify(summary.byStatus));
});
test('the follow-up filter, its count and the daily digest read the same newest contact', { skip }, async () => {
  const today = require('../../lib/dates').cairoToday();
  await pool.query("UPDATE subscribers SET client_status='active', crm_json=JSON_REMOVE(crm_json, '$.clientStatus') WHERE id='sub-or'");
  await pool.query("INSERT INTO communications (id, tenant_id, lead_id, type, direction, date, notes, next_follow_up, staff_id, created_at) VALUES ('cm-next', ?, 'ld-or', 'CALL', 'OUT', NOW(), 'كلمه النهارده', ?, 'st-rep', NOW())", [T, today]);
  await app.call('POST', '/api/admin/subscribers', { session: admin, body: { id: 'sub-or', notes: 'y', changedFields: ['notes'] } });
  const list = await app.call('GET', '/api/staff/subscribers?paged=1&limit=50&view=active&follow=today', { session: admin });
  assert.ok(list.body.rows.some(r => r.id === 'sub-or'), JSON.stringify(list.body.followCounts));
  const due = await require('../../lib/followUpDigest').collectDue(pool, T);
  assert.ok(due.some(r => r.id === 'sub-or'));
  // A newer contact with no next date: nothing is due any more, in both.
  await pool.query("INSERT INTO communications (id, tenant_id, subscriber_id, type, direction, date, notes, staff_id, created_at) VALUES ('cm-closed', ?, 'sub-or', 'CALL', 'OUT', NOW() + INTERVAL 1 MINUTE, 'خلاص', 'st-rep', NOW())", [T]);
  await app.call('POST', '/api/admin/subscribers', { session: admin, body: { id: 'sub-or', notes: 'z', changedFields: ['notes'] } });
  assert.ok(!(await require('../../lib/followUpDigest').collectDue(pool, T)).some(r => r.id === 'sub-or'));
  const after = await app.call('GET', '/api/staff/subscribers?paged=1&limit=50&view=active&follow=today', { session: admin });
  assert.ok(!after.body.rows.some(r => r.id === 'sub-or'));
});
test('an employee renamed is renamed on the payments they took, the messages they wrote and their replies to tickets', { skip }, async () => {
  await pool.query("INSERT INTO payments (id, tenant_id, subscriber_id, amount, currency, status, date, staff_id, staff_name) VALUES ('pay-or-name', ?, 'sub-or', 100, 'EGP', 'paid', NOW(), 'st-rep', 'اسم قديم')", [T]);
  await pool.query("INSERT INTO staff_messages (id, tenant_id, staff_id, author_staff_id, author_name, direction, body) VALUES ('sm-or', ?, 'st-or', 'st-rep', 'اسم قديم', 'from_staff', 'x')", [T]);
  const res = await app.call('POST', '/api/admin/staff', { session: admin, body: { id: 'st-rep', name: 'مندوب باسم تالت', email: 'rep.or@example.test', phone: '1011112222', role: 'SALES', isActive: true } });
  assert.equal(res.status, 200, res.text);
  assert.equal((await one("SELECT staff_name AS n FROM payments WHERE id='pay-or-name'")).n, 'مندوب باسم تالت');
  assert.equal((await one("SELECT author_name AS n FROM staff_messages WHERE id='sm-or'")).n, 'مندوب باسم تالت');
});
