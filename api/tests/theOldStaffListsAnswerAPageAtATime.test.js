'use strict';
// 6 Dec 2026 review (S7/P7): /api/staff/leads answered up to 20,000 leads with their phones, /api/staff/my-daqqi-clients every client of the branch — the whole
// book in a few calls, from screens that no longer read them. Each answers a page now: at most 500, whatever is asked.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { install, run } = require('./_routeHarness');

process.env.ADMIN_EMAILS = 'owner@unit.test';
const h = install();
const router = require('../routes/admin/stafflists');
after(() => setTimeout(() => process.exit(), 300).unref());

test('the leads list and the branch clients list answer at most 500 rows, whatever is asked', async () => {
  h.state.answer = () => [];
  await run(router, 'GET', '/api/staff/leads', { as: 'owner', query: { limit: '20000' }, harness: h });
  const leads = h.calls.find(c => /FROM leads WHERE tenant_id = \?/.test(c.sql) && /LIMIT \? OFFSET \?/.test(c.sql));
  assert.ok(leads, 'the leads query ran');
  assert.equal(leads.params.at(-2), 500);
  h.calls.length = 0;
  await run(router, 'GET', '/api/staff/my-daqqi-clients', { as: 'owner', query: { limit: '5000' }, harness: h });
  const clients = h.calls.find(c => /FROM subscribers s/.test(c.sql) && /s\.branch = \?/.test(c.sql));
  assert.ok(clients, 'the branch clients query ran');
  assert.match(clients.sql, /LIMIT \? OFFSET \?/);
  assert.equal(clients.params.at(-2), 500);
});
