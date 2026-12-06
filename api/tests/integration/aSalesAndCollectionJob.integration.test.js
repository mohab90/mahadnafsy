'use strict';
/**
 * 5 Dec 2026, the owner: «محتاج حساب لموظف يكون مبيعات وتحصيل مع بعض ... شاهنده ... واقدر اعمل غيرها». The job «سيلز وتحصيل» (sales_collection) sees the leads and
 * clients it sells to and the ones it collects from — and nobody else's; it holds both jobs' rights; it is offered where collection officers are picked. Real MariaDB.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');
const { ROLE_PERMS, resolveDataScope } = require('../../constants/permissions');

const T = 'tenant-default';
let pool; let app; let both; let admin;
const ids = body => (Array.isArray(body) ? body : body.rows || body.data || body.leads || body.subscribers || []).map(row => row.id).sort();

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  both = await signInStaff(pool, app, { tenantId: T, id: 'st-sc-both', role: 'SALES_COLLECTION', name: 'شاهندة' });
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-sc-admin', role: 'ADMIN', name: 'مديرة' });
  await signInStaff(pool, app, { tenantId: T, id: 'st-sc-other', role: 'SALES', name: 'سيلز تاني' });
  const lead = (id, sales, cs) => pool.query("INSERT INTO leads (id, tenant_id, name, phone, source, status, branch, assigned_sales_id, assigned_cs_id, hidden, created_at) VALUES (?, ?, 'ليد', ?, 'واتساب', 'new', 'ONLINE_EGYPT', ?, ?, 0, NOW())", [id, T, `0107770${id.slice(-4)}`, sales, cs]);
  await lead('ld-sc-0001', 'st-sc-both', null);
  await lead('ld-sc-0002', null, 'st-sc-both');
  await lead('ld-sc-0003', 'st-sc-other', null);
  const client = (id, sales, cs) => pool.query("INSERT INTO subscribers (id, tenant_id, client_code, name, phone, branch, branch_id, is_active, assigned_sales_id, assigned_cs_id) VALUES (?, ?, ?, 'عميل', ?, 'ONLINE_EGYPT', 'branch-online-egypt', 1, ?, ?)", [id, T, id.toUpperCase(), `0108880${id.slice(-4)}`, sales, cs]);
  await client('sub-sc-0001', 'st-sc-both', null);
  await client('sub-sc-0002', null, 'st-sc-both');
  await client('sub-sc-0003', 'st-sc-other', null);
});
after(async () => { if (!ENABLED) return; await app?.close(); await pool.end().catch(() => {}); });

test('the job holds a rep\'s rights and a collection officer\'s, and its own scope', () => {
  for (const permission of [...ROLE_PERMS.sales, ...ROLE_PERMS.collection]) assert.ok(ROLE_PERMS.sales_collection.includes(permission), permission);
  assert.equal(resolveDataScope({ role: 'SALES_COLLECTION' }), 'assigned_both');
});

test('its leads are the ones it sells and the ones it collects, nobody else\'s', { skip }, async () => {
  const res = await app.call('GET', '/api/staff/leads', { session: both });
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(ids(res.body).filter(id => id.startsWith('ld-sc-')), ['ld-sc-0001', 'ld-sc-0002']);
});

test('its clients are the ones it sells to and the ones it collects from, nobody else\'s', { skip }, async () => {
  for (const path of ['/api/admin/subscribers', '/api/staff/subscribers']) {
    const res = await app.call('GET', path, { session: both });
    assert.equal(res.status, 200, `${path}: ${res.text}`);
    assert.deepEqual(ids(res.body).filter(id => id.startsWith('sub-sc-')), ['sub-sc-0001', 'sub-sc-0002'], path);
  }
});

test('it is offered among the collection officers the desk distributes to', { skip }, async () => {
  const res = await app.call('GET', '/api/admin/online-performance', { session: admin });
  assert.equal(res.status, 200, res.text);
  const text = JSON.stringify(res.body);
  assert.match(text, /st-sc-both/);
  assert.doesNotMatch(text, /st-sc-other/);
});

// 6 Dec 2026: «لما بغير وظيفه شاهنده بيظهر ايرور ❌ دور الموظف غلط» — the HR save had a job list of its own that did not know the new job.
test('the administration gives an employee the job from the HR page, and takes it back', { skip }, async () => {
  for (const role of ['sales_collection', 'marketing_manager', 'sales']) {
    const res = await app.call('PUT', '/api/admin/hr/employees/st-sc-other', { session: admin, body: { role } });
    assert.equal(res.status, 200, `${role}: ${res.text}`);
    const [[row]] = await pool.query('SELECT role FROM staff WHERE id = ?', ['st-sc-other']);
    assert.equal(row.role, role.toUpperCase());
  }
});

// 6 Dec 2026, live QA: «موظف التحصيل غلط.» — the job could not be made a client's collection officer; only COLLECTION was accepted there.
test('a client is handed to the job as its collection officer', { skip }, async () => {
  const res = await app.call('PUT', '/api/admin/subscribers/sub-sc-0003/assign-collection', { session: admin, body: { collectionId: 'st-sc-both' } });
  assert.equal(res.status, 200, res.text);
  const [[row]] = await pool.query('SELECT assigned_cs_id FROM subscribers WHERE id = ?', ['sub-sc-0003']);
  assert.equal(row.assigned_cs_id, 'st-sc-both');
  const refused = await app.call('PUT', '/api/admin/subscribers/sub-sc-0003/assign-collection', { session: admin, body: { collectionId: 'st-sc-other' } });
  assert.equal(refused.status, 400, 'a plain sales rep is still not a collection officer');
});

// 6 Dec 2026, code review: HR could change any account's sign-in email — the administration's included — and so take the account over through a password reset.
test('only the administration changes an employee\'s sign-in email', { skip }, async () => {
  const hr = await signInStaff(pool, app, { tenantId: T, id: 'st-sc-hr', role: 'HR', name: 'موارد بشرية', permissions: ['manage_hr', 'view_hr'] });
  const taken = await app.call('PUT', '/api/admin/hr/employees/st-sc-admin', { session: hr, body: { email: 'someone-else@example.test' } });
  assert.equal(taken.status, 403, taken.text);
  const [[kept]] = await pool.query('SELECT email FROM staff WHERE id = ?', ['st-sc-admin']);
  assert.equal(kept.email, 'st-sc-admin@example.test');
  const notes = await app.call('PUT', '/api/admin/hr/employees/st-sc-other', { session: hr, body: { notes: 'ملاحظة', email: 'ST-SC-OTHER@example.test' } });
  assert.equal(notes.status, 200, `the same email in another case is no change: ${notes.text}`);
  const moved = await app.call('PUT', '/api/admin/hr/employees/st-sc-other', { session: admin, body: { email: 'st-sc-other2@example.test' } });
  assert.equal(moved.status, 200, moved.text);
});
