'use strict';
// 14 Dec 2026: a customer's refund request was told by email to the site's own sending mailbox, which nobody reads («إنما الإيميل محدش من الموظفين بيشوفه»).
// The owner agreed to a dashboard notice in its place.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('a refund request from the customer is a notice on the management bell, not an email', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'routes', 'admin-utils.js'), 'utf8');
  const start = source.indexOf("router.post('/api/me/refund-request'");
  const body = source.slice(start, source.indexOf('router.post(', start + 10));
  assert.ok(!body.includes('sendEmail('), 'no email');
  assert.match(body, /createNotification\('refund', '↩️ طلب استرداد جديد من عميل'/);
});
