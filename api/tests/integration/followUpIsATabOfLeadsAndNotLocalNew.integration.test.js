'use strict';
/**
 * «داتا متابعة» is the last tab of «العملاء المحتملين», and a lead is in it or in «محلي جديد» — never in both (23 Nov 2026, the owner). The pool is the leads a
 * leaver handed back that nobody has taken (lib/leadPoolFilter.js FOLLOW_UP); every other pool tab leaves them out. Real MariaDB, over HTTP with real sessions.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-fu-tab-it';
let pool; let app; let admin; let rep; let nobody;

// id, source, status, branch, assigned sales, assigned cs, hidden, marked
const LEADS = [
  ['fu-a', 'facebook', 'new', 'ONLINE_EGYPT', null, null, 0, 1],       // a leaver's lead nobody took: follow-up only
  ['fu-b', 'facebook', 'contacted', 'ONLINE_EGYPT', null, null, 0, 1], // the same, other status
  ['fu-intl', 'facebook', 'new', 'ONLINE_SAUDI', null, null, 0, 1],    // international: follow-up, not «داتا سعودي»
  ['fu-arch', 'محلي قديم', 'new', 'ONLINE_EGYPT', null, null, 0, 1],   // an imported archive row on a leaver's name: follow-up, not «محلي قديم»
  ['fu-new', 'facebook', 'new', 'ONLINE_EGYPT', null, null, 0, 0],     // plain waiting lead: «محلي جديد» only
  ['fu-taken', 'facebook', 'new', 'ONLINE_EGYPT', 'fu-rep', null, 0, 1], // marked but a rep holds it: in no pool
  ['fu-lost', 'facebook', 'lost', 'ONLINE_EGYPT', null, null, 0, 1],   // marked but ended: «محلي جديد» as closed, not follow-up
  ['fu-hidden', 'facebook', 'new', 'ONLINE_EGYPT', null, null, 1, 1],  // marked but hidden: «محلي جديد» as hidden, not follow-up
];

const ids = body => body.rows.map(row => row.id).sort();
const pooled = (session, view, extra = '') => app.call('GET', `/api/admin/leads/pool?view=${view}${extra}`, { session });

async function seed() {
  await pool.query('DELETE FROM leads WHERE tenant_id=?', [T]);
  let n = 0;
  for (const [id, source, status, branch, sales, cs, hidden, marked] of LEADS) {
    n += 1;
    await pool.query(
      `INSERT INTO leads (id, tenant_id, client_code, name, phone, source, status, branch, assigned_sales_id, assigned_sales_name, assigned_cs_id, hidden, followup_pool_at, followup_pool_from)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, T, `FU${n}`, `ليد ${id}`, `10198${String(10000 + n)}`, source, status, branch, sales, sales ? 'المندوب' : null, cs, hidden, marked ? new Date() : null, marked ? 'fu-gone' : null]);
  }
}

before(async () => {
  if (!ENABLED) return;
  const { startApp, signInStaff, ensureTenant } = require('./support/http');
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'fu-admin', role: 'ADMIN' });
  rep = await signInStaff(pool, app, { tenantId: T, id: 'fu-rep', role: 'SALES' });
  nobody = await signInStaff(pool, app, { tenantId: T, id: 'fu-none', role: 'ACCOUNTANT', permissions: ['view_orders'] });
  await seed();
});
after(async () => {
  if (!ENABLED) return;
  await pool.query('DELETE FROM leads WHERE tenant_id=?', [T]);
  await app.close();
  await pool.end();
});

test('a leaver\'s lead nobody took is in «داتا متابعة» and in no other pool tab', { skip }, async () => {
  const body = await pooled(admin, 'followUp');
  assert.equal(body.status, 200);
  assert.deepEqual(ids(body.body), ['fu-a', 'fu-arch', 'fu-b', 'fu-intl']);
  const inFollowUp = new Set(ids(body.body));
  for (const view of ['localNew', 'dawli', 'archive']) {
    const other = await pooled(admin, view);
    assert.equal(other.status, 200);
    const shared = ids(other.body).filter(id => inFollowUp.has(id));
    assert.deepEqual(shared, [], `${view} holds nothing that «داتا متابعة» holds`);
  }
  // What the other tabs keep: the plain waiting lead, and the marked ones the follow-up rule does not take.
  assert.deepEqual(ids((await pooled(admin, 'localNew')).body), ['fu-hidden', 'fu-lost', 'fu-new']);
});

test('both tabs\' counts are the server\'s and match their lists', { skip }, async () => {
  for (const [view, extra] of [['followUp', ''], ['localNew', '&reason=waiting'], ['localNew', '']]) {
    const list = (await pooled(admin, view, extra)).body;
    const count = (await pooled(admin, view, `${extra}&countOnly=1`)).body;
    assert.equal(count.total, list.total, `${view}${extra} badge`);
    assert.equal(list.total, list.rows.length, `${view}${extra} total`);
  }
  const localNew = (await pooled(admin, 'localNew')).body;
  assert.deepEqual(localNew.breakdown, { waiting: 1, closed: 1, archived: 0, hidden: 1 }, 'the chips of «محلي جديد» no longer count the leaver\'s leads');
  assert.equal((await pooled(admin, 'followUp')).body.breakdown, null, 'no reasons inside «داتا متابعة»');
});

test('a rep distributes nothing: the follow-up tab and «محلي جديد» are the desk\'s, and a viewer without the leads permission is refused', { skip }, async () => {
  const asRep = await pooled(rep, 'followUp');
  assert.equal(asRep.status, 200);
  assert.deepEqual(asRep.body, { rows: [], total: 0, truncated: false, breakdown: null });
  assert.equal((await pooled(nobody, 'followUp')).status, 403);
  const refused = await app.call('POST', '/api/admin/leads/bulk-assign', { session: rep, body: {} });
  assert.equal(refused.status, 403, 'a rep cannot run the automatic distribution either');
});

test('the automatic distribution and the move to the archive leave the leaver\'s leads for the manager\'s own pick', { skip }, async () => {
  const dry = await app.call('POST', '/api/admin/leads/move-to-archive', { session: admin, body: { dryRun: true } });
  assert.equal(dry.status, 200);
  assert.equal(dry.body.matched, 1, 'only the plain waiting lead would move to the archive');
  const handed = await app.call('POST', '/api/admin/leads/bulk-assign', { session: admin, body: {} });
  assert.equal(handed.status, 200, handed.text);
  const [rows] = await pool.query("SELECT id, COALESCE(assigned_sales_id,'') AS rep FROM leads WHERE id IN ('fu-new','fu-a','fu-b','fu-intl','fu-arch') ORDER BY id");
  const byId = Object.fromEntries(rows.map(row => [row.id, row.rep]));
  assert.equal(byId['fu-new'], 'fu-rep', 'the plain waiting lead is handed out');
  for (const id of ['fu-a', 'fu-b', 'fu-intl', 'fu-arch']) assert.equal(byId[id], '', `${id} stays in the pool`);
  await pool.query("UPDATE leads SET assigned_sales_id=NULL, assigned_sales_name=NULL WHERE id='fu-new'");
});

test('distributing from the follow-up tab hands the lead to the rep, takes it out of the pool, and it appears in no pool tab', { skip }, async () => {
  const saved = await app.call('POST', '/api/admin/leads', {
    session: admin, body: { id: 'fu-a', name: 'ليد fu-a', phone: '1019810001', source: 'facebook', status: 'new', branch: 'ONLINE_EGYPT', assignedSalesId: 'fu-rep', assignedSalesName: 'fu-rep' },
  });
  assert.equal(saved.status, 200, saved.text);
  const [[row]] = await pool.query("SELECT assigned_sales_id, followup_pool_at FROM leads WHERE id='fu-a'");
  assert.deepEqual([row.assigned_sales_id, row.followup_pool_at], ['fu-rep', null], 'the rep holds it and the mark went with the move');
  assert.deepEqual(ids((await pooled(admin, 'followUp')).body), ['fu-arch', 'fu-b', 'fu-intl']);
  for (const view of ['localNew', 'dawli', 'archive']) assert.ok(!ids((await pooled(admin, view)).body).includes('fu-a'), `${view} does not show a lead a rep holds`);
  // Taking it back from the rep is an ordinary unassigned lead — «محلي جديد», not the leaver's pool again.
  const freed = await app.call('POST', '/api/admin/leads', {
    session: admin, body: { id: 'fu-a', name: 'ليد fu-a', phone: '1019810001', source: 'facebook', status: 'new', branch: 'ONLINE_EGYPT', assignedSalesId: null },
  });
  assert.equal(freed.status, 200, freed.text);
  assert.ok(!ids((await pooled(admin, 'followUp')).body).includes('fu-a'));
  assert.ok(ids((await pooled(admin, 'localNew')).body).includes('fu-a'));
});

test('moving a lead of the pool to «محلي جديد» on purpose takes it out of the pool', { skip }, async () => {
  const moved = await app.call('POST', '/api/admin/leads/move-to-local-new', { session: admin, body: { leadIds: ['fu-b'] } });
  assert.equal(moved.status, 200, moved.text);
  assert.equal(moved.body.moved, 1);
  assert.ok(!ids((await pooled(admin, 'followUp')).body).includes('fu-b'));
  assert.ok(ids((await pooled(admin, 'localNew')).body).includes('fu-b'));
});

test('migration 435 clears the mark on a lead somebody holds and leaves the pool alone', { skip }, async () => {
  await seed();
  const fs = require('node:fs');
  const path = require('node:path');
  const sql = fs.readFileSync(path.join(__dirname, '..', '..', 'migrations', '435_v26_follow_up_mark_leaves_with_the_move.sql'), 'utf8')
    .split('\n').filter(line => !line.trim().startsWith('--')).join('\n');
  await pool.query(sql);
  const [[taken]] = await pool.query("SELECT followup_pool_at FROM leads WHERE id='fu-taken'");
  assert.equal(taken.followup_pool_at, null);
  assert.deepEqual(ids((await pooled(admin, 'followUp')).body), ['fu-a', 'fu-arch', 'fu-b', 'fu-intl'], 'the pool is what it was');
});
