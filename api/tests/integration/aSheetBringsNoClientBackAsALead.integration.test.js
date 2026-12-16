'use strict';
/**
 * 13 Dec 2026, the owner: no client twice, as lead or client, by phone or email. The linked-sheet sync (lib/sheets.js)
 * knew every lead's number and nothing else: a client on the books with no lead on that number (a sheet client, a
 * desk client, a client under their second number) came in from the next Facebook sheet as a new lead with a new
 * code, and so did a person whose lead holds their email but another number or none.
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
const TENANT = 'tenant-sheetclient-it';
let pool, sheets;

const today = new Date().toISOString().replace(/\.\d{3}Z$/, '+0000');
const CSV = [
  'id,created_time,full_name,phone_number,email',
  `l:92000001,${today},عميلة من الديسك,01012000101,`,
  `l:92000002,${today},عميل برقمه التاني,+201012000102,`,
  `l:92000003,${today},ليد بالإيميل,01012000103,Mail.Lead@Example.test`,
  `l:92000004,${today},جديدة,01012000104,`,
].join('\n');
const fetchCsv = async () => CSV;

async function clean() {
  for (const table of ['lead_timeline', 'lead_interactions', 'communications', 'leads', 'subscribers', 'tenant_settings']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [TENANT]).catch(() => {});
  }
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  sheets = require('../../lib/sheets');
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'Sheet clients IT', 'suspended')", [TENANT, TENANT]);
  const { setTenantSetting } = require('../../lib/tenantSettings');
  await setTenantSetting('crm_settings', { autoAssign: 'none', sheets: [{ sheetId: 'C'.repeat(30), gid: '1', name: 'فيسبوك' }] }, { tenantId: TENANT });
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, client_code, name, phone, phone2, branch) VALUES
       ('sub-sc-1', ?, 'C9301', 'عميلة من الديسك', '1012000101', NULL, 'ONLINE_EGYPT'),
       ('sub-sc-2', ?, 'C9302', 'عميل برقمين', '1099000102', '01012000102', 'ONLINE_EGYPT')`, [TENANT, TENANT]);
  await pool.query("INSERT INTO leads (id, tenant_id, name, email, phone, source, status, hidden, created_at) VALUES ('lead-sc-3', ?, 'ليد بالإيميل', 'mail.lead@example.test', NULL, 'فيسبوك', 'new', 0, NOW())", [TENANT]);
});
after(async () => {
  if (!ENABLED) return;
  await clean();
  await pool.query('DELETE FROM tenants WHERE id=?', [TENANT]).catch(() => {});
  await pool.end();
});

test('a client on the books, by either number, and a lead by its email are not imported again', { skip }, async () => {
  const report = await sheets.syncAllConfiguredSheets(TENANT, { windowDays: 14, dryRun: true, fetchCsv });
  const [tab] = report.sheets;
  assert.equal(tab.imported, 1, JSON.stringify(tab));
  assert.deepEqual(tab.importedRows.map(r => r.phone), ['1012000104']);
  assert.equal(tab.existing.clients, 2, 'the two clients are counted as clients');
  const done = await sheets.syncAllConfiguredSheets(TENANT, { fetchCsv });
  assert.equal(done.imported, 1);
  const [[{ n }]] = await pool.query("SELECT COUNT(*) n FROM leads WHERE tenant_id=?", [TENANT]);
  assert.equal(Number(n), 2, 'the lead that was there, and the one new person');
});
