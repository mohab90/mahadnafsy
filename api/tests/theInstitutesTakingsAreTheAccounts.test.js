'use strict';

// Logic sweep, 25 Nov 2026: the institute's month-by-month revenue, its forecast, the revenue per lead source and the day's revenue answered anyone with
// view_reports — the branch managers (whose accounts' access the owner took away on 22 Nov), HR and the collection officers (who see their own
// clients' money only). They are the accounts': view_financial over every branch.

const test = require('node:test');
const assert = require('node:assert/strict');
const harness = require('./_routeHarness');

const h = harness.install({ answer: () => [] });
const utils = require('../routes/admin-utils');
const funnel = require('../routes/funnel');
const analytics = require('../routes/misc/analytics');

const routes = [[utils, '/api/admin/forecast'], [funnel, '/api/admin/funnel/attribution'], [analytics, '/api/admin/analytics/revenue-forecast'], [analytics, '/api/admin/reports/daily-preview']];
const reports = perms => JSON.stringify(['view_reports', ...perms]);

test('a branch manager, HR and a collection officer are refused the institute\'s takings', async () => {
  for (const as of [
    { id: 'st-tm', role: 'TAGAMOA_MANAGER', permissions_json: reports([]) },
    { id: 'st-hr', role: 'HR', permissions_json: reports([]) },
    { id: 'st-col', role: 'COLLECTION', permissions_json: reports(['view_financial']) },
  ]) {
    for (const [router, path] of routes) {
      const res = await harness.run(router, 'GET', path, { as, harness: h });
      assert.equal(res.status, 403, `${as.role} ${path}`);
      assert.equal(res.body.code, 'WHOLE_BOOKS_ONLY');
    }
  }
});

test('the accounts still read them', async () => {
  const accountant = { id: 'st-acc', role: 'ACCOUNTANT', permissions_json: reports(['view_financial']) };
  for (const [router, path] of routes) {
    const res = await harness.run(router, 'GET', path, { as: accountant, harness: h });
    assert.notEqual(res.status, 403, path);
  }
});
