'use strict';
// 25 Nov 2026 (comparison report, F17): reserving an order under an id that already exists rewrote that pending order's notes and branch whoever sent it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { sameOrderCustomer } = require('../lib/orderFields');

test('the same address, in any case, is the same customer; another or an empty one is not', () => {
  assert.equal(sameOrderCustomer('Sara@Example.com', ' sara@example.com '), true);
  assert.equal(sameOrderCustomer('sara@example.com', 'other@example.com'), false);
  assert.equal(sameOrderCustomer('sara@example.com', ''), false);
  assert.equal(sameOrderCustomer('', ''), false);
  assert.equal(sameOrderCustomer(null, undefined), false);
});

test('the reserve route asks it before it rewrites an existing order', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'routes', 'public-orders.js'), 'utf8');
  const at = source.indexOf('SELECT status, tenant_id, customer_email FROM orders');
  assert.ok(at > 0);
  const checked = source.slice(at, source.indexOf('ON DUPLICATE KEY UPDATE', at));
  assert.ok(checked.includes('!sameOrderCustomer(existing.customer_email, customerEmail)'));
  assert.ok(checked.includes("code: 'ORDER_ID_TAKEN'"));
});
