'use strict';
/**
 * 18 Nov 2026 (audit fixes): a WhatsApp campaign to «كل العملاء / كل الليدز» read the newest 20,000 rows and stopped there, with
 * 550,000 leads on production. It now queues the first page with the send and the rest a page at a time (lib/whatsappCampaigns.js
 * continueQueuedCampaigns), paced one after the other, a person who is both a client and a lead once. Runs only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-wa-everyone-it';
const LEADS = 2500;
let pool, campaigns;

async function clean() {
  for (const table of ['message_outbox', 'whatsapp_campaign_recipients', 'whatsapp_campaigns', 'subscribers', 'leads']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  }
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  campaigns = require('../../lib/whatsappCampaigns');
  await clean();
  const rows = [];
  for (let i = 0; i < LEADS; i += 1) {
    rows.push([`ld-we-${i}`, T, `ليد ${i}`, `0106${String(i).padStart(7, '0')}`, 'facebook', 'new', 0, new Date(Date.UTC(2026, 0, 1) + i * 60000)]);
  }
  await pool.query('INSERT INTO leads (id, tenant_id, name, phone, source, status, hidden, created_at) VALUES ?', [rows]);
  // A client with the number of lead 7: one message, as the client.
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, is_active, created_at) VALUES ('cl-we-1', ?, 'عميلة', '01060000007', 1, NOW())", [T]);
  await pool.query(
    `INSERT INTO whatsapp_campaigns (id, tenant_id, name, message_template, audience, throttle_per_minute, status)
     VALUES ('cp-we', ?, 'للكل', 'أهلاً {{name}}', 'all', 600, 'sending')`, [T]);
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('a campaign to everyone queues every person, a page at a time, each number once', { skip }, async () => {
  const [[campaign]] = await pool.query("SELECT * FROM whatsapp_campaigns WHERE id='cp-we'");
  assert.equal(await campaigns.countAudience({ tenantId: T, audience: 'all' }), LEADS + 1);

  // The send: the first page.
  const first = await campaigns.queueCampaignPage({ tenantId: T, campaign: { ...campaign, filter: {} } });
  assert.ok(first.nextCursor, 'more pages to come');
  assert.equal(first.queued, 1, 'the client page holds the one client');
  await pool.query("UPDATE whatsapp_campaigns SET audience_cursor=?, audience_done=0, recipient_count=? WHERE id='cp-we'", [first.nextCursor, first.queued]);

  // The minute tick, until the audience is walked. The queue is let run out in between (the tick waits while it is 30 minutes ahead).
  for (let tick = 0; tick < 6; tick += 1) {
    await pool.query("UPDATE message_outbox SET next_attempt_at = NOW() - INTERVAL 1 MINUTE WHERE tenant_id=?", [T]);
    await campaigns.continueQueuedCampaigns();
    const [[state]] = await pool.query("SELECT audience_done FROM whatsapp_campaigns WHERE id='cp-we'");
    if (state.audience_done) break;
  }

  const [[state]] = await pool.query("SELECT audience_done, recipient_count, skipped_count FROM whatsapp_campaigns WHERE id='cp-we'");
  assert.equal(state.audience_done, 1);
  const [[queued]] = await pool.query("SELECT COUNT(*) AS n, COUNT(DISTINCT recipient) AS numbers FROM message_outbox WHERE tenant_id=? AND ref_id='cp-we'", [T]);
  assert.equal(queued.n, LEADS, 'every number once — the lead with the client\'s number is not messaged twice');
  assert.equal(queued.numbers, LEADS);
  assert.equal(state.recipient_count, LEADS, 'past the 2,000 of the first page');
  const [[client]] = await pool.query("SELECT subject_type FROM whatsapp_campaign_recipients WHERE tenant_id=? AND campaign_id='cp-we' AND phone LIKE '%1060000007'", [T]);
  assert.equal(client.subject_type, 'subscriber', 'a person who is both is the client');
});

test('a tick does nothing while the queue is far ahead of the pace', { skip }, async () => {
  await pool.query("UPDATE whatsapp_campaigns SET audience_done=0, audience_cursor='lead|2000-01-01 00:00:00|x' WHERE id='cp-we'");
  await pool.query("UPDATE message_outbox SET next_attempt_at = NOW() + INTERVAL 2 HOUR WHERE tenant_id=?", [T]);
  assert.equal(await campaigns.continueQueuedCampaigns(), 0);
  await pool.query("UPDATE whatsapp_campaigns SET audience_done=1 WHERE id='cp-we'");
});
