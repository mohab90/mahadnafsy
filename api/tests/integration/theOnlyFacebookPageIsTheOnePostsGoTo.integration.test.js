'use strict';
// 3 Dec 2026, the owner: «حتي لما جيت اعمل نشر بوست بردو قال الصفحه مش مربوطة». The one Facebook page was connected but saved unmarked as the default, and the
// publisher asked for the default only. The company's only connected channel of a kind is the one used; with two unmarked, none is guessed.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-only-page-it';
let pool; let channels;

const clean = () => pool.query('DELETE FROM messaging_channels WHERE tenant_id=?', [T]).catch(() => {});
const add = (id, status) => pool.query(
  "INSERT INTO messaging_channels (id, tenant_id, kind, provider, label, credentials_sealed, status, is_default, is_active) VALUES (?, ?, 'messenger', 'messenger', 'ماسنجر', ?, ?, 0, 1)",
  [id, T, require('../../lib/secretBox').seal({ pageId: `page-${id}`, pageAccessToken: 'token' }), status]);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  channels = require('../../lib/messagingChannels');
  await clean();
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('the only connected page is the one used, though not marked default; two unmarked are not guessed', { skip }, async () => {
  await add('op-page-1', 'connected');
  await add('op-page-2', 'error');
  const channel = await channels.getSendableChannel({ tenantId: T, kind: 'messenger' });
  assert.equal(channel?.credentials?.pageId, 'page-op-page-1');
  await pool.query("UPDATE messaging_channels SET status='connected' WHERE id='op-page-2'");
  assert.equal(await channels.getSendableChannel({ tenantId: T, kind: 'messenger' }), null);
});
