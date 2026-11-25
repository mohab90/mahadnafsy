'use strict';

// Logic sweep, 25 Nov 2026: the owner's daily report («إيراد اليوم», «إيراد الشهر») and its preview counted a payment on the day it was TYPED (created_at),
// every money screen on the day it was PAID (payments.date) — a payment backdated to yesterday was today's in the report and yesterday's in the books.

const test = require('node:test');
const assert = require('node:assert/strict');
process.env.ADMIN_EMAILS = process.env.ADMIN_EMAILS || 'owner@unit.test';
const harness = require('./_routeHarness');

const h = harness.install({ answer: () => [{ revenue: 0, new_leads: 0, new_clients: 0, pending_payments: 0, failed_logins: 0, month_revenue: 0 }] });
const analytics = require('../routes/misc/analytics');
const { read } = require('./support/repo');

test('the preview sums the day\'s and the month\'s payments by their own date', async () => {
  h.calls.length = 0;
  const res = await harness.run(analytics, 'GET', '/api/admin/reports/daily-preview', { as: 'owner', harness: h, query: { date: '2026-11-25' } });
  assert.equal(res.status, 200);
  const money = h.calls.filter(call => /AS (month_)?revenue FROM payments/.test(call.sql));
  assert.equal(money.length, 2);
  for (const call of money) {
    assert.match(call.sql, /AND date >= \?/);
    assert.doesNotMatch(call.sql, /created_at/);
  }
});

test('the report the owner receives sums them the same way', () => {
  const shared = read('api/routes/misc/_shared.js');
  assert.doesNotMatch(shared, /AS (month_)?revenue FROM payments[^`]*created_at/);
  assert.equal((shared.match(/AS (month_)?revenue FROM payments WHERE tenant_id=\? AND status='paid' AND date >= \?/g) || []).length, 2);
});
