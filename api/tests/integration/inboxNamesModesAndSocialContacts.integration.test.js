'use strict';
/**
 * 28 Nov 2026, the owner's list on the team inbox, against a real MariaDB with Meta's Graph API replaced by a fake:
 *   - a customer who writes on Messenger / Instagram has a NAME (asked of Graph with the page token), WhatsApp's comes in the webhook payload
 *   - the list can be narrowed to one agent's conversations (supervisors only)
 *   - how a reply goes out: text in 24 h, HUMAN_AGENT up to 7 days on Messenger / Instagram, a template on WhatsApp, nothing after 7 days;
 *     Meta's refusal reaches the rep in Arabic with Meta's own words
 *   - «عملاء السوشيال»: the people who wrote are recorded but are in no pool; a rep adds one (phone, name, course) and it is a lead of «محلي جديد»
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
const TENANT = 'tenant-inbox-names-it';
const BOX = JSON.stringify(['view_leads', 'manage_leads', 'use_team_inbox']);
let pool, inboxRouter, socialRouter, messenger, inbound;
const realFetch = global.fetch;
const graph = [];
// What the fake Graph answers: profile lookups by id, and the result of a send (default accepted).
let profiles = {};
let sendAnswer = null;
let outs = 0;

const handler = (router, method, path) => {
  const layer = router.stack.find(item => item.route?.path === path && item.route.methods[method]);
  assert.ok(layer, path);
  return layer.route.stack.at(-1).handle;
};
async function call(router, method, path, { staffId = 'nm-boss', role = 'admin', params = {}, query = {}, body = {} } = {}) {
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; } };
  const all = role === 'admin';
  await handler(router, method, path)({
    params, body, query, headers: {}, tenantId: TENANT, user: { uid: staffId },
    staffRecord: { id: staffId, name: staffId === 'nm-rep' ? 'سارة' : 'المدير', role, data_scope: all ? 'all' : null, permissions_json: all ? null : BOX },
    isSuperAdmin: false, ip: '127.0.0.1', get: () => undefined,
  }, res);
  return res;
}
const hoursAgo = hours => new Date(Date.now() - hours * 3600 * 1000);
const threadOf = async key => (await pool.query('SELECT * FROM inbox_threads WHERE tenant_id=? AND contact_key=?', [TENANT, key]))[0][0];
async function messengerSays(psid, { object = 'page', text = 'السلام عليكم', at = Date.now() } = {}) {
  const [message] = messenger.extractMessengerMessages({
    object, entry: [{ id: 'PAGE-NM', messaging: [{ sender: { id: psid }, timestamp: at, message: { mid: `mid-${psid}-${at}`, text } }] }],
  });
  return messenger.recordInboundMessenger({ tenantId: TENANT, ...message });
}

async function clean() {
  for (const table of ['social_contact_adds', 'notifications', 'inbox_threads', 'communications', 'messaging_channels', 'leads', 'subscribers', 'courses', 'staff']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [TENANT]).catch(() => {});
  }
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  inboxRouter = require('../../routes/team-inbox');
  socialRouter = require('../../routes/social-contacts');
  messenger = require('../../lib/messenger');
  inbound = require('../../lib/whatsappInbound');
  const channels = require('../../lib/messagingChannels');
  await clean();
  await pool.query(
    `INSERT INTO staff (id, tenant_id, name, email, phone, role, permissions_json, is_active, joined_at) VALUES
       ('nm-rep', ?, 'سارة', 'nm1@example.test', '1019200001', 'SALES', ?, 1, '2025-01-01'),
       ('nm-rep-2', ?, 'منى', 'nm2@example.test', '1019200002', 'SALES', ?, 1, '2025-01-01')`, [TENANT, BOX, TENANT, BOX]);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('nm-course', ?, 'دبلومة الإرشاد', '', '', '', '', 'GENERAL', 'RECORDED', 1000)", [TENANT]);
  const page = await channels.createChannel({
    tenantId: TENANT, kind: 'messenger', provider: 'messenger', label: 'الصفحة',
    credentials: { pageId: 'PAGE-NM', pageAccessToken: 'page-token' }, makeDefault: true,
  });
  await channels.markChannelConnected(TENANT, page.id);
  global.fetch = async (url, options = {}) => {
    const body = options.body && typeof options.body === 'string' ? JSON.parse(options.body) : null;
    graph.push({ url: String(url), body });
    const profile = String(url).match(/graph\.facebook\.com\/v[\d.]+\/([^/?]+)\?fields=/);
    if (profile) {
      const found = profiles[decodeURIComponent(profile[1])];
      return found ? { ok: true, status: 200, json: async () => found } : { ok: false, status: 400, json: async () => ({ error: { code: 100, message: 'no profile' } }) };
    }
    if (sendAnswer) return sendAnswer;
    return { ok: true, status: 200, json: async () => ({ message_id: `m.out.${++outs}` }) };
  };
});
after(async () => { if (ENABLED) { global.fetch = realFetch; await clean(); await pool.end(); } });

test('a Messenger customer is named from Graph, an Instagram one by name or username, and a WhatsApp one by the profile name in the webhook', { skip }, async () => {
  profiles = { 'PSID-1': { first_name: 'هبة', last_name: 'علي', id: 'PSID-1' }, 'IGSID-1': { username: 'heba.ali', id: 'IGSID-1' } };
  const first = await messengerSays('PSID-1');
  assert.equal(first.createdLead, true);
  const [[lead]] = await pool.query('SELECT name, hidden, source FROM leads WHERE tenant_id=? AND id=?', [TENANT, first.leadId]);
  assert.equal(lead.name, 'هبة علي');
  assert.equal(lead.hidden, 1, 'a social contact is no lead of the CRM lists');
  assert.equal((await threadOf('PSID-1')).contact_name, 'هبة علي');
  assert.ok(graph.some(call => /\/PSID-1\?fields=first_name,last_name,name&access_token=page-token/.test(call.url)), 'asked with the page token');

  // The name survives the next message (a placeholder never overwrites it).
  await messengerSays('PSID-1', { text: 'عايزة أسأل', at: Date.now() + 1000 });
  assert.equal((await threadOf('PSID-1')).contact_name, 'هبة علي');

  await messengerSays('IGSID-1', { object: 'instagram' });
  assert.equal((await threadOf('IGSID-1')).contact_name, '@heba.ali');

  // Meta will not name this one: the conversation is still never blank.
  await messengerSays('PSID-NOBODY');
  const list = await call(inboxRouter, 'get', '/api/admin/team-inbox/threads', { query: { view: 'all' } });
  const nameless = list.body.threads.find(t => t.contact_key === 'PSID-NOBODY');
  assert.equal(nameless.display_name, 'ماسنجر …BODY', 'channel and the end of the id');
  assert.equal(list.body.threads.find(t => t.contact_key === 'PSID-1').display_name, 'هبة علي');

  const [message] = inbound.extractMetaMessages({
    entry: [{ changes: [{ value: {
      metadata: { phone_number_id: 'NO-SUCH' }, contacts: [{ wa_id: '201012349999', profile: { name: 'نهى حسن' } }],
      messages: [{ id: 'wamid.NM1', from: '201012349999', timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'مرحبا' } }],
    } }] }],
  });
  assert.equal(message.profileName, 'نهى حسن');
  const wa = await inbound.recordInboundMessage({ tenantId: TENANT, ...message });
  assert.equal(wa.createdLead, true);
  const [[waLead]] = await pool.query('SELECT name, hidden, source FROM leads WHERE tenant_id=? AND id=?', [TENANT, wa.senderId]);
  assert.deepEqual({ ...waLead }, { name: 'نهى حسن', hidden: 1, source: 'whatsapp_inbound' });
  // A number that wrote before the profile name was read takes it with the next message.
  await pool.query("UPDATE leads SET name='واتساب 01012349999' WHERE tenant_id=? AND id=?", [TENANT, wa.senderId]);
  await inbound.recordInboundMessage({ tenantId: TENANT, ...message, providerMessageId: 'wamid.NM2' });
  assert.equal((await pool.query('SELECT name FROM leads WHERE tenant_id=? AND id=?', [TENANT, wa.senderId]))[0][0].name, 'نهى حسن');
});

test('the list is narrowed to one agent\'s conversations by a supervisor, and a rep cannot widen hers', { skip }, async () => {
  const b = await threadOf('IGSID-1');
  await pool.query("UPDATE inbox_threads SET assigned_staff_id='nm-rep' WHERE tenant_id=?", [TENANT]);
  await pool.query('UPDATE inbox_threads SET assigned_staff_id=? WHERE id=?', ['nm-rep-2', b.id]);
  const one = async staff => (await call(inboxRouter, 'get', '/api/admin/team-inbox/threads', { query: { view: 'all', staff } })).body.threads.map(t => t.contact_key);
  assert.deepEqual(await one('nm-rep-2'), ['IGSID-1']);
  assert.ok(!(await one('nm-rep')).includes('IGSID-1') && (await one('nm-rep')).includes('PSID-1'));
  const hers = await call(inboxRouter, 'get', '/api/admin/team-inbox/threads', { staffId: 'nm-rep', role: 'sales', query: { view: 'mine', staff: 'nm-rep-2' } });
  assert.ok(!hers.body.threads.some(t => t.contact_key === 'IGSID-1'), 'her own list, whoever she asks for');
});

test('a reply goes as RESPONSE inside 24 hours, as HUMAN_AGENT up to 7 days, and is refused after; Meta\'s refusal is told in Arabic', { skip }, async () => {
  const row = await threadOf('PSID-1');
  const sendBodies = () => graph.filter(item => /\/me\/messages\?/.test(item.url)).map(item => item.body);

  graph.length = 0;
  await pool.query('UPDATE inbox_threads SET last_inbound_at=? WHERE id=?', [hoursAgo(2), row.id]);
  let reply = await call(inboxRouter, 'post', '/api/admin/team-inbox/threads/:id/reply', { params: { id: row.id }, body: { text: 'أهلاً بيكي' } });
  assert.equal(reply.statusCode, 200, JSON.stringify(reply.body));
  assert.deepEqual(sendBodies()[0].messaging_type, 'RESPONSE');
  assert.equal(sendBodies()[0].tag, undefined);
  assert.equal(sendBodies()[0].recipient.id, 'PSID-1', 'the customer\'s own page-scoped id');
  assert.match(graph.find(item => /\/me\/messages\?/.test(item.url)).url, /access_token=page-token/);

  graph.length = 0;
  await pool.query('UPDATE inbox_threads SET last_inbound_at=? WHERE id=?', [hoursAgo(50), row.id]);
  const shown = await call(inboxRouter, 'get', '/api/admin/team-inbox/threads/:id', { params: { id: row.id } });
  assert.equal(shown.body.thread.replyMode, 'human_agent');
  assert.equal(shown.body.thread.windowOpen, false);
  reply = await call(inboxRouter, 'post', '/api/admin/team-inbox/threads/:id/reply', { params: { id: row.id }, body: { text: 'بعد يومين' } });
  assert.equal(reply.statusCode, 200, JSON.stringify(reply.body));
  assert.deepEqual([sendBodies()[0].messaging_type, sendBodies()[0].tag], ['MESSAGE_TAG', 'HUMAN_AGENT']);

  // Meta refuses the tag (the app has no Human Agent feature): the rep is told what it is, with Meta's words.
  sendAnswer = { ok: false, status: 400, json: async () => ({ error: { code: 10, message: '(#10) Application does not have permission for this action' } }) };
  reply = await call(inboxRouter, 'post', '/api/admin/team-inbox/threads/:id/reply', { params: { id: row.id }, body: { text: 'تاني' } });
  sendAnswer = null;
  assert.equal(reply.statusCode, 502);
  assert.match(reply.body.error, /Human Agent/);
  assert.match(reply.body.error, /Application does not have permission/);

  await pool.query('UPDATE inbox_threads SET last_inbound_at=? WHERE id=?', [hoursAgo(24 * 8), row.id]);
  assert.equal((await call(inboxRouter, 'get', '/api/admin/team-inbox/threads/:id', { params: { id: row.id } })).body.thread.replyMode, 'closed');
  reply = await call(inboxRouter, 'post', '/api/admin/team-inbox/threads/:id/reply', { params: { id: row.id }, body: { text: 'متأخر' } });
  assert.equal(reply.statusCode, 409);
  assert.equal(reply.body.code, 'WINDOW_CLOSED');
  assert.match(reply.body.error, /7 أيام/);

  // Instagram goes the same way, to its own id.
  const ig = await threadOf('IGSID-1');
  await pool.query('UPDATE inbox_threads SET last_inbound_at=? WHERE id=?', [hoursAgo(30), ig.id]);
  graph.length = 0;
  reply = await call(inboxRouter, 'post', '/api/admin/team-inbox/threads/:id/reply', { params: { id: ig.id }, body: { text: 'هاي' } });
  assert.equal(reply.statusCode, 200, JSON.stringify(reply.body));
  assert.equal(sendBodies()[0].recipient.id, 'IGSID-1');
  assert.equal(sendBodies()[0].tag, 'HUMAN_AGENT');
});

test('WhatsApp after 24 hours says «template», and the screen lists approved templates instead of locking', { skip }, async () => {
  const wa = (await pool.query("SELECT * FROM inbox_threads WHERE tenant_id=? AND platform='whatsapp' LIMIT 1", [TENANT]))[0][0];
  await pool.query('UPDATE inbox_threads SET last_inbound_at=? WHERE id=?', [hoursAgo(40), wa.id]);
  const shown = await call(inboxRouter, 'get', '/api/admin/team-inbox/threads/:id', { params: { id: wa.id } });
  assert.equal(shown.body.thread.replyMode, 'template');
  const refused = await call(inboxRouter, 'post', '/api/admin/team-inbox/threads/:id/reply', { params: { id: wa.id }, body: { text: 'نص' } });
  assert.equal(refused.statusCode, 409);
  assert.match(refused.body.error, /قالب/);
});

test('«عملاء السوشيال»: the contacts are listed outside every pool; adding one makes it a lead of «محلي جديد», once, never on a held number', { skip }, async () => {
  const { leadPoolFilter } = require('../../lib/leadPoolFilter');
  const list = await call(socialRouter, 'get', '/api/admin/social-contacts', {});
  assert.equal(list.statusCode, 200, JSON.stringify(list.body));
  const names = list.body.contacts.map(c => c.name);
  assert.ok(names.includes('هبة علي') && names.includes('@heba.ali') && names.includes('نهى حسن'), names.join('|'));
  const heba = list.body.contacts.find(c => c.name === 'هبة علي');
  assert.equal(heba.channel, 'messenger');
  assert.ok(heba.lastMessage && heba.threadId && heba.assignedTo, 'last message, the conversation to open, and the rep');
  assert.equal((await call(socialRouter, 'get', '/api/admin/social-contacts', { query: { platform: 'instagram' } })).body.contacts.length, 1);

  // In no pool: not «محلي جديد», not the archive, not the hidden ones.
  const filter = leadPoolFilter('localNew');
  const [pooled] = await pool.query(`SELECT l.id FROM leads l WHERE l.tenant_id=?${filter.sql}`, [TENANT, ...filter.params]);
  assert.equal(pooled.length, 0, 'a social contact is not in a pool');

  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, is_active, created_at) VALUES ('nm-client', ?, 'عميلة قديمة', '01012340555', 1, NOW())", [TENANT]);
  await pool.query("INSERT INTO leads (id, tenant_id, name, phone, source, status, hidden, created_at) VALUES ('nm-held', ?, 'ليد قديم', '01012340666', 'فيسبوك', 'new', 0, NOW())", [TENANT]);
  const add = body => call(socialRouter, 'post', '/api/admin/social-contacts/:id/add', { staffId: 'nm-rep', role: 'sales', params: { id: heba.id }, body });
  assert.equal((await add({ phone: '', name: 'هبة', courseId: 'nm-course' })).statusCode, 400);
  assert.equal((await add({ phone: '0102', name: 'هبة', courseId: 'nm-course' })).statusCode, 400, 'a number that is not a number');
  assert.equal((await add({ phone: '01012340555', name: 'هبة', courseId: 'nm-course' })).body.code, 'PHONE_IN_USE', 'a client holds it');
  const heldLead = await add({ phone: '+20 101 234 0666', name: 'هبة', courseId: 'nm-course' });
  assert.equal(heldLead.statusCode, 409);
  assert.equal(heldLead.body.existingId, 'nm-held', 'another lead holds it, in any spelling');
  assert.equal((await add({ phone: '01012340777', name: 'هبة', courseId: 'no-such-course' })).statusCode, 404);

  // 30 Nov 2026: a rep of the inbox adds from «العملاء المحتملين» the contacts whose conversation is hers, and neither sees nor adds a colleague's.
  const [[handed]] = await pool.query('SELECT assigned_staff_id FROM inbox_threads WHERE tenant_id=? AND lead_id=?', [TENANT, heba.id]);
  const other = handed.assigned_staff_id === 'nm-rep' ? 'nm-rep-2' : 'nm-rep';
  const theirs = async staffId => (await call(socialRouter, 'get', '/api/admin/social-contacts', { staffId, role: 'sales' })).body.contacts.map(c => c.id);
  assert.ok((await theirs(handed.assigned_staff_id)).includes(heba.id));
  assert.ok(!(await theirs(other)).includes(heba.id));
  const notHers = await call(socialRouter, 'post', '/api/admin/social-contacts/:id/add', { staffId: other, role: 'sales', params: { id: heba.id }, body: { phone: '01012340777', name: 'هبة', courseId: 'nm-course' } });
  assert.equal(notHers.statusCode, 404);

  const done = await add({ phone: '01012340777', name: 'هبة علي أحمد', courseId: 'nm-course' });
  assert.equal(done.statusCode, 200, JSON.stringify(done.body));
  const [[lead]] = await pool.query(
    'SELECT name, phone, hidden, source, client_type, assigned_sales_id, interested_course_ids_json, status FROM leads WHERE tenant_id=? AND id=?', [TENANT, heba.id]);
  assert.equal(lead.name, 'هبة علي أحمد');
  assert.equal(lead.hidden, 0);
  assert.equal(lead.source, 'messenger_inbound', 'the channel he wrote on');
  assert.equal(lead.client_type, 'LEAD_LOCAL_NEW');
  assert.equal(lead.assigned_sales_id, 'nm-rep');
  assert.deepEqual(JSON.parse(lead.interested_course_ids_json), ['nm-course']);
  assert.equal((await threadOf('PSID-1')).lead_id, heba.id, 'still on the conversation he started');
  assert.equal((await threadOf('PSID-1')).contact_name, 'هبة علي أحمد');

  assert.equal((await add({ phone: '01012340888', name: 'تاني', courseId: 'nm-course' })).body.code, 'ALREADY_ADDED', 'never twice');
  const after = await call(socialRouter, 'get', '/api/admin/social-contacts', {});
  assert.ok(!after.body.contacts.some(c => c.id === heba.id), 'no longer waiting in the tab');
  const added = await call(socialRouter, 'get', '/api/admin/social-contacts', { query: { added: 'yes' } });
  assert.deepEqual(added.body.contacts.map(c => c.id), [heba.id]);
});
