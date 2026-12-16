'use strict';
/**
 * «صندوق خدمة العملاء» shows the WhatsApp, Messenger and Instagram conversations beside the tickets and the site's enquiries
 * (the owner, 16 Dec 2026: «كل الرسايل في مكان واحد، فلتر بالقسم، تحويل لموظف، وأرشفة بدل المسح»), against a real MariaDB:
 *   - an agent sees only the conversations handed to her; a supervisor sees them all
 *   - a conversation with no department is the sales team's, and the department filter finds it
 *   - a closed conversation is in the archive, never gone
 *   - the agent who holds a conversation may forward it to another department; a colleague may not; an unknown department is refused
 * Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const TENANT = 'tenant-unified-inbox-it';
const AGENT_BOX = JSON.stringify(['view_leads', 'manage_leads', 'use_team_inbox']);
let pool, router;

async function clean() {
  for (const table of ['inbox_threads', 'staff']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [TENANT]).catch(() => {});
  }
}

const handler = (method, path) => {
  const layer = router.stack.find(item => item.route?.path === path && item.route.methods[method]);
  assert.ok(layer, path);
  return layer.route.stack.at(-1).handle;
};
async function call(method, path, { staffId, params = {}, query = {}, body = {}, all = false } = {}) {
  const res = {
    statusCode: 200, body: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
  await handler(method, path)({
    params, body, query, headers: {}, tenantId: TENANT, user: { uid: staffId },
    staffRecord: { id: staffId, name: staffId, role: all ? 'admin' : 'sales', data_scope: all ? 'all' : null, permissions_json: all ? null : AGENT_BOX },
    isSuperAdmin: false, ip: '127.0.0.1', get: () => undefined,
  }, res);
  return res;
}
const unified = (staffId, query = {}, all = false) => call('get', '/api/admin/team-inbox/unified', { staffId, query, all });
const ids = res => res.body.conversations.map(row => row.id).sort();

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  router = require('../../routes/team-inbox');
  await clean();
  await pool.query(
    `INSERT INTO staff (id, tenant_id, name, email, phone, role, permissions_json, is_active, joined_at) VALUES
       ('ui-rep-1', ?, 'سارة', 'ui1@example.test', '1019200001', 'SALES', ?, 1, '2025-01-01'),
       ('ui-rep-2', ?, 'أحمد', 'ui2@example.test', '1019200002', 'SALES', ?, 1, '2025-01-01')`, [TENANT, AGENT_BOX, TENANT, AGENT_BOX]);
  await pool.query(
    `INSERT INTO inbox_threads (id, tenant_id, platform, contact_key, contact_name, assigned_staff_id, department, status, last_message_at) VALUES
       ('ui-wa-1', ?, 'whatsapp', '201019200101', 'منى', 'ui-rep-1', NULL, 'open', NOW() - INTERVAL 1 MINUTE),
       ('ui-ms-1', ?, 'messenger', 'psid-ui-1', 'هالة', 'ui-rep-1', 'accounting', 'open', NOW() - INTERVAL 2 MINUTE),
       ('ui-wa-2', ?, 'whatsapp', '201019200102', 'نادية', 'ui-rep-2', NULL, 'open', NOW() - INTERVAL 3 MINUTE),
       ('ui-wa-3', ?, 'whatsapp', '201019200103', 'سلمى', 'ui-rep-1', NULL, 'closed', NOW() - INTERVAL 4 MINUTE),
       ('ui-ig-1', ?, 'instagram', 'ig-ui-1', 'ريم', NULL, NULL, 'open', NOW() - INTERVAL 5 MINUTE)`,
    [TENANT, TENANT, TENANT, TENANT, TENANT]);
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('an agent sees the conversations handed to her, a supervisor sees them all, on every platform', { skip }, async () => {
  const mine = await unified('ui-rep-1');
  assert.equal(mine.statusCode, 200, JSON.stringify(mine.body));
  assert.deepEqual(ids(mine), ['ui-ms-1', 'ui-wa-1']);
  assert.equal(mine.body.seesAll, false);
  assert.equal(mine.body.departments.sales, 'المبيعات', 'the departments come with the list, for the filter');
  const everything = await unified('ui-boss', {}, true);
  assert.deepEqual(ids(everything), ['ui-ig-1', 'ui-ms-1', 'ui-wa-1', 'ui-wa-2']);
  assert.equal(everything.body.total, 4);
  assert.equal(everything.body.seesAll, true);
});

test('a conversation with no department is the sales team\'s; the filter finds each department', { skip }, async () => {
  const sales = await unified('ui-boss', { department: 'sales' }, true);
  assert.deepEqual(ids(sales), ['ui-ig-1', 'ui-wa-1', 'ui-wa-2']);
  assert.ok(sales.body.conversations.every(row => row.department === 'sales'));
  assert.deepEqual(ids(await unified('ui-boss', { department: 'accounting' }, true)), ['ui-ms-1']);
  assert.deepEqual(ids(await unified('ui-boss', { department: 'not-a-department' }, true)).length, 4, 'an unknown department filters nothing');
  assert.deepEqual(ids(await unified('ui-boss', { assignee: 'none' }, true)), ['ui-ig-1']);
  assert.deepEqual(ids(await unified('ui-boss', { assignee: 'ui-rep-2' }, true)), ['ui-wa-2']);
  assert.deepEqual(ids(await unified('ui-rep-1', { assignee: 'ui-rep-2' })), ['ui-ms-1', 'ui-wa-1'], 'an agent cannot look at a colleague\'s by naming her');
  assert.deepEqual(ids(await unified('ui-boss', { platform: 'messenger' }, true)), ['ui-ms-1']);
  assert.deepEqual(ids(await unified('ui-boss', { q: 'نادية' }, true)), ['ui-wa-2']);
});

test('a closed conversation is in the archive, never gone', { skip }, async () => {
  assert.deepEqual(ids(await unified('ui-rep-1', { archive: '1' })), ['ui-wa-3']);
  assert.deepEqual(ids(await unified('ui-rep-2', { archive: '1' })), []);
  const [[row]] = await pool.query('SELECT id FROM inbox_threads WHERE tenant_id=? AND id=?', [TENANT, 'ui-wa-3']);
  assert.ok(row);
});

test('the agent who holds it forwards it to another department; a colleague cannot; an unknown department is refused', { skip }, async () => {
  const moved = await call('post', '/api/admin/team-inbox/threads/:id/department',
    { staffId: 'ui-rep-1', params: { id: 'ui-wa-1' }, body: { department: 'collection' } });
  assert.equal(moved.statusCode, 200, JSON.stringify(moved.body));
  assert.deepEqual(moved.body, { ok: true, department: 'collection', label: 'التحصيل' });
  assert.deepEqual(ids(await unified('ui-boss', { department: 'collection' }, true)), ['ui-wa-1']);

  const colleague = await call('post', '/api/admin/team-inbox/threads/:id/department',
    { staffId: 'ui-rep-2', params: { id: 'ui-wa-1' }, body: { department: 'sales' } });
  assert.ok([403, 404].includes(colleague.statusCode), `a colleague is refused: ${colleague.statusCode}`);

  const unknown = await call('post', '/api/admin/team-inbox/threads/:id/department',
    { staffId: 'ui-boss', all: true, params: { id: 'ui-wa-1' }, body: { department: 'nowhere' } });
  assert.equal(unknown.statusCode, 400);
  assert.equal(unknown.body.code, 'UNKNOWN_DEPARTMENT');

  const boss = await call('post', '/api/admin/team-inbox/threads/:id/department',
    { staffId: 'ui-boss', all: true, params: { id: 'ui-wa-2' }, body: { department: 'hr' } });
  assert.equal(boss.statusCode, 200);
  const [[row]] = await pool.query('SELECT department FROM inbox_threads WHERE tenant_id=? AND id=?', [TENANT, 'ui-wa-2']);
  assert.equal(row.department, 'hr');
});
