'use strict';

// Logic sweep, 25 Nov 2026: the Tagamoa manager's «سجل النشاط» was the whole institute's (the owner's, the accounts', Dokki's), and the churn
// list (/analytics/churn-risk) handed a branch manager or an HR account 200 online clients with their phones, what they paid adding riyals to pounds.

const test = require('node:test');
const assert = require('node:assert/strict');
const harness = require('./_routeHarness');

const h = harness.install({
  answer: sql => (/^SELECT id, email FROM staff/.test(sql) ? [{ id: 'st-tm', email: 'tm@unit.test' }, { id: 'st-rt', email: 'rt@unit.test' }] : []),
});
const operations = require('../routes/admin-operations');
const analytics = require('../routes/misc/analytics');

const tagamoaManager = { id: 'st-tm', role: 'TAGAMOA_MANAGER', permissions_json: JSON.stringify(['view_activity', 'view_reports']) };
const onlineManager = { id: 'st-om', role: 'ONLINE_MANAGER', permissions_json: JSON.stringify(['view_activity', 'view_reports']) };
const hr = { id: 'st-hr', role: 'HR', permissions_json: JSON.stringify(['view_activity', 'view_reports']) };
const lastFrom = text => [...h.calls].reverse().find(call => call.sql.includes(text));

test('a branch manager is refused the activity log (26 Nov 2026), and an account placed in one branch reads its staff only', async () => {
  h.calls.length = 0;
  assert.equal((await harness.run(operations, 'GET', '/api/admin/activity-logs', { as: tagamoaManager, harness: h })).status, 403);
  const placed = { id: 'st-ta', role: 'ACCOUNTANT', data_scope: 'branch:TAGAMOA', permissions_json: JSON.stringify(['view_activity']) };
  const res = await harness.run(operations, 'GET', '/api/admin/activity-logs', { as: placed, harness: h });
  assert.equal(res.status, 200);
  const team = lastFrom('SELECT id, email FROM staff');
  assert.deepEqual(team.params.slice(1), ['TAGAMOA_MANAGER', 'RECEPTION_TAGAMOA', 'branch-tagamoa', 'branch:TAGAMOA']);
  const log = lastFrom('FROM activity_logs');
  assert.match(log.sql, /a\.actor IN \(\?\)/);
  assert.ok(log.params.some(param => Array.isArray(param) && param.includes('st-tm') && param.includes('rt@unit.test')));
});

test('an account over every branch reads the whole log', async () => {
  h.calls.length = 0;
  await harness.run(operations, 'GET', '/api/admin/activity-logs', { as: onlineManager, harness: h });
  assert.equal(lastFrom('SELECT id, email FROM staff'), undefined);
  assert.doesNotMatch(lastFrom('FROM activity_logs').sql, /a\.actor IN/);
});

test('the churn list is the branch manager\'s own branch, in pounds, and refused to a scope with no clients', async () => {
  h.calls.length = 0;
  const res = await harness.run(analytics, 'GET', '/api/admin/analytics/churn-risk', { as: tagamoaManager, harness: h });
  assert.equal(res.status, 200);
  const query = lastFrom('FROM subscribers s');
  assert.match(query.sql, /AND s\.branch_id=\?/);
  assert.equal(query.params.at(-1), 'branch-tagamoa');
  assert.match(query.sql, /THEN COALESCE\(payments\.amount_egp, /);
  const refused = await harness.run(analytics, 'GET', '/api/admin/analytics/churn-risk', { as: hr, harness: h });
  assert.equal(refused.status, 403);
});
