'use strict';

// Logic sweep, 25 Nov 2026: the Tagamoa desk holds manage_daqqi, so its bell read the Dokki late-clients broadcast («عملاء الدقي المتأخرين»). A
// broadcast that names another branch in its data is left out of a branch-bound account's bell; one addressed to the person stays theirs.

const test = require('node:test');
const assert = require('node:assert/strict');
const harness = require('./_routeHarness');

const h = harness.install({ answer: sql => (/COUNT\(\*\) AS unread/.test(sql) ? [{ unread: 0 }] : []) });
const notifications = require('../routes/notifications');

const lastList = () => [...h.calls].reverse().find(call => /SELECT n\.id, n\.type/.test(call.sql));

test('the Tagamoa desk is not shown broadcasts that name Dokki', async () => {
  h.calls.length = 0;
  const desk = { id: 'st-rt', role: 'RECEPTION_TAGAMOA', permissions_json: JSON.stringify(['view_dashboard', 'manage_daqqi']) };
  const res = await harness.run(notifications, 'GET', '/api/admin/notifications', { as: desk, harness: h });
  assert.equal(res.status, 200);
  const list = lastList();
  assert.match(list.sql, /n\.recipient_staff_id=\? OR COALESCE\(n\.data_json, ''\) NOT LIKE \?/);
  assert.ok(list.params.includes('%"branch":"DAQQI"%'));
  assert.ok(!list.params.includes('%"branch":"TAGAMOA"%'));
});

test('an account over both branches sees both', async () => {
  h.calls.length = 0;
  const support = { id: 'st-cs', role: 'SUPPORT', permissions_json: JSON.stringify(['view_dashboard', 'manage_daqqi']) };
  await harness.run(notifications, 'GET', '/api/admin/notifications', { as: support, harness: h });
  assert.doesNotMatch(lastList().sql, /NOT LIKE/);
});

test('the Dokki certificate request says its branch, so the other branch\'s bell leaves it out', () => {
  const { read } = require('./support/repo');
  assert.match(read('api/lib/dokkiCertificateRequests.js'), /'طلب شهادات معهد من الدقي'[^\n]*\{ requestId: id, tab: 'certificates', branch: 'DAQQI' \}/);
});
