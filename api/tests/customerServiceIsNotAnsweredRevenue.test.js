'use strict';

// Logic sweep, 25 Nov 2026 — the owner's rule: customer service never sees the institute's revenue. Three routes answered it anyway: the overview's
// all-time/month/day totals (view_dashboard), «الاشتراكات المتكررة»'s monthly revenue (view_subscribers) and the analytics summary's money (view_orders).

const test = require('node:test');
const assert = require('node:assert/strict');
const harness = require('./_routeHarness');

const h = harness.install({ answer: sql => (/SUM\(COALESCE\(p\.amount_egp,/.test(sql) ? [{ total: 1, this_month: 1, today: 1, payments: 1 }] : []) });
const dashboard = require('../routes/analytics/dashboard');
const figures = require('../routes/admin/clientFigures');
const summary = require('../routes/admin/analyticssummary');

const support = { id: 'st-cs', role: 'SUPPORT', permissions_json: JSON.stringify(['view_dashboard', 'view_subscribers', 'view_orders', 'manage_daqqi']) };
const accountant = { id: 'st-acc', role: 'ACCOUNTANT', permissions_json: JSON.stringify(['view_dashboard', 'view_orders', 'view_financial']) };

test('the overview revenue and the subscriptions revenue are refused to customer service', async () => {
  assert.equal((await harness.run(dashboard, 'GET', '/api/admin/overview/revenue', { as: support, harness: h })).status, 403);
  assert.equal((await harness.run(figures, 'GET', '/api/admin/subscriptions-summary', { as: support, harness: h })).status, 403);
  assert.equal((await harness.run(dashboard, 'GET', '/api/admin/overview/revenue', { as: accountant, harness: h })).status, 200);
});

test('the analytics summary carries no takings for customer service, and does for the accounts', async () => {
  // the orders section alone (the clients' and leads' sections have their own tests)
  const cs = await harness.run(summary, 'GET', '/api/admin/analytics-summary', { as: { ...support, id: 'st-cs2', permissions_json: JSON.stringify(['view_orders']) }, harness: h, query: { range: 'all' } });
  assert.equal(cs.status, 200);
  assert.equal(cs.body.orders, null);
  const acc = await harness.run(summary, 'GET', '/api/admin/analytics-summary', { as: accountant, harness: h, query: { range: 'all' } });
  assert.notEqual(acc.body.orders, null);
});
