'use strict';
/**
 * 10 Dec 2026, database review: a lead's branch is written twice — `branch` (DAQQI…), which the lead lists and the lead counters read, and `branch_id`
 * beside it. The sheet import wrote the branch alone, so 17,395 of 41,608 leads on live had no branch_id, and every reader that filtered leads by branch
 * id left them out: a Dokki campaign to leads, the finance cockpit's lead counts, the monthly comparison, the reconciliation check of converted leads.
 *
 * A lead is in its branch everywhere: the sheet writes the id with the branch, each of those readers reads the lead's own branch, and
 * tools/align-branch-ids.cjs fills the ids the old rows lack (keeping the lead's updated_at). Real app and MariaDB; the tool runs as a separate process.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-lead-branch-it';
const TOOL = path.join(__dirname, '..', '..', 'tools', 'align-branch-ids.cjs');
let pool; let app; let admin; let cwd;

const one = async (sql, params) => (await pool.query(sql, params))[0][0];

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  // As on live: two Dokki leads, one with the branch alone (the sheet's), one with both; an online lead with the branch alone.
  await pool.query(
    `INSERT INTO leads (id, tenant_id, name, phone, source, status, hidden, branch, branch_id, created_at, updated_at) VALUES
       ('lb-dokki-sheet', ?, 'ليد الدقي من الشيت', '1019700001', 'شيت', 'converted', 0, 'DAQQI', NULL, UTC_TIMESTAMP(), '2026-11-01 10:00:00'),
       ('lb-dokki-form', ?, 'ليد الدقي من الفورم', '1019700002', 'فورم', 'new', 0, 'DAQQI', 'branch-daqqi', UTC_TIMESTAMP(), '2026-11-01 10:00:00'),
       ('lb-online-sheet', ?, 'ليد أونلاين من الشيت', '1019700003', 'شيت', 'converted', 0, 'ONLINE_EGYPT', NULL, UTC_TIMESTAMP(), '2026-11-01 10:00:00')`,
    [T, T, T]);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-lb-admin', role: 'ADMIN', name: 'المدير' });
  cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'align-branch-'));
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('a campaign to the Dokki leads reaches the lead that carries the branch alone, and no online lead', { skip }, async () => {
  const campaigns = require('../../lib/whatsappCampaigns');
  const filter = { branchId: campaigns.DOKKI_BRANCH_ID };
  const built = await campaigns.buildAudience({ tenantId: T, audience: 'leads', filter });
  const ids = built.recipients.map(person => person.id).sort();
  assert.deepEqual(ids, ['lb-dokki-form', 'lb-dokki-sheet']);
  assert.equal(await campaigns.countAudience({ tenantId: T, audience: 'leads', filter }), 2);
  const page = await campaigns.audiencePage({ tenantId: T, audience: 'leads', filter });
  assert.deepEqual(page.people.map(person => person.id).sort(), ['lb-dokki-form', 'lb-dokki-sheet']);
});

test('the finance cockpit and the monthly comparison count the Dokki leads by their branch', { skip }, async () => {
  const cockpit = await app.call('GET', '/api/admin/finance/cockpit?branch=DAQQI', { session: admin });
  assert.equal(cockpit.status, 200, cockpit.text);
  assert.equal(Number(cockpit.body.crossSection.leadsTotal), 2);
  assert.equal(Number(cockpit.body.crossSection.leadsConverted), 1);
  const month = await app.call('GET', '/api/admin/financial/monthly-comparison?branch=DAQQI', { session: admin });
  assert.equal(month.status, 200, month.text);
  assert.equal(month.body.current.new_leads, 2);
});

test('the reconciliation check of converted leads with no client names the Dokki lead in Dokki, not the online one', { skip }, async () => {
  const res = await app.call('GET', '/api/admin/reconciliation-dashboard?branch=DAQQI', { session: admin });
  assert.equal(res.status, 200, res.text);
  const check = res.body.checks.find(row => row.key === 'converted_without_subscriber');
  assert.equal(check.count, 1);
  assert.deepEqual(check.rows.map(row => row.id), ['lb-dokki-sheet']);
});

test('the sheet import writes the branch id with the branch', { skip }, async () => {
  const { setTenantSetting } = require('../../lib/tenantSettings');
  await setTenantSetting('crm_settings', { autoAssign: 'none', sheets: [{ sheetId: 'C'.repeat(30), gid: '1', name: 'فيسبوك الفروع' }] }, { tenantId: T });
  const at = new Date(Date.now() - 86400000).toISOString().replace(/\.\d{3}Z$/, '+0000');
  const csv = ['created_time,full_name,phone_number,اختر_الفرع', `${at},سارة,01019700011,فرع الدقي`, `${at},منة,01019700012,أونلاين`].join('\n');
  const report = await require('../../lib/sheets').syncAllConfiguredSheets(T, { fetchCsv: async () => csv });
  assert.equal(report.imported, 2);
  const [rows] = await pool.query("SELECT phone, branch, branch_id FROM leads WHERE tenant_id=? AND id LIKE 'lead-gs-%' ORDER BY phone", [T]);
  assert.deepEqual(rows.map(row => [row.phone, row.branch, row.branch_id]),
    [['1019700011', 'DAQQI', 'branch-daqqi'], ['1019700012', 'ONLINE_EGYPT', 'branch-online-egypt']]);
});

test('the align tool: a dry run writes nothing; --apply fills the leads\' ids from their branch, keeps updated_at, saves the old values first', { skip }, async () => {
  const run = (...extra) => execFileSync(process.execPath, [TOOL, T, ...extra], { cwd, env: process.env, encoding: 'utf8' });
  const dry = run();
  assert.match(dry, /leads: 2 to re-file/);
  assert.equal((await one('SELECT branch_id FROM leads WHERE id=?', ['lb-dokki-sheet'])).branch_id, null, 'a dry run writes nothing');
  assert.equal(fs.readdirSync(cwd).length, 0);

  const out = run('--apply');
  assert.match(out, /leads: 2 re-filed/);
  assert.match(out, /leads: 0 left/);
  const backup = fs.readdirSync(cwd).find(name => name.startsWith('align-branch-ids-backup-'));
  assert.ok(backup, 'the old values are saved first');
  assert.ok(JSON.parse(fs.readFileSync(path.join(cwd, backup), 'utf8')).leads.some(row => row.id === 'lb-dokki-sheet' && row.branch_id === null));
  const sheet = await one('SELECT branch, branch_id, DATE_FORMAT(updated_at, "%Y-%m-%d %H:%i:%s") updated FROM leads WHERE id=?', ['lb-dokki-sheet']);
  assert.deepEqual({ ...sheet }, { branch: 'DAQQI', branch_id: 'branch-daqqi', updated: '2026-11-01 10:00:00' });
  assert.equal((await one('SELECT branch_id FROM leads WHERE id=?', ['lb-online-sheet'])).branch_id, 'branch-online-egypt');
});
