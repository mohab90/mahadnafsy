'use strict';
// 25 Nov 2026 (comparison report, C3): the e-mail to the institute about a refund request put the customer's name, address and reason into HTML as typed,
// and the overdue-follow-up and overdue-instalment digests did the same with lead and client names. Whatever a customer or a lead typed is escaped before it
// reaches a staff mailbox.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'routes', 'admin-utils.js'), 'utf8');

test('the refund-request e-mail escapes what the customer typed', () => {
  for (const field of ['sub.name', 'sub.email', 'reason', 'amount', 'currency']) {
    assert.ok(source.includes('${escapeHtml(' + field), `${field} goes through escapeHtml`);
  }
  assert.ok(!source.includes('<p><strong>السبب:</strong> ${reason}'), 'the reason is not put in raw');
  assert.ok(!source.includes('${sub.name} ('), 'the name is not put in raw');
});

test('the digests escape lead and client names', () => {
  for (const field of ['l.lead_name', 'l.phone', 'item.subName', 'item.subPhone', 'item.planTitle', 'name']) {
    assert.ok(source.includes('${escapeHtml(' + field), `${field} goes through escapeHtml`);
  }
});
