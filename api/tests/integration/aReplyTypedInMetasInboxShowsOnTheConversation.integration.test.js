'use strict';
// 9 Dec 2026, the owner: «أيوه اعملها». Until the app may send, the team answers Messenger in Meta's inbox, and 295 of 296 conversations here stayed «waiting
// for a reply». Each reply comes back as an echo: it is filed on its conversation as the page's reply, once, and an echo to nobody here is left alone.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-msgr-echo-it';
let pool;
let messenger;

const clean = async () => {
  for (const table of ['communications', 'inbox_messages', 'inbox_notes', 'inbox_threads', 'leads']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
};
before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  messenger = require('../../lib/messenger');
  await clean();
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

const echoPayload = (mid, psid, text) => ({ object: 'page', entry: [{ id: 'PAGE-E', time: 1, standby: [
  { sender: { id: 'PAGE-E' }, recipient: { id: psid }, timestamp: Date.now(), message: { mid, is_echo: true, text } },
] }] });

test('a reply typed in Meta\'s inbox is filed as the page\'s reply and the conversation stops waiting', { skip }, async () => {
  const inbound = await messenger.recordInboundMessenger({ tenantId: T, providerMessageId: 'mid-in-1', psid: 'psid-e-1', body: 'عايز اعرف المواعيد', quiet: true }, pool);
  assert.equal(inbound.recorded, true);
  let [[thread]] = await pool.query("SELECT id, last_direction FROM inbox_threads WHERE tenant_id=? AND contact_key='psid-e-1'", [T]);
  assert.equal(thread.last_direction, 'IN');

  const [echo] = messenger.extractMessengerEchoes(echoPayload('mid-out-1', 'psid-e-1', 'المواعيد السبت والتلات'));
  assert.equal(echo.psid, 'psid-e-1');
  const filed = await messenger.recordMessengerEcho({ tenantId: T, ...echo }, pool);
  assert.equal(filed.recorded, true);
  const [[row]] = await pool.query("SELECT direction, notes, thread_id, lead_id, delivery_status FROM communications WHERE tenant_id=? AND provider_message_id='msgr:mid-out-1'", [T]);
  assert.deepEqual({ ...row }, { direction: 'OUT', notes: 'المواعيد السبت والتلات', thread_id: thread.id, lead_id: row.lead_id, delivery_status: 'sent' });
  assert.ok(row.lead_id, 'on the lead of the conversation');
  [[thread]] = await pool.query("SELECT last_direction, last_preview, unread_count FROM inbox_threads WHERE tenant_id=? AND contact_key='psid-e-1'", [T]);
  assert.equal(thread.last_direction, 'OUT');
  assert.equal(thread.last_preview, 'المواعيد السبت والتلات');
  assert.equal(Number(thread.unread_count), 0);

  assert.equal((await messenger.recordMessengerEcho({ tenantId: T, ...echo }, pool)).reason, 'duplicate', 'the same echo twice is one reply');
});

test('an echo to someone with no conversation here is left alone, and an inbound post is never read as an echo', { skip }, async () => {
  const [echo] = messenger.extractMessengerEchoes(echoPayload('mid-out-2', 'psid-nobody', 'أهلا'));
  assert.equal((await messenger.recordMessengerEcho({ tenantId: T, ...echo }, pool)).reason, 'no_conversation');
  const [[n]] = await pool.query("SELECT COUNT(*) n FROM communications WHERE tenant_id=? AND provider_message_id='msgr:mid-out-2'", [T]);
  assert.equal(Number(n.n), 0);
  assert.equal(messenger.extractMessengerEchoes({ object: 'page', entry: [{ id: 'P', messaging: [{ sender: { id: 'u' }, recipient: { id: 'P' }, message: { mid: 'm', text: 'x' } }] }] }).length, 0);
});
