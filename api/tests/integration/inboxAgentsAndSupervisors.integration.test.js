'use strict';
/**
 * Owner's decision of 26 Nov 2026 (replacing the lead-scope rule of 11 Nov): the inbox is open only to the people ticked «صندوق الرسائل»;
 * a supervisor — the owner, the admin role, a manager (Hazem) — sees every conversation and is never handed one; an agent sees only the
 * conversations handed to her, on WhatsApp, Messenger and Instagram alike («اللى خد رسايل التاني ميشوفهاش»). Every route (list, counts, a
 * thread, its contact panel, reply, assign, notes, labels, search, stats) and every notification follows it. Two agents, Hazem and the
 * admin, against a real MariaDB. Runs only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
process.env.WHATSAPP_OUTBOUND_CATEGORIES = 'all';
const skip = !ENABLED && 'no DB_* configured';
const TENANT = 'tenant-inbox-agents-it';
let pool, router;

const sentToMeta = [];
const realFetch = global.fetch;
const BOX = JSON.stringify(['view_leads', 'manage_leads', 'use_team_inbox']);
const AGENT_A = { id: 'ia-agent-a', name: 'رودينا', role: 'sales', data_scope: 'all', permissions_json: BOX };
const AGENT_B = { id: 'ia-agent-b', name: 'دنيا', role: 'support', data_scope: 'all', permissions_json: BOX };
const HAZEM = { id: 'ia-hazem', name: 'حازم', role: 'manager', data_scope: 'all', permissions_json: BOX };
const ADMIN = { id: 'ia-boss', name: 'المدير', role: 'admin', data_scope: 'all', permissions_json: null };

async function clean() {
  for (const table of ['notifications', 'inbox_notes', 'inbox_threads', 'communications', 'leads', 'subscribers', 'staff', 'tenant_settings']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [TENANT]).catch(() => {});
  }
  await pool.query('DELETE FROM tenants WHERE id=?', [TENANT]).catch(() => {});
}
async function call(method, path, { as, params = {}, query = {}, body = {} } = {}) {
  const layer = router.stack.find(item => item.route?.path === path && item.route.methods[method]);
  assert.ok(layer, path);
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; } };
  await layer.route.stack.at(-1).handle({
    params, body, query, headers: {}, tenantId: TENANT, user: { uid: as.id }, staffRecord: as, isSuperAdmin: false, ip: '127.0.0.1', get: () => undefined,
  }, res);
  return res;
}
const ids = res => res.body.threads.map(thread => thread.id).sort();

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  router = require('../../routes/team-inbox');
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'Inbox Agents IT', 'active')", [TENANT, TENANT]);
  for (const person of [AGENT_A, AGENT_B, HAZEM, ADMIN, { id: 'ia-rep', role: 'sales', permissions_json: JSON.stringify(['view_leads']) }]) {
    await pool.query(
      `INSERT INTO staff (id, tenant_id, name, email, phone, role, permissions_json, is_active, joined_at) VALUES (?,?,?,?,?,?,?,1,'2025-01-01')`,
      [person.id, TENANT, person.id, `${person.id}@inbox-agents.test`, `0109308${String(Math.floor(Math.random() * 9000) + 1000)}`, person.role.toUpperCase(), person.permissions_json]);
  }
  await pool.query(
    `INSERT INTO leads (id, tenant_id, name, phone, source, status, hidden, branch, assigned_sales_id) VALUES
       ('ia-lead-a', ?, 'عميلة أ', '1019300011', 'fb', 'new', 0, 'ONLINE_EGYPT', 'ia-rep'),
       ('ia-lead-b', ?, 'عميلة ب', '1019300012', 'fb', 'new', 0, 'ONLINE_EGYPT', 'ia-rep')`, [TENANT, TENANT]);
  const thread = (id, key, platform, leadId, staffId, label) => pool.query(
    `INSERT INTO inbox_threads (id, tenant_id, platform, contact_key, lead_id, assigned_staff_id, status, unread_count, last_direction,
        last_inbound_at, last_message_at, last_preview, labels, contact_name)
     VALUES (?,?, ?, ?, ?, ?, 'open', 1, 'IN', NOW(), NOW(), 'مرحبا', ?, ?)`,
    [id, TENANT, platform, key, leadId, staffId, label ? JSON.stringify([label]) : null, `${key}-name`]);
  await thread('ia-th-a', '201019300011', 'whatsapp', 'ia-lead-a', 'ia-agent-a', 'خاص-أ');
  await thread('ia-th-b', '201019300012', 'whatsapp', 'ia-lead-b', 'ia-agent-b', 'خاص-ب');
  await thread('ia-th-m', 'psid-ia-1', 'messenger', null, 'ia-agent-b', null);
  await thread('ia-th-u', '201019399911', 'whatsapp', null, null, null);
  await pool.query(
    `INSERT INTO communications (id, tenant_id, lead_id, type, direction, thread_id, date, notes) VALUES
       ('ia-c-a', ?, 'ia-lead-a', 'WHATSAPP', 'IN', 'ia-th-a', NOW(), 'رسالة أ'),
       ('ia-c-b', ?, 'ia-lead-b', 'WHATSAPP', 'IN', 'ia-th-b', NOW(), 'رسالة ب')`, [TENANT, TENANT]);
  await pool.query("INSERT INTO inbox_notes (id, tenant_id, thread_id, staff_id, body) VALUES ('ia-n-b', ?, 'ia-th-b', 'ia-agent-b', 'ملاحظة ب')", [TENANT]);
  global.fetch = async (url, options = {}) => { sentToMeta.push({ url: String(url), options }); return { ok: true, status: 200, json: async () => ({}) }; };
});
after(async () => { if (ENABLED) { global.fetch = realFetch; await clean(); await pool.end(); setTimeout(() => process.exit(), 300).unref(); } });

test('an agent lists, counts, searches and labels only the conversations handed to her — whatever her data scope', { skip }, async () => {
  assert.deepEqual(ids(await call('get', '/api/admin/team-inbox/threads', { as: AGENT_A, query: { view: 'all' } })), ['ia-th-a']);
  assert.deepEqual(ids(await call('get', '/api/admin/team-inbox/threads', { as: AGENT_B, query: { view: 'all' } })), ['ia-th-b', 'ia-th-m'], 'WhatsApp and Messenger alike');
  for (const query of [{ q: 'عميلة ب' }, { q: '1019300012' }, { label: 'خاص-ب' }, { platform: 'messenger' }]) {
    assert.deepEqual(ids(await call('get', '/api/admin/team-inbox/threads', { as: AGENT_A, query: { view: 'all', ...query } })), [], JSON.stringify(query));
  }
  assert.deepEqual(ids(await call('get', '/api/admin/team-inbox/threads', { as: AGENT_A, query: { view: 'unassigned' } })), ['ia-th-a'], 'asking for the unassigned gives her own list');
  const counts = await call('get', '/api/admin/team-inbox/counts', { as: AGENT_A });
  assert.deepEqual([counts.body.mine, counts.body.unassigned, counts.body.all], [1, 0, null], 'the badges are hers, not the company\'s');
  const labels = (await call('get', '/api/admin/team-inbox/labels', { as: AGENT_A })).body.map(row => row.label);
  assert.deepEqual(labels, ['خاص-أ']);
});

test('an agent cannot open, read, reply to, hand over, close, note or label a colleague\'s conversation, nor one nobody holds', { skip }, async () => {
  const attempts = [
    ['get', '/api/admin/team-inbox/threads/:id'],
    ['get', '/api/admin/team-inbox/threads/:id/contact'],
    ['post', '/api/admin/team-inbox/threads/:id/reply', { text: 'مرحبا' }],
    ['post', '/api/admin/team-inbox/threads/:id/claim'],
    ['post', '/api/admin/team-inbox/threads/:id/assign', { staffId: 'ia-agent-a' }],
    ['post', '/api/admin/team-inbox/threads/:id/status', { status: 'closed' }],
    ['post', '/api/admin/team-inbox/threads/:id/notes', { body: 'x' }],
    ['post', '/api/admin/team-inbox/threads/:id/labels', { labels: ['x'] }],
    ['post', '/api/admin/team-inbox/threads/:id/bot', { paused: true }],
  ];
  sentToMeta.length = 0;
  for (const id of ['ia-th-b', 'ia-th-m', 'ia-th-u']) {
    for (const [method, path, body] of attempts) {
      const res = await call(method, path, { as: AGENT_A, params: { id }, body });
      assert.equal(res.statusCode, 404, `${id}: ${method} ${path} answered ${res.statusCode}`);
    }
  }
  assert.equal(sentToMeta.length, 0, 'nothing was sent to the customer');
  const [[row]] = await pool.query("SELECT assigned_staff_id, status FROM inbox_threads WHERE tenant_id=? AND id='ia-th-b'", [TENANT]);
  assert.deepEqual({ ...row }, { assigned_staff_id: 'ia-agent-b', status: 'open' }, 'and nothing on it changed');
  const own = await call('get', '/api/admin/team-inbox/threads/:id', { as: AGENT_A, params: { id: 'ia-th-a' } });
  assert.deepEqual([own.statusCode, own.body.messages.map(m => m.text)], [200, ['رسالة أ']]);
});

test('Hazem and the admin see every conversation, the unassigned one included, with the company\'s counts', { skip }, async () => {
  for (const supervisor of [HAZEM, ADMIN]) {
    assert.deepEqual(ids(await call('get', '/api/admin/team-inbox/threads', { as: supervisor, query: { view: 'all' } })), ['ia-th-a', 'ia-th-b', 'ia-th-m', 'ia-th-u'], supervisor.id);
    assert.equal((await call('get', '/api/admin/team-inbox/counts', { as: supervisor })).body.all, 4);
    assert.equal((await call('get', '/api/admin/team-inbox/threads/:id', { as: supervisor, params: { id: 'ia-th-b' } })).statusCode, 200);
  }
});

test('a conversation is handed only to an agent: never to Hazem, never to someone without the box', { skip }, async () => {
  const agents = (await call('get', '/api/admin/team-inbox/agents', { as: HAZEM })).body.map(row => row.id).sort();
  assert.deepEqual(agents, ['ia-agent-a', 'ia-agent-b']);
  assert.equal((await call('post', '/api/admin/team-inbox/threads/:id/assign', { as: HAZEM, params: { id: 'ia-th-u' }, body: { staffId: 'ia-hazem' } })).statusCode, 400);
  assert.equal((await call('post', '/api/admin/team-inbox/threads/:id/assign', { as: HAZEM, params: { id: 'ia-th-u' }, body: { staffId: 'ia-rep' } })).statusCode, 400);
  const given = await call('post', '/api/admin/team-inbox/threads/:id/assign', { as: HAZEM, params: { id: 'ia-th-u' }, body: { staffId: 'ia-agent-a' } });
  assert.equal(given.statusCode, 200, JSON.stringify(given.body));
  assert.deepEqual(ids(await call('get', '/api/admin/team-inbox/threads', { as: AGENT_A, query: { view: 'all' } })), ['ia-th-a', 'ia-th-u']);
  await pool.query("UPDATE inbox_threads SET assigned_staff_id=NULL WHERE tenant_id=? AND id='ia-th-u'", [TENANT]);
});

test('a new message tells the agent who holds the conversation, else the supervisors — never the lead\'s sales rep', { skip }, async () => {
  const { notifyInbox } = require('../../lib/inboxAccess');
  const recipients = async thread => {
    await pool.query('DELETE FROM notifications WHERE tenant_id=?', [TENANT]);
    await notifyInbox({ type: 'whatsapp', title: 't', message: 'm', data: {}, tenantId: TENANT, thread });
    const [rows] = await pool.query('SELECT recipient_staff_id FROM notifications WHERE tenant_id=?', [TENANT]);
    return rows.map(row => row.recipient_staff_id).sort();
  };
  assert.deepEqual(await recipients({ assignedStaffId: 'ia-agent-b' }), ['ia-agent-b']);
  assert.deepEqual(await recipients({ leadId: 'ia-lead-b' }), ['ia-boss', 'ia-hazem'], 'nobody holds it: the supervisors, not the lead\'s rep');

  // The real inbound path: a stranger writes to the company number — the conversation is handed at once to the agent holding the fewest.
  await pool.query('DELETE FROM notifications WHERE tenant_id=?', [TENANT]);
  await require('../../lib/whatsappInbound').recordInboundMessage({
    tenantId: TENANT, providerMessageId: 'ia-wa-1', from: '201019377777', body: 'عايزة أسأل', timestamp: Math.floor(Date.now() / 1000),
  });
  const [[made]] = await pool.query("SELECT assigned_staff_id FROM inbox_threads WHERE tenant_id=? AND contact_key LIKE '%1019377777'", [TENANT]);
  assert.equal(made.assigned_staff_id, 'ia-agent-a', 'agent A holds one conversation, agent B two');
  const [rows] = await pool.query("SELECT recipient_staff_id FROM notifications WHERE tenant_id=? AND recipient_staff_id IS NOT NULL", [TENANT]);
  assert.ok(rows.every(row => row.recipient_staff_id === 'ia-agent-a'), JSON.stringify(rows));
});
