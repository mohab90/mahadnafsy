'use strict';
/**
 * The tickets list answered `LIMIT 500` with every column and the screens counted from what they got: with 2,012 tickets the support
 * figures undercounted and no screen could reach the rest. Both lists (GET /api/admin/tickets and the inbox's GET /api/admin/cs/inbox) now
 * page, filter and COUNT in SQL over every ticket the caller may see. This seeds 660 tickets (more than 500) and proves, per role, that
 * the counts equal the real totals, that paging returns every ticket exactly once, that a role sees what it saw before, and that the filters match.
 * Real MariaDB, the route handlers called directly. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const TENANT = 'tenant-b1-lists-it';
const COUNT = 660;
let pool; let support;

const STAFF = {
  support: { id: 'st-b1-sup', role: 'support', name: 'دعم', permissions_json: '["manage_inbox"]' },
  sales: { id: 'st-b1-sal', role: 'sales', name: 'مبيعات', permissions_json: '["manage_inbox"]' },
  collection: { id: 'st-b1-col', role: 'collection', name: 'تحصيل', permissions_json: '["manage_inbox"]' },
  admin: { id: 'st-b1-adm', role: 'admin', name: 'مدير', permissions_json: '["manage_inbox"]' },
};
// Which department's categories each role owns (lib/ticketRouting.js), written out here so the expectation does not come from the code under test.
const OWN_CATEGORIES = { support: ['technical', 'general'], sales: ['sales_inquiry'], collection: ['billing'], admin: [] };
const DEPARTMENT_OF_ROLE = { support: 'support', sales: 'sales', collection: 'collection' };
const DEPARTMENTS = ['support', 'sales', 'collection', null, 'accounting', 'management'];
const STATUSES = ['open', 'open', 'in_progress', 'resolved', 'closed'];
const CATEGORIES = ['technical', 'billing', 'sales_inquiry', 'complaint', 'general'];
const PRIORITIES = ['low', 'medium', 'high', 'urgent'];
const DAY = 86400000;
const NOW = Date.now();
const sql = date => new Date(date).toISOString().slice(0, 19).replace('T', ' ');

const seed = Array.from({ length: COUNT }, (_, i) => ({
  id: `b1-tk-${String(i).padStart(4, '0')}`,
  department: DEPARTMENTS[i % 6],
  status: STATUSES[i % 5],
  category: CATEGORIES[Math.floor(i / 5) % 5],
  priority: PRIORITIES[i % 4],
  channel: i % 4 === 0 ? 'internal' : 'web',
  createdBy: i % 4 === 0 ? (i % 8 === 0 ? STAFF.sales.id : STAFF.admin.id) : null,
  assignedTo: i % 9 === 0 ? STAFF.support.id : i % 11 === 0 ? STAFF.sales.id : null,
  escalated: i % 13 === 0,
  dueAt: sql(NOW + (i % 2 ? -DAY : DAY)),
  answered: i % 10 === 0,
  createdAt: sql(NOW - i * 60000 - 3 * 3600000),
  subject: `تذكرة ${i} ${i % 50 === 0 ? 'كلمةنادرة' : 'عادية'}`,
}));
const isActive = t => ['open', 'in_progress'].includes(t.status);
const isOverdue = t => isActive(t) && !t.answered && new Date(`${t.dueAt}Z`).getTime() < Date.now();
const isStaffKind = t => !!t.createdBy || ['internal', 'phone'].includes(t.channel);
/** What a role may see: the same rule the route applies (its department, its own, the ones it opened, unrouted for support, escalated in its categories). */
function visibleTo(role) {
  if (role === 'admin') return seed;
  const me = STAFF[role].id;
  return seed.filter(t => t.department === DEPARTMENT_OF_ROLE[role] || t.assignedTo === me || t.createdBy === me
    || (role === 'support' && t.department === null) || (t.escalated && OWN_CATEGORIES[role].includes(t.category)));
}
const idsOf = rows => rows.map(r => r.id).sort();

const handler = (path, method) => support.stack.find(item => item.route?.path === path && item.route.methods[method]).route.stack.at(-1).handle;
async function call(path, role, query = {}) {
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; } };
  await handler(path, 'get')({
    query, params: {}, body: {}, tenantId: TENANT, headers: {}, ip: '127.0.0.1', get: () => undefined,
    user: { uid: STAFF[role].id, email: `${STAFF[role].id}@example.test` },
    staffRecord: { ...STAFF[role], tenant_id: TENANT },
  }, res);
  return res;
}
const list = (role, query) => call('/api/admin/tickets', role, query);
const inbox = (role, query) => call('/api/admin/cs/inbox', role, query);
/** Every page of a list, until the server says it has no more. */
async function allPages(fetchPage, pick, pageSize = 100) {
  const rows = [];
  let pages = 0;
  for (let offset = 0; ; offset += pageSize) {
    const res = await fetchPage({ limit: String(pageSize), offset: String(offset) });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const page = pick(res.body);
    assert.ok(page.length <= 100, 'a page is never more than 100');
    rows.push(...page);
    pages += 1;
    if (!page.length || offset + pageSize >= res.body.total) break;
    assert.ok(pages < 50, 'paging does not end');
  }
  return rows;
}

async function clean() {
  for (const table of ['support_tickets', 'contact_messages', 'staff']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [TENANT]).catch(() => {});
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await clean();
  support = require('../../routes/support');
  let n = 0;
  for (const s of Object.values(STAFF)) {
    await pool.query(
      `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at, permissions_json) VALUES (?, ?, ?, ?, ?, ?, 1, '2025-01-01', ?)`,
      [s.id, TENANT, s.name, `${s.id}@example.test`, `1018000000${n++}`, s.role, s.permissions_json]);
  }
  for (let from = 0; from < seed.length; from += 200) {
    const part = seed.slice(from, from + 200);
    await pool.query(
      `INSERT INTO support_tickets (id, tenant_id, ticket_code, subject, body, status, priority, category, department, channel, assigned_to, created_by_id,
                                    escalated_at, sla_due_at, first_response_at, created_at, subscriber_name) VALUES ?`,
      [part.map(t => [t.id, TENANT, t.id.toUpperCase(), t.subject, 'نص طويل '.repeat(20), t.status, t.priority, t.category, t.department, t.channel, t.assignedTo, t.createdBy,
        t.escalated ? sql(NOW) : null, t.dueAt, t.answered ? sql(NOW) : null, t.createdAt, 'عميل ب'])]);
  }
  // 130 messages from the site: 100 waiting (half of them a day old), 30 answered.
  const contacts = Array.from({ length: 130 }, (_, i) => [`b1-cm-${i}`, TENANT, 'زائر', '01000000000', 'technical', 'مشكلة', i < 100 ? (i % 2 ? 'READ' : 'NEW') : 'REPLIED',
    sql(NOW - (i % 4 < 2 ? 2 * DAY : 3600000) - i * 1000), 'medium']);
  await pool.query('INSERT INTO contact_messages (id, tenant_id, name, phone, subject, message, status, created_at, priority) VALUES ?', [contacts]);
});
after(async () => {
  if (!ENABLED) return;
  await clean();
  await pool.end();
});

test('the list is paged: every ticket a role may see comes exactly once, and no page is longer than 100', { skip }, async () => {
  for (const role of Object.keys(STAFF)) {
    const expected = visibleTo(role);
    const rows = await allPages(query => list(role, query), body => body.tickets);
    assert.equal(rows.length, expected.length, role);
    assert.equal(new Set(rows.map(r => r.id)).size, rows.length, `${role}: a ticket came twice`);
    assert.deepEqual(idsOf(rows), idsOf(expected), role);
  }
  assert.ok(visibleTo('admin').length > 500, 'the seed is bigger than the old cap');
  const huge = await list('admin', { limit: '5000' });
  assert.equal(huge.body.tickets.length, 100, 'a bigger page than 100 is cut to 100');
  assert.equal(huge.body.total, COUNT);
});

test('each role sees what it saw before: its own department, what it holds or opened, unrouted for support, escalated in its categories', { skip }, async () => {
  for (const role of ['support', 'sales', 'collection']) {
    const res = await list(role, { limit: '100' });
    assert.equal(res.body.total, visibleTo(role).length, role);
  }
  const sales = await allPages(query => list('sales', query), body => body.tickets);
  const reachable = new Set(seed.filter(t => t.assignedTo === STAFF.sales.id || t.createdBy === STAFF.sales.id || (t.escalated && t.category === 'sales_inquiry')).map(t => t.id));
  assert.ok(sales.filter(r => r.department === null).every(r => reachable.has(r.id)), 'sales never saw the unrouted ones, except those it holds, opened or had escalated');
});

test('the counts are the real totals over everything the role may see, whatever page or filter was asked for', { skip }, async () => {
  for (const role of Object.keys(STAFF)) {
    const mine = visibleTo(role);
    const want = {
      all: mine.length,
      byStatus: Object.fromEntries(STATUSES.filter((s, i, a) => a.indexOf(s) === i).map(s => [s, mine.filter(t => t.status === s).length])),
      byKind: { client: mine.filter(t => !isStaffKind(t)).length, staff: mine.filter(isStaffKind).length },
      mine: mine.filter(t => t.assignedTo === STAFF[role].id).length,
      overdue: mine.filter(isOverdue).length,
    };
    for (const query of [{}, { limit: '10', offset: '30' }, { status: 'closed', kind: 'staff', q: 'كلمةنادرة' }]) {
      const { counts } = (await list(role, query)).body;
      assert.equal(counts.all, want.all, `${role} all ${JSON.stringify(query)}`);
      assert.deepEqual(counts.byKind, want.byKind, role);
      assert.equal(counts.mine, want.mine, role);
      assert.equal(counts.overdue, want.overdue, role);
      for (const [status, n] of Object.entries(want.byStatus)) assert.equal(counts.byStatus[status] || 0, n, `${role} ${status}`);
    }
  }
});

test('the filters are applied in SQL and the total follows them', { skip }, async () => {
  const mine = visibleTo('support');
  const check = async (query, predicate, label) => {
    const rows = await allPages(page => list('support', { ...query, ...page }), body => body.tickets);
    const want = mine.filter(predicate);
    assert.equal(rows.length, want.length, label);
    assert.deepEqual(idsOf(rows), idsOf(want), label);
    assert.equal((await list('support', query)).body.total, want.length, `${label}: total`);
  };
  await check({ status: 'open' }, t => t.status === 'open', 'status open');
  await check({ status: 'closed' }, t => t.status === 'closed', 'status closed');
  await check({ status: 'active' }, isActive, 'status active');
  await check({ kind: 'staff' }, isStaffKind, 'internal cases');
  await check({ kind: 'client' }, t => !isStaffKind(t), 'clients\' problems');
  await check({ assignee: 'mine' }, t => t.assignedTo === STAFF.support.id, 'assigned to me');
  await check({ assignee: 'none' }, t => !t.assignedTo, 'no assignee');
  await check({ category: 'technical' }, t => t.category === 'technical', 'category');
  await check({ priority: 'urgent' }, t => t.priority === 'urgent', 'priority');
  await check({ q: 'كلمةنادرة' }, t => t.subject.includes('كلمةنادرة'), 'search');
  await check({ status: 'open', kind: 'client', priority: 'high' }, t => t.status === 'open' && !isStaffKind(t) && t.priority === 'high', 'three together');
  const since = sql(NOW - 100 * 60000 - 3 * 3600000).slice(0, 10);
  await check({ since, until: since }, t => t.createdAt.slice(0, 10) === since, 'one day');
  assert.equal((await list('support', { status: 'nonsense' })).statusCode, 400, 'an unknown status is refused, not answered with nothing');
});

test('the list carries the columns a screen shows and not the whole row', { skip }, async () => {
  const { tickets } = (await list('admin', { limit: '3' })).body;
  for (const row of tickets) {
    for (const hidden of ['body', 'description', 'csat_token_hash', 'tags_json', 'csat_comment']) assert.ok(!(hidden in row), `${hidden} must not be sent`);
    for (const shown of ['id', 'subject', 'status', 'priority', 'category', 'department', 'created_at', 'assignee_name', 'reply_count', 'sla', 'origin']) assert.ok(shown in row, shown);
  }
});

test('the inbox counts what is waiting, overdue and under follow-up over every ticket, not the page it holds', { skip }, async () => {
  for (const role of ['support', 'admin']) {
    const mine = visibleTo(role).filter(t => role !== 'admin' || ['support', 'management'].includes(t.department) || t.escalated || t.channel === 'web');
    const active = mine.filter(isActive);
    const contactsWaiting = 100;
    const contactsOverdue = Array.from({ length: 100 }, (_, i) => i).filter(i => i % 4 < 2).length;
    const res = await inbox(role, { limit: '10' });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(res.body.counts.waiting, active.length + contactsWaiting, `${role} waiting`);
    assert.equal(res.body.counts.pending, active.filter(t => t.status === 'in_progress').length + 50, `${role} under follow-up`);
    assert.equal(res.body.counts.overdue, active.filter(isOverdue).length + contactsOverdue, `${role} overdue`);
    assert.equal(res.body.total, active.length, `${role} total`);
    assert.equal(res.body.tickets.length, 10);
    assert.equal(res.body.contactsTotal, 100);
    assert.equal(res.body.contacts.length, 100, 'the messages list is the first page only');
    assert.deepEqual(res.body.websiteMessages, { active: 100, archived: 30 }, 'the kind switch\'s figure is counted, not the length of the list');
    const messagesOnly = await inbox(role, { source: 'contact', limit: '10' });
    assert.deepEqual([messagesOnly.body.tickets.length, messagesOnly.body.total, messagesOnly.body.contacts.length], [0, 0, 100], `${role} only the site's messages`);
    const ticketsOnly = await inbox(role, { source: 'ticket', limit: '10' });
    assert.deepEqual([ticketsOnly.body.contacts.length, ticketsOnly.body.total], [0, active.length], `${role} only tickets`);
    const late = await inbox(role, { view: 'overdue' });
    assert.equal(late.body.contactsTotal, contactsOverdue, `${role} the late tile lists the old messages`);
    assert.equal(res.body.archiveCount, mine.length - active.length, `${role} archive`);
  }
});

test('the inbox pages its work in hand and its archive without losing or repeating a ticket, and its filters are the server\'s', { skip }, async () => {
  const mine = visibleTo('support');
  const active = mine.filter(isActive);
  const rows = await allPages(page => inbox('support', page), body => body.tickets);
  assert.deepEqual(idsOf(rows), idsOf(active));
  assert.equal(new Set(rows.map(r => r.id)).size, rows.length);
  const oldestFirst = rows.map(r => r.created_at.getTime());
  assert.deepEqual(oldestFirst, [...oldestFirst].sort((a, b) => a - b), 'the longest-waiting comes first');
  const archive = await allPages(page => inbox('support', { archive: '1', ...page }), body => body.tickets);
  assert.deepEqual(idsOf(archive), idsOf(mine.filter(t => !isActive(t))));
  const only = async (query, predicate) => {
    const got = await allPages(page => inbox('support', { ...query, ...page }), body => body.tickets);
    assert.deepEqual(idsOf(got), idsOf(active.filter(predicate)), JSON.stringify(query));
  };
  await only({ view: 'overdue' }, isOverdue);
  await only({ view: 'pending' }, t => t.status === 'in_progress');
  await only({ category: 'technical' }, t => t.category === 'technical');
  await only({ priority: 'urgent' }, t => t.priority === 'urgent');
  await only({ assignee: 'mine' }, t => t.assignedTo === STAFF.support.id);
  await only({ assignee: 'none' }, t => !t.assignedTo);
  await only({ q: 'كلمةنادرة' }, t => t.subject.includes('كلمةنادرة'));
  await only({ origin: 'staff' }, isStaffKind);
  const options = (await inbox('support', {})).body.filterOptions;
  assert.deepEqual(options.categories.slice().sort(), [...new Set(active.map(t => t.category))].sort());
  assert.deepEqual(options.owners.map(o => o.id).sort(), [...new Set(active.map(t => t.assignedTo).filter(Boolean))].sort(), 'the owners are the staff who hold a ticket in view');
});

test('a ticket the role may not see is not counted, listed or reachable by a filter', { skip }, async () => {
  const hidden = seed.filter(t => !visibleTo('sales').includes(t));
  assert.ok(hidden.length > 400);
  const everything = await allPages(page => list('sales', { q: 'تذكرة', ...page }), body => body.tickets);
  assert.ok(everything.every(r => !hidden.some(h => h.id === r.id)));
  assert.equal((await inbox('sales', {})).body.total, visibleTo('sales').filter(isActive).length);
});
