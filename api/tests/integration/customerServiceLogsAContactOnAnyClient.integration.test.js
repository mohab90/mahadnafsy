'use strict';
/**
 * Customer service and the Dokki desk open any client's file (lib/bookingAccess.js), so they read and log its contacts and read what it owes;
 * a sales rep stays on their own clients (30 Nov 2026: 89 refused timelines in the production log). Against a real MariaDB.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const TENANT = 'tenant-cs-contact-it';
let pool; let subscribers; let content;

const person = role => ({ id: `st-cc-${role}`, name: role, role, permissions: '["view_subscribers","manage_payments"]' });

async function call(router, method, path, role, body = {}) {
  const layer = router.stack.find(item => item.route?.path === path && item.route.methods[method]);
  const res = { statusCode: 200, body: null, set() { return this; }, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; } };
  const req = { params: { id: 'sub-cc-1' }, body, query: {}, headers: {}, tenantId: TENANT, user: { uid: 'u', email: 'x@example.test' }, staffRecord: person(role), isSuperAdmin: false, ip: '127.0.0.1', get: () => undefined };
  for (const handle of layer.route.stack.map(entry => entry.handle).filter(fn => !['requireAuth', 'requireAdminOrStaff'].includes(fn.name))) {
    let advanced = false;
    await handle(req, res, () => { advanced = true; });
    if (!advanced) break;
  }
  return res;
}
const clean = async () => { for (const table of ['communications', 'subscribers', 'activity_logs', 'audit_events']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [TENANT]).catch(() => {}); };
before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await clean();
  subscribers = require('../../routes/admin/subscribers');
  content = require('../../routes/core/content');
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [TENANT, TENANT]).catch(() => {});
  await pool.query("INSERT INTO subscribers (id, tenant_id, client_code, name, email, phone, branch, is_active) VALUES ('sub-cc-1', ?, 'CC900001', 'عميل', 'cc@example.test', '01099990001', 'ONLINE_EGYPT', 1)", [TENANT]);
});
after(async () => { if (!ENABLED) return; await clean(); await pool.end(); });

for (const [role, allowed] of [['support', true], ['daqqi_manager', true], ['sales', false], ['collection', false]]) {
  test(`${role} ${allowed ? 'reads and logs' : 'neither reads nor logs'} another's client's contacts`, { skip }, async () => {
    const read = await call(subscribers, 'get', '/api/staff/subscribers/:id/timeline', role);
    assert.equal(read.statusCode, allowed ? 200 : 404, JSON.stringify(read.body));
    const wrote = await call(subscribers, 'post', '/api/staff/subscribers/:id/communications', role, { type: 'call', notes: 'اتكلمنا', outcome: 'answered' });
    assert.equal(wrote.statusCode, allowed ? 200 : 404, JSON.stringify(wrote.body));
    const money = await call(content, 'get', '/api/admin/clients/:id/money', role);
    assert.equal(money.statusCode, allowed ? 200 : 403, JSON.stringify(money.body));
  });
}

// 7 Dec 2026 live test: a lead's file said «التواصل (0)» beside a leads table that counted two. The file asks for the contacts with the lead's id.
test('a lead\'s file reads the lead\'s own contacts, and its answer carries them', { skip }, async () => {
  await pool.query("INSERT INTO leads (id, tenant_id, client_code, name, phone, status, branch, source) VALUES ('lead-cc-1', ?, 'CC900002', 'ليد', '01099990002', 'contacted', 'ONLINE_EGYPT', 'website')", [TENANT]);
  await pool.query(
    `INSERT INTO communications (id, tenant_id, lead_id, type, date, notes) VALUES
       ('cm-cc-1', ?, 'lead-cc-1', 'CALL', NOW() - INTERVAL 1 DAY, 'أول مكالمة'), ('cm-cc-2', ?, 'lead-cc-1', 'WHATSAPP', NOW(), 'رسالة')`, [TENANT, TENANT]);
  const callAs = async (method, path, params) => {
    const layer = subscribers.stack.find(item => item.route?.path === path && item.route.methods[method]);
    const res = { statusCode: 200, body: null, set() { return this; }, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; } };
    const req = { params, body: {}, query: {}, headers: {}, tenantId: TENANT, user: { uid: 'u', email: 'x@example.test' }, staffRecord: null, isSuperAdmin: true, ip: '127.0.0.1', get: () => undefined };
    for (const handle of layer.route.stack.map(entry => entry.handle).filter(fn => !['requireAuth', 'requireAdminOrStaff'].includes(fn.name))) {
      let advanced = false;
      await handle(req, res, () => { advanced = true; });
      if (!advanced) break;
    }
    return res;
  };
  const timeline = await callAs('get', '/api/staff/subscribers/:id/communications', { id: 'lead-cc-1' });
  assert.equal(timeline.statusCode, 200, JSON.stringify(timeline.body));
  assert.deepEqual(timeline.body.map(entry => entry.notes), ['رسالة', 'أول مكالمة']);
  const file = await callAs('get', '/api/staff/client/:code', { code: 'CC900002' });
  assert.equal(file.statusCode, 200, JSON.stringify(file.body));
  assert.equal(file.body.type, 'lead');
  assert.equal(file.body.data.communications.length, 2, 'the count on the file is the table\'s');
  await pool.query("DELETE FROM leads WHERE tenant_id=?", [TENANT]);
});
