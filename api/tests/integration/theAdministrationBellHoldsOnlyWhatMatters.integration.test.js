'use strict';
/**
 * «الإشعارات بتاعت الادارة ملهاش لازمة» (29 Nov 2026), on a real MariaDB: the owner's and the admin's bell holds the money, the requests and the failures, whoever they were
 * addressed to nobody else, and none of a rep's follow-ups, new messages or leads; the rep keeps his own and the sales manager the team's. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-admin-bell-it';
let pool; let router;

const ADMIN = { id: 'st-bell-admin', name: 'أدمن', role: 'admin', permissions_json: null };
const REP = { id: 'st-bell-rep', name: 'مندوبة', role: 'sales', permissions_json: null };
const MANAGER = { id: 'st-bell-mgr', name: 'مدير أونلاين', role: 'online_manager', permissions_json: null };

async function bell(staff, isSuperAdmin = false) {
  const layer = router.stack.find(item => item.route?.path === '/api/admin/notifications' && item.route.methods.get);
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; } };
  const req = { params: {}, body: {}, query: {}, headers: {}, tenantId: T, user: { uid: `u-${staff.id}`, email: `${staff.id}@example.test` }, staffRecord: staff, isSuperAdmin, get: () => undefined };
  const handler = layer.route.stack[layer.route.stack.length - 1].handle;
  await handler(req, res);
  assert.equal(res.statusCode, 200);
  return res.body;
}
const titles = body => body.rows.map(row => row.title).sort();

async function clean() {
  for (const table of ['notification_reads', 'notifications', 'staff']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
}
const add = (type, title, recipient = null) => pool.query(
  'INSERT INTO notifications (id, tenant_id, recipient_staff_id, type, title, message, data_json) VALUES (UUID(), ?, ?, ?, ?, ?, ?)', [T, recipient, type, title, title, '{}']);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  router = require('../../routes/notifications');
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  let n = 0;
  for (const staff of [ADMIN, REP, MANAGER]) {
    n += 1;
    await pool.query("INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at) VALUES (?, ?, ?, ?, ?, ?, 1, '2024-01-01')", [staff.id, T, staff.name, `${staff.id}@example.test`, `101234070${n}`, staff.role.toUpperCase()]);
  }
  await add('payment', 'دفعة مستنية');
  await add('refund', 'استرداد');
  await add('alert', 'تنبيه أمني');
  await add('delivery_failed', 'قناة إيميل متوقفة');
  await add('info', 'متابعات النهارده', REP.id);
  await add('followup', 'عندك متابعات', REP.id);
  await add('followup', 'متابعات الأدمن نفسه', ADMIN.id);
  await add('followup_team', 'متابعات الفريق');
  await add('whatsapp', 'رد جديد على واتساب', REP.id);
  await add('inbox', 'محادثة جديدة');
  await add('lead', 'ليدز اتعينت ليك', REP.id);
  await add('delivery_failed', 'رسالة واتساب لم تصل', REP.id);
  await add('hr', 'طلب إجازة', ADMIN.id);
});
after(async () => {
  if (!ENABLED) return;
  await clean();
  await pool.end();
});

test('the admin hears of money and failures, and nothing a rep works on — even when it was addressed to the admin', { skip }, async () => {
  const expected = ['استرداد', 'تنبيه أمني', 'دفعة مستنية', 'طلب إجازة', 'قناة إيميل متوقفة'].sort();
  assert.deepEqual(titles(await bell(ADMIN)), expected);
  assert.deepEqual(titles(await bell({ id: '', role: 'admin' }, true)).filter(title => !title.includes('طلب')), expected.filter(title => !title.includes('طلب')), 'the owner without a staff record');
  assert.equal((await bell(ADMIN)).unread, expected.length);
});

test('the rep keeps his own, the sales manager the team\'s, and neither sees the money', { skip }, async () => {
  assert.deepEqual(titles(await bell(REP)), ['رسالة واتساب لم تصل', 'رد جديد على واتساب', 'عندك متابعات', 'ليدز اتعينت ليك', 'متابعات النهارده', 'محادثة جديدة'].sort());
  const manager = titles(await bell(MANAGER));
  assert.ok(manager.includes('متابعات الفريق'));
  assert.ok(manager.includes('محادثة جديدة'));
  assert.ok(!manager.includes('متابعات الأدمن نفسه'), 'what was addressed to the admin stays with the admin');
});
