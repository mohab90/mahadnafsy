'use strict';
/**
 * 19 Nov 2026: «عملاء الأونلاين» reads each client's kept facts (lib/clientListFacts.js) instead of every client in full. On a real
 * database: the page, the total, the tabs and the figures are what the old code (tests/support/clientsViewOracle.js) gives over the
 * same clients; and the facts follow the data whoever changes it — a payment confirmed straight in the database, a price that
 * moves, a certificate, a client added or deleted — because each client's signature is compared. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-listfacts-it';
let pool; let app; let admin; let facts; let tools; let oracle; let view;

const SCOPE = { where: 'NOT EXISTS (SELECT 1 FROM staff st WHERE st.tenant_id=s.tenant_id AND st.email = s.email AND st.is_active = 1)', params: [] };
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
const context = () => {
  const day = today();
  return { today: day, weekStart: new Date(Date.parse(`${day}T00:00:00Z`) - new Date(`${day}T00:00:00Z`).getUTCDay() * 86400000).toISOString().slice(0, 10), monthStart: `${day.slice(0, 7)}-01` };
};
const refresh = async () => facts.refreshFacts(pool, { tenantId: T, catalogue: await tools.scopeCatalogue(T), shapeLite: ids => tools.shapeLiteByIds(T, ids) });
const list = query => app.call('GET', `/api/staff/subscribers?paged=1&limit=5&${query}`, { session: admin });

async function client(id, { branch = 'ONLINE_EGYPT', status = null, created = '2026-01-10 10:00:00' } = {}) {
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, branch, client_status, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
    [id, T, `عميل ${id}`, `0100${String(id).replace(/\D/g, '').padStart(7, '0')}`, branch, status, created]);
}
async function pay(id, subscriberId, { amount = 1000, currency = 'EGP', status = 'paid', course = 'co-lf-1', date = new Date() } = {}) {
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, currency, payment_type, payment_method, date, status) VALUES (?, ?, ?, ?, ?, ?, 'COURSE', 'كاش', ?, ?)`,
    [id, T, subscriberId, course, amount, currency, date, status]);
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  facts = require('../../lib/clientListFacts');
  ({ staffClientTools: tools } = require('../../routes/admin/stafflists'));
  oracle = require('../support/clientsViewOracle');
  view = require('../../lib/staffClientsView');
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-lf-admin', role: 'ADMIN', name: 'الإدارة' });
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp, price_sar)
     VALUES ('co-lf-1', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 3000, 600)`, [T]);
  for (let i = 1; i <= 12; i++) await client(`lf-${i}`, { branch: i % 4 === 0 ? 'ONLINE_SAUDI' : i % 5 === 0 ? 'DAQQI' : 'ONLINE_EGYPT', status: i === 7 ? 'finished' : null, created: `2026-0${1 + (i % 8)}-1${i % 9} 09:00:00` });
  for (let i = 1; i <= 12; i += 2) await pay(`p-lf-${i}`, `lf-${i}`, { amount: 500 * i, currency: i % 4 === 0 ? 'SAR' : 'EGP' });
  await pay('p-lf-pending', 'lf-2', { status: 'pending' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

// The old path, kept here as the reference only (it left the route on 7 Dec 2026, review A8): every client of the scope read and shaped in full.
async function wholeScope(sc) {
  const [rows] = await pool.query(
    `SELECT s.*, COALESCE(ss.name, s.assigned_sales_name) AS assigned_sales_name, COALESCE(cs.name, s.assigned_cs_name) AS assigned_cs_name
       FROM subscribers s
       LEFT JOIN staff ss ON ss.id = s.assigned_sales_id AND ss.tenant_id = s.tenant_id
       LEFT JOIN staff cs ON cs.id = s.assigned_cs_id AND cs.tenant_id = s.tenant_id
      WHERE s.tenant_id = ? AND s.deleted_at IS NULL AND (${sc.where})
      ORDER BY COALESCE((SELECT MAX(e.enrolled_at) FROM enrollments e WHERE e.subscriber_id = s.id AND e.tenant_id = s.tenant_id AND e.status <> 'removed'), s.created_at) DESC,
               s.created_at DESC, s.id DESC`, [T, ...sc.params]);
  return { clients: await tools.shapeStaffSubscribers(T, rows, { lite: true }), catalogue: await tools.scopeCatalogue(T) };
}

const oracleView = async filters => {
  const { clients, catalogue } = await wholeScope(SCOPE);
  return oracle.buildView(clients, { ...view.readFilters(filters), branch: '' }, { ...context(), catalogue, allBranches: false });
};

test('the list from kept facts is what the old code gives over the same clients', { skip }, async () => {
  for (const query of [{ view: 'active' }, { view: 'real-saudi' }, { view: 'finished' }, { view: 'active', remaining: 'has_remaining' }, { view: 'active', q: 'عميل' }]) {
    const res = await list(new URLSearchParams(query).toString());
    assert.equal(res.status, 200, res.text);
    const expected = await oracleView(query);
    assert.equal(res.body.total, expected.ids.length, JSON.stringify(query));
    assert.deepEqual(res.body.rows.map(row => row.id), expected.ids.slice(0, 5), JSON.stringify(query));
    assert.deepEqual(res.body.tabCounts, expected.tabCounts);
    assert.deepEqual(res.body.figures, expected.figures);
  }
  const [[kept]] = await pool.query('SELECT COUNT(*) AS n FROM client_list_facts WHERE tenant_id=?', [T]);
  assert.ok(Number(kept.n) >= 12, 'the facts are kept in the table');
});

test('a payment confirmed straight in the database, a price that moves and a certificate are picked up by the signature', { skip }, async () => {
  assert.equal((await refresh()).changed, 0, 'nothing moved: nothing is worked out again');
  await pool.query("UPDATE payments SET status='paid' WHERE id='p-lf-pending' AND tenant_id=?", [T]);
  assert.equal((await refresh()).changed, 1, 'the one client whose payment moved');
  await pool.query("UPDATE courses SET price_egp=4000 WHERE id='co-lf-1' AND tenant_id=?", [T]);
  require('../../lib/db').cacheInvalidateLocal('staff-clients:catalogue'); // the price list is held 30 s
  assert.ok((await refresh()).changed >= 12, 'a price moves what every client owes');
  await pool.query("INSERT INTO course_completions (id, tenant_id, subscriber_id, course_id, certificate_code, completed_at, status) VALUES ('cc-lf-1', ?, 'lf-3', 'co-lf-1', 'LF-1', NOW(), 'active')", [T]);
  assert.equal((await refresh()).changed, 1);
  const res = await list('view=active&cert=has_cert');
  const expected = await oracleView({ view: 'active', cert: 'has_cert' });
  assert.deepEqual(res.body.rows.map(row => row.id), expected.ids.slice(0, 5));
  assert.equal(res.body.total, 1);
});

test('a client added appears at once, and one deleted leaves the kept facts', { skip }, async () => {
  await client('lf-new', { created: '2026-11-18 10:00:00' });
  await pay('p-lf-new', 'lf-new', { amount: 700 });
  await pool.query("UPDATE subscribers SET deleted_at=NOW() WHERE id='lf-5' AND tenant_id=?", [T]);
  // what any write through the API does: the held figures (the scope's ids among them) are dropped
  require('../../lib/db').cacheInvalidateLocal('figures:');
  facts.noteWrite();
  const res = await list('view=active');
  const expected = await oracleView({ view: 'active' });
  assert.equal(res.body.total, expected.ids.length);
  assert.ok(expected.ids.includes('lf-new') && !expected.ids.includes('lf-5'));
  // the list's own background refresh may have forgotten it already; either way it is gone once a refresh has run
  await refresh();
  const [[gone]] = await pool.query("SELECT COUNT(*) AS n FROM client_list_facts WHERE tenant_id=? AND subscriber_id='lf-5'", [T]);
  assert.equal(Number(gone.n), 0);
});

// Each kind of write a list depends on, then the list read again once the refresh that write asked for has run: what it shows is
// what the old code gives over the clients as they now are (the page, the total, the tabs, the follow-up chips, the figures).
const sameAsOracle = async (query, why) => {
  require('../../lib/db').cacheInvalidateLocal('figures:');
  await list(new URLSearchParams(query).toString()); // the write asked for a refresh: this list starts it
  await facts.settled(T);
  require('../../lib/db').cacheInvalidateLocal('figures:');
  const res = await list(new URLSearchParams(query).toString());
  const expected = await oracleView(query);
  assert.equal(res.body.total, expected.ids.length, why);
  assert.deepEqual(res.body.rows.map(row => row.id), expected.ids.slice(0, 5), why);
  for (const part of ['tabCounts', 'followCounts', 'figures']) assert.deepEqual(res.body[part], expected[part], `${why}: ${part}`);
  return { res, expected };
};

test('every kind of write the lists read is followed: payment, enrolment, plan, communication, assignment, branch', { skip }, async () => {
  const before = await sameAsOracle({ view: 'active' }, 'at rest');
  // a payment confirmed through the API (its write marks the facts stale, as every write does)
  await pay('p-lf-api', 'lf-4', { amount: 900, status: 'pending' });
  const confirmed = await app.call('PATCH', '/api/admin/payments/p-lf-api/status', { session: admin, body: { status: 'paid' } });
  assert.equal(confirmed.status, 200, confirmed.text);
  const afterPayment = await sameAsOracle({ view: 'active' }, 'payment');
  assert.notDeepEqual(afterPayment.res.body.figures, before.res.body.figures, 'the money collected moved');
  // the other writes straight in the database, then a write's mark
  const writes = [
    ['enrolment', "INSERT INTO enrollments (id, tenant_id, subscriber_id, course_id, enrolled_at, status) VALUES ('en-lf-6', ?, 'lf-6', 'co-lf-1', NOW(), 'active')", { view: 'real-local' }],
    ['plan', "INSERT INTO installment_plans (id, tenant_id, subscriber_id, course_id, total_amount, installments_count, installment_amounts, due_dates, paid_dates) VALUES ('ip-lf-8', ?, 'lf-8', 'co-lf-1', 3000, 2, '[1500,1500]', CONCAT('[\"', DATE_FORMAT(NOW() - INTERVAL 3 DAY, '%Y-%m-%d'), '\",\"2027-01-01\"]'), '[null,null]')", { view: 'active', follow: 'overdue' }],
    ['communication', "UPDATE subscribers SET crm_json=JSON_OBJECT('nextFollowUpDate', DATE_FORMAT(NOW() + INTERVAL 1 DAY, '%Y-%m-%d')) WHERE id='lf-9' AND tenant_id=?", { view: 'active', follow: 'tomorrow' }],
    ['assignment', "UPDATE subscribers SET assigned_cs_id='st-lf-admin' WHERE id='lf-11' AND tenant_id=?", { view: 'active', collector: 'st-lf-admin' }],
    ['branch', "UPDATE subscribers SET branch='DAQQI' WHERE id='lf-1' AND tenant_id=?", { view: 'active' }],
  ];
  for (const [why, sql, query] of writes) {
    await pool.query(sql, [T]);
    facts.noteWrite();
    const { res } = await sameAsOracle(query, why);
    if (why === 'assignment') assert.deepEqual(res.body.rows.map(row => row.id), ['lf-11']);
    if (why === 'branch') assert.ok(!res.body.rows.some(row => row.id === 'lf-1') && res.body.total === afterPayment.res.body.total - 1, 'left the online list');
  }
});

test('a value moved between two adjacent columns refreshes the client (NULL is not skipped by the hash)', { skip }, async () => {
  await refresh();
  await pool.query("INSERT INTO bundles (id, tenant_id, title, description, price_egp) VALUES ('bu-lf-1', ?, 'مسار', '', 2000)", [T]);
  await pool.query("INSERT INTO payments (id, tenant_id, subscriber_id, course_id, bundle_id, amount, currency, payment_type, payment_method, date, status) VALUES ('p-lf-mv', ?, 'lf-3', 'co-lf-1', NULL, 10, 'EGP', 'COURSE', 'كاش', NOW(), 'pending')", [T]);
  await refresh();
  await pool.query("UPDATE payments SET course_id=NULL, bundle_id='bu-lf-1' WHERE id='p-lf-mv' AND tenant_id=?", [T]);
  assert.equal((await refresh()).changed, 1, 'course_id to bundle_id');
  await pool.query("UPDATE subscribers SET assigned_cs_id='st-lf-admin', assigned_sales_id=NULL WHERE id='lf-3' AND tenant_id=?", [T]);
  await refresh();
  await pool.query("UPDATE subscribers SET assigned_cs_id=NULL, assigned_sales_id='st-lf-admin' WHERE id='lf-3' AND tenant_id=?", [T]);
  assert.equal((await refresh()).changed, 1, 'assigned_cs_id to assigned_sales_id');
});

test('a student login does not make the next list wait; a staff write does', { skip }, async () => {
  const readMoney = async () => (await list('view=active')).body.figures.month; // the money collected: the student's own client row would change the counts
  const { signInCustomer } = require('./support/http');
  await facts.settled(T);
  const rest = await readMoney();
  await pay('p-lf-quiet', 'lf-2', { amount: 77, status: 'paid' }); // a change the kept facts do not know yet
  await signInCustomer(pool, app, { tenantId: T, id: 'lf-student' });
  require('../../lib/db').cacheInvalidateLocal('figures:');
  assert.deepEqual(await readMoney(), rest, 'after a student\'s login the list is drawn from what is held, with no wait for a refresh');
  const staffWrite = await app.call('PATCH', '/api/admin/payments/p-lf-quiet/status', { session: admin, body: { status: 'paid' } });
  assert.ok(staffWrite.status < 400, staffWrite.text);
  require('../../lib/db').cacheInvalidateLocal('figures:');
  assert.notDeepEqual(await readMoney(), rest, 'after a staff write the list holds it');
});

test('a list asked after a write shows it at once, even two lists together', { skip }, async () => {
  const readMoney = async () => (await list('view=active')).body.figures;
  await facts.settled(T);
  const rest = await readMoney();
  await pay('p-lf-wait', 'lf-2', { amount: 321, status: 'paid' });
  facts.noteWrite();
  require('../../lib/db').cacheInvalidateLocal('figures:');
  const [one, two] = await Promise.all([readMoney(), readMoney()]);
  assert.notDeepEqual(one, rest, 'the first list holds the payment');
  assert.deepEqual(two, one, 'the second, asked beside it, holds it too');
});
