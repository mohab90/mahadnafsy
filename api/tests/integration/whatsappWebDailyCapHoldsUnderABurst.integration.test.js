'use strict';
/**
 * 6 Dec 2026 review (B10): the rep's daily WhatsApp cap was read before a send and counted after it, so sends at the same moment each saw room and all
 * went out — past the cap that keeps the rep's number from being banned. Real MariaDB, a stand-in phone, a cap of two: five sends at once, two go out.
 * Runs only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
process.env.WA_WEB_MIN_GAP_MS = '0';
process.env.WA_WEB_DAILY_LIMIT = '2';

const TENANT = 'tenant-wa-cap-it';
const JID = '201012345679@s.whatsapp.net';
let pool; let wa;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  wa = require('../../lib/whatsappWeb');
  await pool.query(
    "INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at) VALUES ('wa-cap-1', ?, 'سارة', 'wacap@example.test', '1019000009', 'SALES', 1, '2025-01-01')",
    [TENANT]);
});
after(async () => {
  if (!ENABLED) return;
  wa._testing.reset();
  for (const table of ['wa_web_messages', 'wa_web_chats', 'communications', 'staff']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [TENANT]).catch(() => {});
  await pool.end().catch(() => {});
});

test('five sends at once with room for two: two go out, three are refused with the cap', { skip }, async () => {
  const sent = [];
  wa._testing.attach(TENANT, 'wa-cap-1', {
    async sendMessage(jid, content) {
      // A phone takes a moment: long enough for the other sends to read the day's count meanwhile.
      await new Promise(resolve => setTimeout(resolve, 50));
      sent.push(content.text);
      return { key: { id: `CAP-${sent.length}`, remoteJid: jid, fromMe: true }, message: { conversation: content.text }, messageTimestamp: Math.floor(Date.now() / 1000) };
    },
    async onWhatsApp() { return [{ exists: true }]; },
  });
  const results = await Promise.allSettled([1, 2, 3, 4, 5].map(n => wa.sendText(TENANT, 'wa-cap-1', { jid: JID, text: `رسالة ${n}` })));
  assert.equal(sent.length, 2, `sent: ${sent}`);
  const refused = results.filter(result => result.status === 'rejected');
  assert.equal(refused.length, 3);
  for (const { reason } of refused) assert.equal(reason.code, 'WA_WEB_DAILY_LIMIT');
  assert.equal(await wa.sentToday(TENANT, 'wa-cap-1'), 2);
});
