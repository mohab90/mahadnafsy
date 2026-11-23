'use strict';
/**
 * 23 Nov 2026, the owner: «لما بعدل صلاحيات حساب معين مش بتتحفظ». What an administrator saves in the permission grid is what the account holds on its very next request,
 * without signing in again, for every kind of job: a manager (whose role used to override the saved list outright), a sales rep, customer service, an accountant, a
 * Dokki manager, a job with no preset. Unticking one box, a whole section, or everything holds; a stored key the system no longer has (ai_dev) does not block the save;
 * and a screen that upserts the staff row without knowing about the grid does not wipe it. Real MariaDB, the real app, over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');
const { resolvePermissions, hasPermission, PERMISSIONS } = require('../../constants/permissions');

const T = 'tenant-default';
// One read route per key, each behind that key alone.
const PROBES = { view_courses: '/api/admin/courses', view_financial: '/api/admin/accounting-periods', view_hr: '/api/admin/hr/departments' };
const ALL = Object.values(PERMISSIONS);
const JOBS = ['MANAGER', 'SALES', 'SUPPORT', 'ACCOUNTANT', 'DAQQI_MANAGER', 'OTHER'];
let pool; let app; let admin;
const sessions = {};

const effective = async job => (await app.call('GET', '/api/auth/me', { session: sessions[job] })).body;
const canRead = async (job, key) => { const r = await app.call('GET', PROBES[key], { session: sessions[job] }); if (r.status === 401 || r.status === 404) throw new Error(`${job} ${key} answered ${r.status} ${r.text}`); if (process.env.E1_DEBUG) console.log(job, key, r.status, r.text.slice(0,120)); return r.status !== 403; };
const saveGrid = (job, list) => app.call('PUT', `/api/admin/hr/employees/st-sg-${job}`, { session: admin, body: { permissions: list } });
const storedGrid = async job => {
  const [[row]] = await pool.query('SELECT permissions_json FROM staff WHERE tenant_id=? AND id=?', [T, `st-sg-${job}`]);
  return row.permissions_json ? JSON.parse(row.permissions_json) : null;
};

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-sg-admin', role: 'ADMIN', name: 'المدير' });
  for (const job of JOBS) {
    sessions[job] = await signInStaff(pool, app, { tenantId: T, id: `st-sg-${job}`, role: job, name: job, permissions: ALL });
  }
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

for (const job of JOBS) {
  test(`${job}: unticking one box takes that screen away on the next request, ticking it back gives it again`, { skip }, async () => {
    const without = ALL.filter(key => key !== 'view_courses');
    const saved = await saveGrid(job, without);
    assert.equal(saved.status, 200, saved.text);
    assert.deepEqual((await storedGrid(job)).sort(), [...without].sort());
    assert.equal(await canRead(job, 'view_courses'), false, `${job} still reads courses after the box was unticked`);
    const me = await effective(job);
    assert.ok(Array.isArray(me.permissions), `${job}: the panel is told the list, not '*'`);
    assert.ok(!me.permissions.includes('view_courses'));
    assert.equal((await saveGrid(job, ALL)).status, 200);
    assert.equal(await canRead(job, 'view_courses'), true, `${job} does not get courses back after the box was ticked`);
  });

  test(`${job}: the account holds exactly the saved list, plus what its job forces`, { skip }, async () => {
    const list = ['view_dashboard', 'view_leads', 'view_orders'];
    assert.equal((await saveGrid(job, list)).status, 200);
    const me = await effective(job);
    const expected = resolvePermissions({ role: job.toLowerCase(), permissions_json: JSON.stringify(list) });
    assert.deepEqual([...me.permissions].sort(), [...expected].sort());
    for (const key of ['view_financial', 'view_hr', 'view_courses']) {
      const forced = hasPermission({ role: job.toLowerCase(), permissions_json: JSON.stringify(list) }, key);
      assert.equal(await canRead(job, key), forced, `${job}: ${key} follows the list and the job's forced keys only`);
    }
  });

  test(`${job}: an emptied grid is a grid — nothing the role brings comes back`, { skip }, async () => {
    assert.equal((await saveGrid(job, [])).status, 200);
    assert.deepEqual(await storedGrid(job), []);
    const me = await effective(job);
    assert.deepEqual(me.permissions, resolvePermissions({ role: job.toLowerCase(), permissions_json: '[]' }));
    assert.equal(await canRead(job, 'view_courses'), false);
  });
}

test('a whole section unticked: every route of its keys is closed to the account, the rest stays open', { skip }, async () => {
  const section = ['view_courses', 'manage_courses', 'manage_lectures', 'manage_bundles', 'manage_discounts', 'manage_content', 'manage_testimonials'];
  const rest = ALL.filter(key => !section.includes(key));
  assert.equal((await saveGrid('MANAGER', rest)).status, 200);
  assert.equal(await canRead('MANAGER', 'view_courses'), false);
  assert.equal(await canRead('MANAGER', 'view_financial'), true);
  assert.equal(await canRead('MANAGER', 'view_hr'), true);
});

test('a manager with no grid saved still holds everything', { skip }, async () => {
  await pool.query('UPDATE staff SET permissions_json=NULL WHERE tenant_id=? AND id=?', [T, 'st-sg-MANAGER']);
  assert.equal((await effective('MANAGER')).permissions, '*');
  assert.equal(await canRead('MANAGER', 'view_courses'), true);
});

test('a stored key the system no longer has does not block the next save, and is dropped by it', { skip }, async () => {
  await pool.query('UPDATE staff SET permissions_json=? WHERE tenant_id=? AND id=?', [JSON.stringify(['view_dashboard', 'ai_dev', 'view_courses']), T, 'st-sg-SALES']);
  const saved = await saveGrid('SALES', ['view_dashboard', 'ai_dev', 'view_leads']);
  assert.equal(saved.status, 200, saved.text);
  assert.deepEqual((await storedGrid('SALES')).sort(), ['view_dashboard', 'view_leads']);
  const typo = await saveGrid('SALES', ['view_dashbord']);
  assert.equal(typo.status, 400);
  assert.equal(typo.body.code, 'PERMISSIONS_UNKNOWN');
  assert.match(typo.body.error, /[؀-ۿ]/, 'the refusal is in Arabic');
});

test('a screen that upserts the staff row without the grid leaves the saved grid and scope alone', { skip }, async () => {
  const list = ['view_dashboard', 'view_leads'];
  assert.equal((await saveGrid('SUPPORT', list)).status, 200);
  const row = { id: 'st-sg-SUPPORT', name: 'SUPPORT', email: 'st-sg-SUPPORT@example.test', role: 'support', phone: '1011112222' };
  const viaStaff = await app.call('POST', '/api/admin/staff', { session: admin, body: row });
  assert.equal(viaStaff.status, 200, viaStaff.text);
  assert.deepEqual((await storedGrid('SUPPORT')).sort(), list);
  const viaAccount = await app.call('POST', '/api/admin/staff-account', { session: admin, body: { ...row, staffId: row.id, password: 'Integration-Pass-2026!' } });
  assert.ok([200, 201].includes(viaAccount.status), viaAccount.text);
  assert.deepEqual((await storedGrid('SUPPORT')).sort(), list);
});
