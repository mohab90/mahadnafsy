'use strict';
/**
 * 1 Dec 2026: 41 replies of the inbox were refused by Meta (10/2018300, the Page's AI agent holds the conversation). Every way a person answers on
 * Messenger or Instagram takes the conversation and sends once more; a refusal says why in Arabic; nothing reaches the customer twice.
 * Runs only with DB_* (or TEST_DB_*); Meta is a fake.
 */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const TENANT = 'tenant-held-thread-it';
const realFetch = global.fetch;
const HELD = { error: { code: 10, error_subcode: 2018300, message: 'another app is controlling this thread now.' } };
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').toString('base64');
let pool, router;
let calls = [];
let answers = [];
// How long the fake Meta takes to answer. The double-press guard holds a reply while it is with Meta; an instant
// answer let the first press finish before the second one reached the guard, and both went (CI, 16 Dec 2026).
let metaMs = 0;

const reply = async (threadId, body) => {
  const layer = router.stack.find(item => item.route?.path === '/api/admin/team-inbox/threads/:id/reply');
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; } };
  await layer.route.stack.at(-1).handle({
    params: { id: threadId }, body, query: {}, headers: {}, tenantId: TENANT, user: { uid: 'ht-admin' },
    staffRecord: { id: 'ht-admin', name: 'حازم', role: 'admin', data_scope: 'all', permissions_json: null }, isSuperAdmin: true, ip: '127.0.0.1', get: () => undefined,
  }, res);
  return res;
};
const recorded = async threadId => (await pool.query("SELECT notes FROM communications WHERE tenant_id=? AND thread_id=? AND direction='OUT' ORDER BY date", [TENANT, threadId]))[0].map(row => row.notes);
const clean = async () => {
  for (const table of ['notifications', 'inbox_threads', 'communications', 'messaging_channels', 'staff']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [TENANT]).catch(() => {});
};

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  router = require('../../routes/team-inbox');
  const channels = require('../../lib/messagingChannels');
  await clean();
  await pool.query("INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at) VALUES ('ht-admin', ?, 'حازم', 'ht@example.test', '1019200001', 'ADMIN', 1, '2025-01-01')", [TENANT]);
  const channel = await channels.createChannel({ tenantId: TENANT, kind: 'messenger', provider: 'messenger', label: 'الصفحة', credentials: { pageId: 'PAGE-HT', pageAccessToken: 'token' }, makeDefault: true });
  await channels.markChannelConnected(TENANT, channel.id);
  for (const platform of ['messenger', 'instagram']) {
    await pool.query(
      `INSERT INTO inbox_threads (id, tenant_id, platform, contact_key, contact_name, status, last_direction, last_message_at, last_inbound_at)
       VALUES (?,?,?,?, 'منى', 'open', 'IN', NOW(), NOW())`, [`ht-${platform}`, TENANT, platform, `id-${platform}`]);
  }
  global.fetch = async url => {
    calls.push(/take_thread_control/.test(String(url)) ? 'take' : 'send');
    if (metaMs) await new Promise(resolve => setTimeout(resolve, metaMs));
    const next = answers.shift() || [true, { message_id: `m.${Math.random()}` }];
    if (next instanceof Error) throw next;
    return { ok: next[0], status: next[0] ? 200 : 400, json: async () => next[1] };
  };
});
beforeEach(() => { calls = []; answers = []; metaMs = 0; });
after(async () => { if (ENABLED) { global.fetch = realFetch; await clean(); await pool.end(); } });

test('a file and its words take the conversation the app holds, on Messenger and on Instagram', { skip }, async () => {
  for (const platform of ['messenger', 'instagram']) {
    calls = [];
    answers = [[false, HELD], [true, { success: true }], [true, { message_id: `f.${platform}` }]];
    const sent = await reply(`ht-${platform}`, { text: 'بص هنا', media: { fileName: 'a.png', mimeType: 'image/png', base64: PNG } });
    assert.equal(sent.statusCode, 200, JSON.stringify(sent.body));
    assert.deepEqual(calls, ['send', 'take', 'send', 'send'], 'the file is taken and sent again once, then its words');
    assert.equal(sent.body.textError, undefined);
  }
});

test('the file went and its words did not: the employee is told, and only the file is on the conversation', { skip }, async () => {
  answers = [[true, { message_id: 'f.1' }], [false, { error: { code: 613, message: 'rate' } }]];
  const sent = await reply('ht-messenger', { text: 'الكلام ده ما وصلش', media: { fileName: 'b.png', mimeType: 'image/png', base64: PNG } });
  assert.equal(sent.statusCode, 200);
  assert.match(sent.body.textError, /الملف اتبعت.*ميتا حدّت/);
  assert.ok(!(await recorded('ht-messenger')).some(note => note.includes('الكلام ده ما وصلش')));
});

test('no answer from Meta is not a refusal: nothing is sent again, and the employee is told to look first', { skip }, async () => {
  answers = [Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })];
  const sent = await reply('ht-messenger', { text: 'رسالة معلقة' });
  assert.equal(sent.statusCode, 502);
  assert.match(sent.body.error, /ممكن تكون وصلت/);
  assert.deepEqual(calls, ['send']);
  answers = [Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } })];
  assert.match((await reply('ht-messenger', { text: 'رسالة معلقة' })).body.error, /ما اتبعتتش/);
});

test('held and not handed over: one send, and the reason names the other app', { skip }, async () => {
  answers = [[false, HELD], [false, { error: { code: 10 } }]];
  const sent = await reply('ht-instagram', { text: 'ردي' });
  assert.equal(sent.statusCode, 502);
  assert.match(sent.body.error, /تطبيق تاني/);
  assert.deepEqual(calls, ['send', 'take']);
});

test('the same reply pressed twice at once goes once; a reply that went and could not be filed is not told as failed', { skip }, async () => {
  metaMs = 300; // a real send takes about this long
  const both = await Promise.all([reply('ht-messenger', { text: 'مرة واحدة' }), reply('ht-messenger', { text: 'مرة واحدة' })]);
  assert.deepEqual(both.map(res => res.statusCode).sort(), [200, 409]);
  assert.deepEqual(calls, ['send']);
  assert.equal((await reply('ht-messenger', { text: 'مرة واحدة' })).statusCode, 200, 'said again later, it is a message of its own');

  const real = pool.query;
  pool.query = function query(sql, ...rest) { return /INSERT INTO communications/.test(String(sql)) ? Promise.reject(new Error('db gone')) : real.call(this, sql, ...rest); };
  try { assert.equal((await reply('ht-messenger', { text: 'اتبعتت ومتسجلتش' })).statusCode, 200); } finally { pool.query = real; }
});
