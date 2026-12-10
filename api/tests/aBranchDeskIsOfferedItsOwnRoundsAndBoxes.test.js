'use strict';

// Logic sweep, 25 Nov 2026: the Tagamoa desk (its reception and its manager) was handed the Dokki rounds to book into and the Dokki box names
// («خزنة الدقي», «فيزا الدقي») in the payment dialog. A branch's own desk is offered its own branch's rounds and boxes; everyone else is as before.

const test = require('node:test');
const assert = require('node:assert/strict');
const harness = require('./_routeHarness');

const h = harness.install({ answer: () => [] });
const rounds = require('../routes/daqqi-rounds');
const payments = require('../routes/subscriber-payments');

const tagamoaDesk = { id: 'st-rt', role: 'RECEPTION_TAGAMOA', permissions_json: JSON.stringify(['manage_payments', 'view_leads']) };
const salesRep = { id: 'st-s', role: 'SALES', permissions_json: JSON.stringify(['manage_payments', 'view_leads']) };
const last = () => h.calls.find(call => call.sql.includes('FROM payments')) || h.calls[h.calls.length - 1];
const lastFrom = table => [...h.calls].reverse().find(call => call.sql.includes(`FROM ${table}`));

test('the Tagamoa desk asking for Dokki rounds to book into gets Tagamoa rounds', async () => {
  h.calls.length = 0;
  const res = await harness.run(rounds, 'GET', '/api/admin/daqqi-rounds/for-booking', { as: tagamoaDesk, harness: h, query: { branch: 'DAQQI' } });
  assert.equal(res.status, 200);
  assert.deepEqual(lastFrom('daqqi_rounds r').params.slice(-1), ['TAGAMOA']);
});

test('a sales rep still books into the branch asked for', async () => {
  h.calls.length = 0;
  await harness.run(rounds, 'GET', '/api/admin/daqqi-rounds/for-booking', { as: salesRep, harness: h, query: { branch: 'DAQQI' } });
  assert.deepEqual(lastFrom('daqqi_rounds r').params.slice(-1), ['DAQQI']);
});

test('the schedule a branch desk reads is its own branch, the sales team reads both', async () => {
  h.calls.length = 0;
  await harness.run(rounds, 'GET', '/api/admin/daqqi-rounds/sales-schedule', { as: tagamoaDesk, harness: h });
  const own = lastFrom('daqqi_rounds r');
  assert.match(own.sql, /r\.branch=\?/);
  assert.deepEqual(own.params.slice(-1), ['TAGAMOA']);
  h.calls.length = 0;
  await harness.run(rounds, 'GET', '/api/admin/daqqi-rounds/sales-schedule', { as: salesRep, harness: h });
  assert.doesNotMatch(lastFrom('daqqi_rounds r').sql, /r\.branch=\?/);
});

test('the box names offered to a branch desk are the ones its branch collected into', async () => {
  h.calls.length = 0;
  await harness.run(payments, 'GET', '/api/admin/payment-boxes', { as: tagamoaDesk, harness: h });
  assert.match(last().sql, /AND branch_id = \?/);
  assert.equal(last().params[1], 'branch-tagamoa');
  h.calls.length = 0;
  await harness.run(payments, 'GET', '/api/admin/payment-boxes', { as: salesRep, harness: h });
  assert.doesNotMatch(last().sql, /branch_id/);
});
