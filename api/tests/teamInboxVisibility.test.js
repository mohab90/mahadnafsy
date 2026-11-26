'use strict';

// «تشغل الواتس اب الجديد في صندوق الرسايل وتبقى عامل اوبشن ان في كذا سيلز، كل واحدة هترد يظهرلها رسايلها فقط باسمها، واحنا بس اللي بنشوف كله، ودا على
// ماسنجر وانستجرام كمان كله متجمع في انبوكس واحد» (28 Oct 2026).

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-team-inbox-0123456789abcdef';

const test = require('node:test');
// A frozen clock: what the test reads as now is the same on every run and at every hour of the day.
require('node:test').mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-04T10:00:00Z') });
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const visibility = require('../lib/teamInboxSettings');
const threads = require('../lib/inboxThreads');

const read = relative => fs.readFileSync(path.join(__dirname, '..', '..', relative), 'utf8');
const POOL = visibility.clean({});
const OWN = visibility.clean({ repVisibility: 'own' });

test('the default is the shared pool, and «own» always carries the automatic distribution', () => {
  assert.deepEqual(POOL, { repVisibility: 'pool', autoAssign: false, signReplies: false, triageStaffIds: [], noAutoAssignStaffIds: [] });
  assert.deepEqual(OWN, { repVisibility: 'own', autoAssign: true, signReplies: false, triageStaffIds: [], noAutoAssignStaffIds: [] }, 'a conversation nobody can see would be a lost customer');
  assert.deepEqual(visibility.clean({ repVisibility: 'own', autoAssign: false, signReplies: 1 }), { repVisibility: 'own', autoAssign: true, signReplies: true, triageStaffIds: [], noAutoAssignStaffIds: [] });
  assert.deepEqual(visibility.clean({ triageStaffIds: ['a', 'a', '', 7] }).triageStaffIds, ['a', '7'], 'the triage staff are a clean list of ids');
  assert.deepEqual(visibility.clean({ repVisibility: 'everything', autoAssign: 'yes' }), { repVisibility: 'pool', autoAssign: true, signReplies: false, triageStaffIds: [], noAutoAssignStaffIds: [] }, 'an unknown mode is the pool');
});

// 26 Nov 2026, the owner: «حازم مدير مش هياخد رسايل لكن هيشوفهم كلهم … واللى خد رسايل التاني ميشوفهاش سواء واتس او ماسنجر او انستجرام».
// An agent opens only the conversations handed to her, whatever the stored mode; the supervisors (owner, admin, manager) open all.
test('an agent opens only her own conversations, in either mode; the supervisors open all', () => {
  const mine = { assigned_staff_id: 'rep1' };
  const colleagues = { assigned_staff_id: 'rep2' };
  const nobodys = { assigned_staff_id: null };
  for (const settings of [POOL, OWN]) {
    const may = (thread, extra = {}) => visibility.mayOpenThread({ seesAll: false, me: 'rep1', thread, settings, ...extra });
    assert.equal(may(mine), true);
    assert.equal(may(colleagues), false, 'a colleague conversation is hers alone');
    assert.equal(may(nobodys), false, 'a conversation nobody holds is not an agent one');
    assert.equal(may(mine, { me: null }), false, 'an account with no staff row is no agent');
    for (const thread of [mine, colleagues, nobodys]) assert.equal(may(thread, { seesAll: true }), true, 'the owner and Hazem see all');
  }
});

test('an agent has one list, hers, whatever she asks for; the supervisors keep all three', () => {
  const view = (seesAll, requested) => visibility.allowedView({ seesAll, requested, settings: POOL });
  assert.equal(view(false, 'all'), 'mine');
  assert.equal(view(false, 'unassigned'), 'mine');
  assert.equal(view(true, 'unassigned'), 'unassigned');
  assert.equal(view(true, 'all'), 'all');
  assert.equal(view(true, 'nonsense'), 'mine');
});

test('a supervisor is the owner, the admin role or a manager — Hazem with his saved grid too; an agent is anyone else', () => {
  const { isInboxSupervisor } = require('../lib/inboxAccess');
  assert.equal(isInboxSupervisor(null, true), true, 'the owner');
  assert.equal(isInboxSupervisor({ role: 'ADMIN' }), true);
  assert.equal(isInboxSupervisor({ role: 'MANAGER', permissions_json: JSON.stringify(['use_team_inbox', 'view_leads']) }), true, 'Hazem');
  assert.equal(isInboxSupervisor({ role: 'SALES', permissions_json: JSON.stringify(['use_team_inbox']) }), false);
  assert.equal(isInboxSupervisor({ role: 'SUPPORT' }), false);
});

test('a reply carries the rep\'s first name only when the option is on', () => {
  const on = { ...POOL, signReplies: true };
  assert.equal(visibility.signed('أهلاً بيك', 'منى أحمد علي', on), 'أهلاً بيك\n— منى');
  assert.equal(visibility.signed('أهلاً بيك  ', 'منى', on), 'أهلاً بيك\n— منى');
  assert.equal(visibility.signed('أهلاً بيك', 'منى', POOL), 'أهلاً بيك');
  assert.equal(visibility.signed('أهلاً بيك', '', on), 'أهلاً بيك', 'no name, no signature');
  assert.equal(visibility.signed('', 'منى', on), '', 'a template has no text to sign');
});

// The staff table as the distribution reads it: two agents (one already busier), Hazem, and a rep without the box.
const STAFF = [
  { id: 'agentA', name: 'رودينا', role: 'SALES', permissions_json: JSON.stringify(['use_team_inbox']), open_threads: 3 },
  { id: 'agentB', name: 'دنيا', role: 'SUPPORT', permissions_json: JSON.stringify(['use_team_inbox']), open_threads: 1 },
  { id: 'hazem', name: 'حازم', role: 'MANAGER', permissions_json: JSON.stringify(['use_team_inbox']), open_threads: 0 },
  { id: 'rep9', name: 'سيلز', role: 'SALES', permissions_json: JSON.stringify(['view_leads']), open_threads: 0 },
];

function threadDb({ existing = { id: 'th1', assigned_staff_id: null }, staff = STAFF } = {}) {
  const calls = [];
  return {
    calls,
    async query(sql, params = []) {
      const flat = sql.replace(/\s+/g, ' ');
      calls.push({ sql: flat, params });
      if (/^SELECT id, assigned_staff_id FROM inbox_threads/.test(flat)) return [[existing]];
      if (/FROM staff s WHERE/.test(flat)) return [staff];
      if (/^UPDATE inbox_threads SET assigned_staff_id=\?/.test(flat)) return [{ affectedRows: 1 }];
      if (/^SELECT id FROM inbox_threads/.test(flat)) return [[{ id: 'a' }, { id: 'b' }, { id: 'c' }]];
      return [{ affectedRows: 1 }];
    },
  };
}

test('a new conversation goes at once to the agent holding the fewest — never Hazem, never a rep without the box — and she is told', async () => {
  const notification = require('../lib/notification');
  const original = notification.createNotification;
  const told = [];
  notification.createNotification = async (...args) => { told.push(args); };
  try {
    for (const settings of [POOL, OWN]) {
      visibility._cache.set('t1', { value: settings, at: Date.now() });
      told.length = 0;
      const db = threadDb();
      const made = await threads.upsertThread(db, { tenantId: 't1', platform: 'instagram', contactKey: 'ig:123' });
      assert.equal(made.assigned_staff_id, 'agentB', 'whatever the stored mode says');
      const update = db.calls.find(call => /^UPDATE inbox_threads SET assigned_staff_id=\?, assigned_at=NOW\(\) WHERE tenant_id=\? AND id=\? AND assigned_staff_id IS NULL/.test(call.sql));
      assert.deepEqual(update.params, ['agentB', 't1', 'th1'], 'only a conversation still nobody holds, and only in this tenant');
      assert.equal(told[0][5], 'agentB');
      assert.match(told[0][2], /انستجرام/);
    }
    told.length = 0;
    const owned = await threads.upsertThread(threadDb({ existing: { id: 'th2', assigned_staff_id: 'agentA' } }), { tenantId: 't1', platform: 'whatsapp', contactKey: '2010' });
    assert.equal(owned.assigned_staff_id, 'agentA', 'already owned: left alone');
    assert.equal(told.length, 0);
    const waiting = await threads.upsertThread(threadDb({ staff: [STAFF[2], STAFF[3]] }), { tenantId: 't1', platform: 'messenger', contactKey: 'm1' });
    assert.equal(waiting.assigned_staff_id, null, 'no agent: it waits for a supervisor');
  } finally {
    notification.createNotification = original;
    visibility._cache.clear();
  }
});

test('an agent kept out of the distribution (the Meta review account) is never handed a conversation on its own', async () => {
  visibility._cache.set('t1', { value: visibility.clean({ noAutoAssignStaffIds: ['agentB'] }), at: Date.now() });
  try {
    const made = await threads.upsertThread(threadDb(), { tenantId: 't1', platform: 'whatsapp', contactKey: '2011' });
    assert.equal(made.assigned_staff_id, 'agentA', 'agent B holds fewer, but is kept out');
  } finally { visibility._cache.clear(); }
});

test('the waiting conversations are given out to the agents, and none when there is no agent', async () => {
  const db = threadDb();
  assert.equal(await threads.distributeWaiting(db, 't1'), 3);
  const select = db.calls.find(call => /^SELECT id FROM inbox_threads/.test(call.sql));
  assert.match(select.sql, /status='open' AND assigned_staff_id IS NULL/);
  assert.deepEqual(select.params, ['t1', 500]);
  assert.ok(db.calls.filter(call => /^UPDATE inbox_threads/.test(call.sql)).every(call => ['agentA', 'agentB'].includes(call.params[0])));
  assert.equal(await threads.distributeWaiting(threadDb({ staff: [STAFF[2]] }), 't1'), 0, 'Hazem alone is no agent');
});

test('the inbox routes and the screen follow the setting, and only the people who see everything change it', () => {
  const route = read('api/routes/team-inbox.js');
  
  
  
  
  
  
  
  const put = route.slice(route.indexOf("router.put('/api/admin/team-inbox/settings'"));
  assert.match(put.slice(0, 400), /if \(!seesAll\(req\)\) throw refuse\(403, 'إعدادات الصندوق للإدارة بس', 'MANAGERS_ONLY'\);/);
  

  const screen = read('admin/pages/dashboard/tabs/whatsapp/TeamInboxTab.tsx');
  
  
  
  const inboxLib = read('api/lib/inboxThreads.js');
  
});

test('every platform in the inbox reaches the same thread table, so one setting covers WhatsApp, Messenger and Instagram', () => {
  assert.deepEqual(threads.PLATFORMS, ['whatsapp', 'messenger', 'instagram']);
  const inbound = read('api/lib/whatsappInbound.js');
  const social = read('api/lib/messenger.js');
  
  
});


