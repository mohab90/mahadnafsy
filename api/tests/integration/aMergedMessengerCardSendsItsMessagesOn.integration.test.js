'use strict';
// 3 Dec 2026, the owner: «عملاء محتملين بردو لو مكرر امسحهم او ادمجهم». A Messenger card merged into another keeps its PSID (lib/leadMerge.js), so the next message
// from that person must land on the card it was merged into — not reopen the closed one.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-merged-msgr-it';
let pool;

const clean = async () => {
  for (const table of ['communications', 'inbox_messages', 'inbox_notes', 'inbox_threads', 'leads']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
};

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await clean();
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('a message from the PSID of a merged card goes to the card it was merged into', { skip }, async () => {
  await pool.query("INSERT INTO leads (id, tenant_id, name, phone, source, status, hidden, created_at) VALUES ('mm-kept', ?, 'سارة حسن', '01066611099', 'فيسبوك', 'contacted', 0, NOW())", [T]);
  await pool.query("INSERT INTO leads (id, tenant_id, name, source, status, hidden, merged_into_lead_id, messenger_psid, created_at) VALUES ('mm-gone', ?, 'سارة حسن', 'messenger_inbound', 'new', 1, 'mm-kept', 'psid-mm-1', NOW())", [T]);
  const result = await require('../../lib/messenger').recordInboundMessenger({ tenantId: T, providerMessageId: 'mid-mm-1', psid: 'psid-mm-1', body: 'لسه مهتمة', quiet: true }, pool);
  assert.equal(result.recorded, true);
  const [[row]] = await pool.query("SELECT lead_id FROM communications WHERE tenant_id=? AND provider_message_id LIKE '%mid-mm-1'", [T]);
  assert.equal(row.lead_id, 'mm-kept');
  const [[gone]] = await pool.query("SELECT hidden, merged_into_lead_id FROM leads WHERE id='mm-gone'");
  assert.equal(Number(gone.hidden), 1);
  assert.equal(gone.merged_into_lead_id, 'mm-kept');
});
