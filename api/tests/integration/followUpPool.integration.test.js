'use strict';
/**
 * «لما موظف يسيب الشغل، الداتا بتاعته ترجع للمبيعات في تاب داتا متابعة» (15 Nov 2026, the owner). The leads and clients on a leaver's name wait unassigned in the pool the sales manager distributes;
 * their open tasks go round-robin to the colleagues left in the same role and branch; a lead that was already lost or won stays where it is; each move leaves a trail; only a sales manager
 * distributes, and only what is still in the pool. Real MariaDB.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-fupool-it';
let pool; let pool_; let router;

async function call(method, path, { body = {}, query = {}, who = { isSuperAdmin: true, staffRecord: null } } = {}) {
  const layer = router.stack.find(item => item.route?.path === path && item.route.methods[method]);
  assert.ok(layer, `${method} ${path}`);
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; } };
  const req = { params: {}, body, query, headers: {}, tenantId: T, user: { uid: 'u', email: 'boss-fp@example.test' }, ip: '127.0.0.1', get: () => undefined, ...who };
  for (const handle of layer.route.stack.map(entry => entry.handle).filter(fn => !['requireAuth', 'requireAdminOrStaff'].includes(fn.name))) {
    let advanced = false;
    await handle(req, res, () => { advanced = true; });
    if (!advanced) break;
  }
  return res;
}

async function clean() {
  for (const table of ['tasks', 'lead_timeline', 'activity_logs', 'audit_logs', 'leads', 'subscribers', 'staff']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  }
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  pool_ = require('../../lib/followUpPool');
  router = require('../../routes/follow-up-pool');
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query(
    `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at, branch_id) VALUES
       ('fp-leaver', ?, 'منى المغادرة', 'leaver-fp@example.test', '1019400001', 'SALES', 1, '2024-01-01', 'branch-daqqi'),
       ('fp-a', ?, 'أ زميلة', 'a-fp@example.test', '1019400002', 'SALES', 1, '2024-01-01', 'branch-daqqi'),
       ('fp-b', ?, 'ب زميلة', 'b-fp@example.test', '1019400003', 'SALES', 1, '2024-01-01', 'branch-daqqi'),
       ('fp-far', ?, 'ج فرع تاني', 'c-fp@example.test', '1019400004', 'SALES', 1, '2024-01-01', 'branch-tagamoa'),
       ('fp-off', ?, 'د غير نشطة', 'd-fp@example.test', '1019400005', 'SALES', 0, '2024-01-01', 'branch-daqqi'),
       ('fp-cs', ?, 'هـ خدمة', 'e-fp@example.test', '1019400006', 'SUPPORT', 1, '2024-01-01', 'branch-daqqi'),
       ('fp-mgr', ?, 'مدير المبيعات', 'm-fp@example.test', '1019400007', 'ONLINE_MANAGER', 1, '2024-01-01', 'branch-daqqi')`, [T, T, T, T, T, T, T]);
  await pool.query(
    `INSERT INTO leads (id, tenant_id, name, phone, source, status, assigned_sales_id, assigned_sales_name) VALUES
       ('fp-l1', ?, 'ليد ١', '1019401001', 'test', 'new', 'fp-leaver', 'منى المغادرة'),
       ('fp-l2', ?, 'ليد ٢', '1019401002', 'test', 'contacted', 'fp-leaver', 'منى المغادرة'),
       ('fp-lost', ?, 'ليد خسران', '1019401003', 'test', 'lost', 'fp-leaver', 'منى المغادرة'),
       ('fp-other', ?, 'ليد حد تاني', '1019401004', 'test', 'new', 'fp-a', 'أ زميلة')`, [T, T, T, T]);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id, assigned_sales_id, assigned_sales_name) VALUES
       ('fp-c1', ?, 'عميلة ١', '1019402001', 'DAQQI', 'branch-daqqi', 'fp-leaver', 'منى المغادرة')`, [T]);
  // A stopped client with instalments still due goes to the pool as well (7 Dec 2026 review, B10).
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id, assigned_sales_id, assigned_sales_name, is_active) VALUES ('fp-c2', ?, 'عميلة موقوفة', '1019402002', 'DAQQI', 'branch-daqqi', 'fp-leaver', 'منى المغادرة', 0)", [T]);
  await pool.query(
    `INSERT INTO tasks (id, tenant_id, title, assigned_to, assigned_name, status, due_date) VALUES
       ('fp-t1', ?, 'مهمة ١', 'fp-leaver', 'منى المغادرة', 'todo', '2026-11-20'),
       ('fp-t2', ?, 'مهمة ٢', 'fp-leaver', 'منى المغادرة', 'in_progress', '2026-11-21'),
       ('fp-t3', ?, 'مهمة ٣', 'fp-leaver', 'منى المغادرة', 'todo', '2026-11-22'),
       ('fp-t4', ?, 'مهمة ٤', 'fp-leaver', 'منى المغادرة', 'todo', '2026-11-23'),
       ('fp-tdone', ?, 'مهمة خلصت', 'fp-leaver', 'منى المغادرة', 'done', '2026-11-01')`, [T, T, T, T, T]);
});
after(async () => {
  if (!ENABLED) return;
  await clean();
  await pool.end();
});

const handBack = async () => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[staff]] = await conn.query("SELECT id, name, role, branch_id FROM staff WHERE id='fp-leaver'");
    const moved = await pool_.handBackWork(conn, { tenantId: T, staff, actor: 'HR' });
    await conn.commit();
    return moved;
  } finally { conn.release(); }
};

test('a leaver\'s open leads and clients wait in the pool, tasks go round-robin to the role and branch, finished work stays', { skip }, async () => {
  const moved = await handBack();
  assert.deepEqual([moved.leads, moved.clients, moved.tasks], [2, 2, 4]);
  const [leads] = await pool.query("SELECT id, assigned_sales_id, followup_pool_at, followup_pool_from FROM leads WHERE tenant_id=? ORDER BY id", [T]);
  const byId = Object.fromEntries(leads.map(row => [row.id, row]));
  for (const id of ['fp-l1', 'fp-l2']) assert.deepEqual([byId[id].assigned_sales_id, !!byId[id].followup_pool_at, byId[id].followup_pool_from], [null, true, 'fp-leaver'], id);
  assert.equal(byId['fp-lost'].assigned_sales_id, 'fp-leaver', 'a lost lead is not open work');
  assert.equal(byId['fp-other'].assigned_sales_id, 'fp-a', 'somebody else\'s lead is untouched');
  const [[client]] = await pool.query("SELECT assigned_sales_id, followup_pool_at FROM subscribers WHERE id='fp-c1'");
  assert.deepEqual([client.assigned_sales_id, !!client.followup_pool_at], [null, true]);

  const [tasks] = await pool.query("SELECT id, assigned_to FROM tasks WHERE tenant_id=? ORDER BY id", [T]);
  const owner = Object.fromEntries(tasks.map(row => [row.id, row.assigned_to]));
  assert.deepEqual([owner['fp-t1'], owner['fp-t2'], owner['fp-t3'], owner['fp-t4']], ['fp-a', 'fp-b', 'fp-a', 'fp-b'], 'turns, in due-date order, among the active same-role same-branch colleagues only');
  assert.equal(owner['fp-tdone'], 'fp-leaver', 'a finished task stays with who did it');

  assert.equal(Number((await pool.query("SELECT COUNT(*) n FROM lead_timeline WHERE tenant_id=? AND event_type='follow_up_pool'", [T]))[0][0].n), 2, 'a timeline entry per lead');
  assert.equal(Number((await pool.query("SELECT COUNT(*) n FROM activity_logs WHERE tenant_id=? AND action='follow_up_pool' AND entity='task'", [T]))[0][0].n), 4, 'a log row per task');
  assert.equal(Number((await pool.query("SELECT COUNT(*) n FROM activity_logs WHERE tenant_id=? AND action='follow_up_pool' AND entity='subscriber'", [T]))[0][0].n), 2);
});

test('with no colleague of the role left, a task is unassigned rather than left on a closed account', { skip }, async () => {
  await pool.query("UPDATE staff SET is_active=0 WHERE tenant_id=? AND role='SALES' AND id<>'fp-leaver'", [T]);
  await pool.query("INSERT INTO tasks (id, tenant_id, title, assigned_to, assigned_name, status) VALUES ('fp-t5', ?, 'مهمة أخيرة', 'fp-leaver', 'منى المغادرة', 'todo')", [T]);
  const moved = await handBack();
  assert.equal(moved.tasks, 1);
  assert.equal((await pool.query("SELECT assigned_to FROM tasks WHERE id='fp-t5'"))[0][0].assigned_to, null);
  await pool.query("UPDATE staff SET is_active=1 WHERE tenant_id=? AND id IN ('fp-a','fp-b')", [T]);
});

test('the pool lists what was handed back, a manager distributes it, and a row that left the pool cannot be taken twice', { skip }, async () => {
  const list = await call('get', '/api/admin/follow-up-pool');
  assert.equal(list.statusCode, 200, JSON.stringify(list.body));
  assert.deepEqual(list.body.counts, { leads: 2, clients: 2 });
  assert.deepEqual(list.body.rows.map(row => row.type).sort(), ['client', 'client', 'lead', 'lead']);
  assert.equal(list.body.rows[0].fromName, 'منى المغادرة');
  assert.equal((await call('get', '/api/admin/follow-up-pool', { query: { search: '1019401001' } })).body.rows.length, 1);

  const rep = { isSuperAdmin: false, staffRecord: { id: 'fp-a', name: 'أ زميلة', role: 'sales', permissions_json: JSON.stringify(['view_leads', 'manage_leads']) } };
  assert.equal((await call('post', '/api/admin/follow-up-pool/distribute', { who: rep, body: { items: [{ type: 'lead', id: 'fp-l1' }], staffIds: ['fp-a'] } })).statusCode, 403, 'a rep does not distribute');

  const manager = { isSuperAdmin: false, staffRecord: { id: 'fp-mgr', name: 'مدير المبيعات', role: 'online_manager', permissions_json: JSON.stringify(['view_leads', 'manage_leads']) } };
  const items = [{ type: 'lead', id: 'fp-l1' }, { type: 'lead', id: 'fp-l2' }, { type: 'client', id: 'fp-c1' }, { type: 'client', id: 'fp-c2' }, { type: 'lead', id: 'fp-other' }];
  const done = await call('post', '/api/admin/follow-up-pool/distribute', { who: manager, body: { items, staffIds: ['fp-a', 'fp-b'] } });
  assert.equal(done.statusCode, 200, JSON.stringify(done.body));
  assert.deepEqual([done.body.leads, done.body.clients], [2, 2], 'fp-other was never in the pool');
  assert.deepEqual(done.body.perPerson, { 'fp-a': 2, 'fp-b': 2 }, 'turns between the two');
  assert.equal((await pool.query("SELECT assigned_sales_id FROM leads WHERE id='fp-other'"))[0][0].assigned_sales_id, 'fp-a', 'a lead outside the pool is not moved');
  assert.deepEqual((await call('get', '/api/admin/follow-up-pool')).body.counts, { leads: 0, clients: 0 }, 'distributed rows leave the tab');
  assert.equal(Number((await pool.query("SELECT COUNT(*) n FROM lead_timeline WHERE tenant_id=? AND event_type='follow_up_pool_assigned'", [T]))[0][0].n), 2);
  const again = await call('post', '/api/admin/follow-up-pool/distribute', { who: manager, body: { items, staffIds: ['fp-b'] } });
  assert.deepEqual([again.body.leads, again.body.clients], [0, 0], 'nothing is taken twice');
  assert.equal((await call('post', '/api/admin/follow-up-pool/distribute', { who: manager, body: { items, staffIds: ['fp-off'] } })).statusCode, 400, 'an inactive person cannot receive');
});
