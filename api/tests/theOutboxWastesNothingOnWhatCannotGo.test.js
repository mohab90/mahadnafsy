'use strict';
// 1 Dec 2026, the production log since 27 Nov: 1,781 messages of kinds the owner keeps shut were each a warning and a place in the queue, 12 e-mails had no recipient
// and were tried six times, and Meta was asked 330 times for names it refuses.
const test = require('node:test');
const assert = require('node:assert/strict');

const rows = [];
const written = [];
const logged = [];
const pool = {
  query: async (sql, params = []) => {
    const flat = String(sql).replace(/\s+/g, ' ').trim();
    if (flat.startsWith('INSERT INTO message_outbox')) { written.push(params); return [{ affectedRows: 1 }]; }
    if (flat.startsWith('SELECT * FROM message_outbox')) return [rows.filter(row => row.status === 'pending').slice(0, params[0]).map(row => ({ ...row }))];
    if (/SET status=\?,attempts=\?,last_error=\?/.test(flat)) { Object.assign(rows.find(row => row.id === params[4]), { status: params[0], attempts: params[1], last_error: params[2] }); return [{ affectedRows: 1 }]; }
    if (/SET status='sent'/.test(flat)) { rows.find(row => row.id === params[4]).status = 'sent'; return [{ affectedRows: 1 }]; }
    if (/SET status='processing',locked_at/.test(flat)) { for (const id of params.slice(1)) rows.find(row => row.id === id).status = 'processing'; return [{ affectedRows: 1 }]; }
    return [[], {}];
  },
  getConnection: async () => ({ query: pool.query, beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release() {} }),
};
const stub = (rel, exports) => { const file = require.resolve(rel); require.cache[file] = { id: file, filename: file, loaded: true, exports }; };
stub('../lib/db', { pool });
stub('../lib/notification', { createNotification: async () => {} });
stub('../lib/messagingChannels', { getSendableChannel: async () => ({ row: { id: 'ch-1' }, credentials: { pageAccessToken: 'tok', pageId: 'page' } }) });
const logger = { warn: (...args) => logged.push(['warn', ...args]), info: (...args) => logged.push(['info', ...args]), error() {}, child() { return logger; } };
stub('../lib/logger', logger);
const outbox = require('../lib/outbox');
const { fillSocialName } = require('../lib/socialProfile');

const put = (id, channel, category) => rows.push({ id, tenant_id: 't', channel, recipient: 'a@example.test', payload_json: JSON.stringify({ category }), status: 'pending', attempts: 0 });

test('a message of a switched-off kind is closed once, counted in one line, and takes no place of a message that can go', async () => {
  for (let i = 0; i < 30; i += 1) put(`off-${i}`, 'whatsapp', 'crm');
  put('on-1', 'email', 'payment'); put('on-2', 'email', 'payment');
  const sent = await outbox.drain({ whatsapp: async () => ({ ok: false, reason: 'category_disabled' }), email: async () => ({ ok: true }) }, 20);
  assert.equal(sent, 2, 'thirty closed rows do not use up the drain of twenty');
  assert.ok(rows.filter(row => row.id.startsWith('off-')).every(row => row.status === 'dead' && row.attempts === 1 && row.last_error === 'category_disabled'));
  assert.deepEqual(logged.filter(line => line[0] === 'warn'), [], 'a decision is not a failed delivery');
  assert.deepEqual(logged.filter(line => /switched-off/.test(line[1])).map(line => line[2]), [{ count: 30 }]);
});

test('a number that cannot be dialled, an address that is not one, and a send Meta never answered are not tried again', async () => {
  for (const [id, reason] of [['n', 'invalid_number'], ['r', 'No recipients defined'], ['u', 'delivery_unknown']]) {
    rows.length = 0; put(id, 'email', 'payment');
    await outbox.drain({ email: async () => ({ ok: false, reason }) }, 5);
    assert.deepEqual([rows[0].status, rows[0].attempts], ['dead', 1], reason);
  }
});

test('nothing is queued for nobody, and the log says who asked', async () => {
  written.length = 0; logged.length = 0;
  for (const [channel, recipient] of [['email', ''], ['email', null], ['email', ' - '], ['email', 'لا يوجد'], ['whatsapp', '  ']]) {
    assert.equal(await outbox.enqueue({ channel, recipient, payload: {}, tenantId: 't', refType: 'lead', refId: 'l1' }), null);
  }
  assert.equal(written.length, 0);
  assert.deepEqual(logged[0], ['warn', '[outbox] not queued: no recipient', { channel: 'email', refType: 'lead', refId: 'l1' }]);
  assert.ok(await outbox.enqueue({ channel: 'email', recipient: 'a@example.test', payload: {}, tenantId: 't' }));
  assert.ok(await outbox.enqueue({ channel: 'whatsapp', recipient: '201012345678', payload: {}, tenantId: 't' }));
});

test('a profile Meta refuses to the app is not asked for again; the conversation still names the person, and who has no name is asked about ever more rarely', async t => {
  const realFetch = globalThis.fetch; const realNow = Date.now;
  let now = 1_800_000_000_000; let asked = []; let named = true;
  t.after(() => { globalThis.fetch = realFetch; Date.now = realNow; });
  Date.now = () => now;
  globalThis.fetch = async url => {
    const conversation = String(url).includes('/conversations?');
    asked.push(conversation ? 'conversation' : 'profile');
    if (!conversation) return { ok: false, json: async () => ({ error: { code: 100, message: 'Unsupported get request. Object with ID does not exist, cannot be loaded due to missing permissions' } }) };
    const id = new URL(String(url)).searchParams.get('user_id');
    return { ok: true, json: async () => ({ data: [{ participants: { data: named ? [{ id, name: 'منى علي' }] : [] } }] }) };
  };
  const ask = key => fillSocialName(pool, { tenantId: 't', platform: 'messenger', contactKey: key });
  for (const key of ['p1', 'p2', 'p3', 'p4', 'p5']) assert.equal(await ask(key), 'منى علي');
  assert.equal(asked.filter(kind => kind === 'profile').length, 3, 'the fourth person is named without the lookup the app is refused');

  named = false; asked = [];
  for (let minute = 0; minute < 24 * 60; minute += 10) { await ask('nobody'); now += 10 * 60 * 1000 + 1; }
  assert.ok(asked.filter(kind => kind === 'conversation').length <= 6, `asked ${asked.length} times in a day, not every ten minutes`);
  assert.ok(asked.filter(kind => kind === 'profile').length <= 6);
});
