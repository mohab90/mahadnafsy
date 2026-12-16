'use strict';
// Seed rows stand for data already in the database: they go in as they are, with the table links unchecked (migration 492 keys new writes only).
/**
 * Two reads sped up at production scale (migration 430) and proved to answer exactly what they answered before, on a real MariaDB.
 *
 * 1. The collection officer's lead scope reads leads.client_cs_id (kept by triggers on subscribers and leads) instead of an OR with a subquery. The oracle is the old SQL itself,
 *    run beside the new scope after every kind of write that can move a lead between officers: the same lead ids, for each officer and for nobody.
 * 2. GET /api/admin/subscribers/count reads subscribers.client_status_shown and lists the staff e-mails instead of probing the staff table for each client. The oracle is the
 *    old query (lib/crmColumns.js ownedSql + NOT EXISTS), run beside the route for a super admin, a collection officer, a rep and a branch desk.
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
const T = 'tenant-cs-scope-it';
const C1 = 'st-csi-col1';
const C2 = 'st-csi-col2';
let pool; let leadScope; let ownedSql; let ownOrPlaced; let stafflists;

const OLD_SCOPE = (officer) => ({
  sql: ' AND (l.assigned_cs_id=? OR l.id IN (SELECT lead_id FROM subscribers WHERE tenant_id=? AND assigned_cs_id=? AND lead_id IS NOT NULL))',
  params: [officer, T, officer],
});
const idsWith = async scope => (await pool.query(`SELECT l.id FROM leads l WHERE l.tenant_id=?${scope.sql} ORDER BY l.id`, [T, ...scope.params]))[0].map(row => row.id);
async function sameLeadsAsBefore(label) {
  for (const officer of [C1, C2, 'st-csi-nobody']) {
    const now = leadScope({ tenantId: T, staffRecord: { id: officer, role: 'COLLECTION' }, isSuperAdmin: false }, 'l');
    assert.equal(now.scope, 'assigned_cs');
    assert.deepEqual(await idsWith(now), await idsWith(OLD_SCOPE(officer)), `${label}: ${officer}`);
  }
}
const lead = (id, cs = null) => pool.query("INSERT INTO leads (id, tenant_id, name, phone, source, status, hidden, assigned_cs_id) VALUES (?, ?, ?, ?, 'test', 'new', 0, ?)", [id, T, id, `0102${String(2000000 + ++counter)}`, cs]);
let counter = 0;
const client = (id, leadId, cs, extra = {}) => pool.query(
  `SET STATEMENT foreign_key_checks=0 FOR INSERT INTO subscribers (id, tenant_id, name, email, phone, branch, is_active, lead_id, assigned_cs_id, assigned_sales_id, client_status, crm_json, deleted_at)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  [id, T, id, extra.email === undefined ? `${id}@csi.test` : extra.email, `0111${String(1000000 + ++counter)}`, extra.branch || 'ONLINE_EGYPT', extra.active === 0 ? 0 : 1, leadId, cs,
    extra.sales || null, extra.status === undefined ? null : extra.status, extra.crm === undefined ? null : extra.crm, extra.deleted ? new Date() : null]);
const clientCs = async id => (await pool.query('SELECT client_cs_id FROM leads WHERE id=?', [id]))[0][0].client_cs_id;

async function clean() {
  for (const table of ['subscribers', 'leads', 'staff']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  ({ leadScope } = require('../../lib/leadAccess'));
  ({ ownedSql } = require('../../lib/crmColumns'));
  ({ ownOrPlaced } = require('../../lib/coursePlacement'));
  stafflists = require('../../routes/admin/stafflists');
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query(
    `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at) VALUES
       (?, ?, 'تحصيل ١', 'col1@csi.test', '1019800001', 'COLLECTION', 1, '2025-01-01'),
       (?, ?, 'تحصيل ٢', 'col2@csi.test', '1019800002', 'COLLECTION', 1, '2025-01-01'),
       ('st-csi-rep', ?, 'مندوب', 'rep@csi.test', '1019800003', 'SALES', 1, '2025-01-01'),
       ('st-csi-old', ?, 'قديم', 'former@csi.test', '1019800004', 'SALES', 0, '2025-01-01')`, [C1, T, C2, T, T, T]);
});
after(async () => {
  if (!ENABLED) return;
  await clean();
  await pool.end();
});

test('the collection scope names the same leads as the subquery it replaced, whatever moved a client between officers', { skip }, async () => {
  await lead('ld-own', C1);                      // handed to C1 directly
  await lead('ld-held-by-c2', C2);              // handed to C2, its client is C1's
  await lead('ld-client-c1');                   // reached through a client of C1
  await lead('ld-two-agree');                   // two clients, both C1
  await lead('ld-two-differ');                  // two clients, C1 and C2
  await lead('ld-no-officer');                  // a client without an officer
  await lead('ld-blank-officer');               // a client with an empty officer
  await lead('ld-none');                        // no client
  await client('s-a', 'ld-client-c1', C1);
  await client('s-b', 'ld-held-by-c2', C1);
  await client('s-c', 'ld-two-agree', C1);
  await client('s-d', 'ld-two-agree', C1);
  await client('s-e', 'ld-two-differ', C1);
  await client('s-f', 'ld-two-differ', C2);
  await client('s-g', 'ld-no-officer', null);
  await client('s-h', 'ld-blank-officer', '');
  await sameLeadsAsBefore('after the clients were made');
  assert.equal(await clientCs('ld-client-c1'), C1);
  assert.equal(await clientCs('ld-two-agree'), C1);
  assert.equal(await clientCs('ld-two-differ'), '*');
  assert.equal(await clientCs('ld-no-officer'), null);
  assert.equal(await clientCs('ld-blank-officer'), null);
  assert.equal(await clientCs('ld-none'), null);
  assert.deepEqual(await idsWith(leadScope({ tenantId: T, staffRecord: { id: C1, role: 'COLLECTION' }, isSuperAdmin: false }, 'l')),
    ['ld-client-c1', 'ld-held-by-c2', 'ld-own', 'ld-two-agree', 'ld-two-differ']);

  // a change of officer: the one client of a lead, then one of two
  await pool.query("SET STATEMENT foreign_key_checks=0 FOR UPDATE subscribers SET assigned_cs_id=? WHERE id='s-a'", [C2]);
  await sameLeadsAsBefore('officer of the only client changed');
  await pool.query("SET STATEMENT foreign_key_checks=0 FOR UPDATE subscribers SET assigned_cs_id=? WHERE id='s-d'", [C2]);
  await sameLeadsAsBefore('officer of one of two agreeing clients changed');
  assert.equal(await clientCs('ld-two-agree'), '*');
  await pool.query("SET STATEMENT foreign_key_checks=0 FOR UPDATE subscribers SET assigned_cs_id=? WHERE id='s-c'", [C2]);
  await sameLeadsAsBefore('both clients moved to the same new officer');
  assert.equal(await clientCs('ld-two-agree'), C2);
  // the officer taken off (a leaver: routes/misc/admincfg.js), the officer put on
  await pool.query('SET STATEMENT foreign_key_checks=0 FOR UPDATE subscribers SET assigned_cs_id=NULL, assigned_cs_name=NULL WHERE tenant_id=? AND assigned_cs_id=?', [T, C2]);
  await sameLeadsAsBefore('an officer taken off every client');
  await pool.query("SET STATEMENT foreign_key_checks=0 FOR UPDATE subscribers SET assigned_cs_id=? WHERE id IN ('s-g','s-h')", [C1]);
  await sameLeadsAsBefore('an officer put on clients that had none');

  // a client linked to another lead, unlinked, made later, deleted
  await pool.query("SET STATEMENT foreign_key_checks=0 FOR UPDATE subscribers SET lead_id='ld-none' WHERE id='s-b'");
  await sameLeadsAsBefore('a client linked to another lead');
  await pool.query("SET STATEMENT foreign_key_checks=0 FOR UPDATE subscribers SET lead_id=NULL WHERE id='s-e'");
  await sameLeadsAsBefore('a client unlinked');
  await client('s-i', 'ld-own', C2);
  await sameLeadsAsBefore('a client made on a lead held by someone else');
  await pool.query("DELETE FROM subscribers WHERE id IN ('s-f','s-i')");
  await sameLeadsAsBefore('clients deleted');
  await pool.query("SET STATEMENT foreign_key_checks=0 FOR UPDATE subscribers SET deleted_at=NOW(), is_active=0 WHERE id='s-g'");
  await sameLeadsAsBefore('a client soft-deleted (the old scope never looked at it)');
  await client('s-late', 'ld-created-after', C1);
  await lead('ld-created-after');
  await sameLeadsAsBefore('a lead written after its client');
  assert.equal(await clientCs('ld-created-after'), C1);
  // another tenant's client on the same lead id changes nothing here
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES ('tenant-cs-scope-other', 'tenant-cs-scope-other', 'IT', 'active')");
  await pool.query("SET STATEMENT foreign_key_checks=0 FOR INSERT INTO subscribers (id, tenant_id, name, email, phone, branch, is_active, lead_id, assigned_cs_id) VALUES ('s-other-tenant', 'tenant-cs-scope-other', 'x', 'x@other.test', '01122223333', 'ONLINE_EGYPT', 1, 'ld-none', ?)", [C1]);
  await sameLeadsAsBefore('another tenant\'s client');
  await pool.query("DELETE FROM subscribers WHERE tenant_id='tenant-cs-scope-other'");
});

test('a client write leaves the lead\'s own updated_at alone and a re-run of the backfill finds nothing to change', { skip }, async () => {
  await lead('ld-stamp');
  await pool.query("UPDATE leads SET updated_at='2026-01-02 03:04:05' WHERE id='ld-stamp'");
  await client('s-stamp', 'ld-stamp', C1);
  await pool.query("SET STATEMENT foreign_key_checks=0 FOR UPDATE subscribers SET assigned_cs_id=? WHERE id='s-stamp'", [C2]);
  assert.equal(await clientCs('ld-stamp'), C2);
  const [[row]] = await pool.query("SELECT DATE_FORMAT(updated_at, '%Y-%m-%d %H:%i:%s') AS at FROM leads WHERE id='ld-stamp'");
  assert.equal(row.at, '2026-01-02 03:04:05');
  // the migration's own backfill, as the trigger-kept value would have it
  const [[drift]] = await pool.query(
    `SELECT COUNT(*) AS n FROM leads l
       LEFT JOIN (SELECT tenant_id, lead_id, CASE COUNT(DISTINCT cs) WHEN 1 THEN MIN(cs) ELSE '*' END AS cs
                    FROM (SELECT tenant_id, lead_id, NULLIF(assigned_cs_id, '') AS cs FROM subscribers WHERE lead_id IS NOT NULL) x WHERE cs IS NOT NULL GROUP BY tenant_id, lead_id) c
              ON c.lead_id = l.id AND c.tenant_id = l.tenant_id
      WHERE l.tenant_id = ? AND NOT (l.client_cs_id <=> c.cs)`, [T]);
  assert.equal(Number(drift.n), 0, 'every lead holds what the backfill would give it');
});

test('the collection scope does not read every lead: both halves are index lookups', { skip }, async () => {
  const scope = leadScope({ tenantId: T, staffRecord: { id: C1, role: 'COLLECTION' }, isSuperAdmin: false }, 'l');
  assert.doesNotMatch(scope.sql, /l\.id IN \(SELECT lead_id FROM subscribers WHERE tenant_id=\? AND assigned_cs_id=\? AND lead_id IS NOT NULL\)\)$/, 'the subquery is no longer a bare alternative');
  assert.match(scope.sql, /l\.client_cs_id=\?/);
  assert.deepEqual(scope.params, [C1, C1, T, C1]);
});

// ---- the client count ----

async function countFor(staffRecord, { isSuperAdmin = false, query = {} } = {}) {
  const layer = stafflists.stack.find(item => item.route?.path === '/api/admin/subscribers/count' && item.route.methods.get);
  assert.ok(layer, 'count route');
  const handle = layer.route.stack[layer.route.stack.length - 1].handle;
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; } };
  await handle({ tenantId: T, staffRecord, isSuperAdmin, query: { ...query, _salt: String(Math.random()) }, headers: {}, user: { tenant_id: T } }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  return res.body;
}
async function countBefore(clause, params, branchSql = '', branchParams = []) {
  const [rows] = await pool.query(
    `SELECT ${ownedSql('clientStatus')} AS client_status, COUNT(*) AS cnt
       FROM subscribers s
      WHERE s.tenant_id = ? AND s.deleted_at IS NULL AND s.is_active=1 AND (${clause})${branchSql} AND NOT EXISTS (
        SELECT 1 FROM staff st WHERE st.tenant_id=s.tenant_id AND st.email = s.email AND st.is_active = 1)
      GROUP BY client_status`, [T, ...params, ...branchParams]);
  const byStatus = {}; let total = 0;
  for (const row of rows) { byStatus[row.client_status || ''] = Number(row.cnt); total += Number(row.cnt); }
  return { total, byStatus };
}

test('the client count answers what the blob-reading query answered, for every kind of scope', { skip }, async () => {
  await pool.query('DELETE FROM subscribers WHERE tenant_id=?', [T]);
  const blob = status => JSON.stringify({ clientStatus: status, note: 'x' });
  await client('c-blob', null, C1, { status: 'finished', crm: blob('active') });            // the blob wins while it has the key
  await client('c-col', null, C1, { status: 'paused', crm: JSON.stringify({ note: 'no status here' }) });
  await client('c-null-blob', null, C1, { status: 'finished', crm: null });
  await client('c-blob-null', null, C2, { status: 'finished', crm: '{"clientStatus":null}' }); // key present, null: the empty status
  await client('c-blob-empty', null, C2, { status: 'paused', crm: blob('') });
  await client('c-bad-json', null, C1, { status: 'active', crm: '{not json' });
  await client('c-none', null, C1, { status: null, crm: null });
  await client('c-arabic', null, C1, { status: 'ملغي', crm: null });
  await client('c-sales', null, null, { status: 'active', sales: 'st-csi-rep', branch: 'DAQQI' });
  await client('c-sales-2', null, null, { status: 'paused', sales: 'st-csi-rep', branch: 'ONLINE_EGYPT', crm: blob('finished') });
  await client('c-inactive', null, C1, { status: 'active', active: 0 });
  await client('c-deleted', null, C1, { status: 'active', deleted: true });
  await client('c-staff', null, C1, { status: 'active', email: 'col1@csi.test' });          // a staff member's own client record
  await client('c-staff-ci', null, C1, { status: 'active', email: 'COL2@csi.test' });
  await client('c-former-staff', null, C1, { status: 'paused', email: 'former@csi.test' });  // an inactive staff member is a client
  await client('c-no-email', null, C1, { status: 'paused', email: null });
  await client('c-long', null, C1, { status: 'x'.repeat(40), crm: null });

  const everyone = await countFor({ id: 'st-csi-admin', role: 'ADMIN' }, { isSuperAdmin: true });
  assert.deepEqual(everyone, await countBefore('1=1', []));
  assert.ok(everyone.total >= 10);
  assert.equal(everyone.byStatus.active, 3, 'the blob\'s value, the bad blob falling back to the column');
  const collector = await countFor({ id: C1, role: 'COLLECTION', data_scope: 'assigned_cs' });
  assert.deepEqual(collector, await countBefore('s.assigned_cs_id = ?', [C1]));
  const rep = await countFor({ id: 'st-csi-rep', role: 'SALES', data_scope: 'assigned_sales' });
  assert.deepEqual(rep, await countBefore('(s.assigned_sales_id = ? OR (s.lead_id IS NOT NULL AND EXISTS (SELECT 1 FROM leads l WHERE l.id = s.lead_id AND l.tenant_id=s.tenant_id AND l.assigned_sales_id = ?)))', ['st-csi-rep', 'st-csi-rep']));
  const desk = await countFor({ id: 'st-csi-desk', role: 'MANAGER', data_scope: 'branch:DAQQI' });
  assert.deepEqual(desk, await countBefore(ownOrPlaced(['DAQQI']), ['DAQQI', 'DAQQI']));
  const branch = await countFor({ id: 'st-csi-admin', role: 'ADMIN' }, { isSuperAdmin: true, query: { branch: 'ONLINE_EGYPT' } });
  assert.deepEqual(branch, await countBefore('1=1', [], ` AND ${ownOrPlaced(['ONLINE_EGYPT'])}`, ['ONLINE_EGYPT', 'ONLINE_EGYPT']));
  assert.ok(desk.total >= 1 && rep.total >= 2 && collector.total >= 5);
});

test('the stored status is the expression ownedSql works out, for every shape of blob', { skip }, async () => {
  const [rows] = await pool.query(`SELECT s.id, s.client_status_shown AS stored, ${ownedSql('clientStatus')} AS worked FROM subscribers s WHERE s.tenant_id = ?`, [T]);
  assert.ok(rows.length >= 10);
  for (const row of rows) assert.equal(row.stored, String(row.worked).slice(0, 100), row.id);
  // an update that changes the blob moves the stored value, and one that changes only the column does while the blob lacks the key
  await pool.query("SET STATEMENT foreign_key_checks=0 FOR UPDATE subscribers SET crm_json='{\"clientStatus\":\"refunded\"}' WHERE id='c-col'");
  assert.equal((await pool.query("SELECT client_status_shown AS s FROM subscribers WHERE id='c-col'"))[0][0].s, 'refunded');
  await pool.query("SET STATEMENT foreign_key_checks=0 FOR UPDATE subscribers SET crm_json=NULL, client_status='paused' WHERE id='c-col'");
  assert.equal((await pool.query("SELECT client_status_shown AS s FROM subscribers WHERE id='c-col'"))[0][0].s, 'paused');
});

test('a client write that moves no officer does not hold a lock on the lead', { skip }, async () => {
  await lead('ld-lock');
  await client('s-lock', 'ld-lock', C1);
  const a = await pool.getConnection();
  const b = await pool.getConnection();
  try {
    await a.beginTransaction();
    await a.query("SET STATEMENT foreign_key_checks=0 FOR UPDATE subscribers SET name='renamed' WHERE id='s-lock'");
    await b.query('SET SESSION innodb_lock_wait_timeout = 1');
    await b.query("UPDATE leads SET notes='held by nobody' WHERE id='ld-lock'");
  } finally {
    await a.rollback(); a.release(); b.release();
  }
});
