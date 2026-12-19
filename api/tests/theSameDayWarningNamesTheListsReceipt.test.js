'use strict';

// 18 Dec 2026 live test: the warning for a second payment on the same day named «إيصال 717» (the branch's paper receipt, payments.receipt_no) while the client's
// payments list showed «إيصال رقم 2553» (the income receipt, payments.income_no) for the same payment. The warning now names the list's number, in the list's
// words, and the branch's book number apart.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');

test('the same-day warning reads income_no and says it as the client\'s list does', () => {
  const src = fs.readFileSync(path.join(ROOT, 'api/routes/subscriber-payments.js'), 'utf8');
  const block = src.slice(src.indexOf('Ask before a second payment'), src.indexOf("twinError.code = 'SAME_DAY_TWIN'"));
  assert.match(block, /SELECT id, payment_method, transaction_id, receipt_no, income_no, staff_name, status FROM payments/);
  assert.match(block, /`إيصال رقم \$\{near\.income_no\}`/);
  assert.match(block, /دفتر الفرع \$\{near\.receipt_no\}/);
  assert.doesNotMatch(block, /`إيصال \$\{near\.receipt_no\}`/);
  const list = fs.readFileSync(path.join(ROOT, 'admin/pages/unified-client/UnifiedClientSubscriberPaymentsPanel.tsx'), 'utf8');
  assert.match(list, /p\.incomeNo \? `إيصال رقم \$\{p\.incomeNo\}`/, 'the list\'s own words');
});
