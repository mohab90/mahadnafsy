'use strict';

const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');

// The cron's work lives in lib/recurringExpenseRun.js since 6 Dec 2026 (each expense posted like a hand-entered one).
const route = fs.readFileSync(path.join(__dirname, '..', 'lib', 'recurringExpenseRun.js'), 'utf8');

test('recurring-expenses cron only auto-posts frequency=monthly items (CFG-03)', () => {
  // Before this fix, day_of_month + "not run this month" fired for EVERY
  // frequency (weekly/quarterly/yearly included), posting a real monthly
  // expense regardless of the template's actual cadence.
  const cronWindow = route;
  assert.match(cronWindow, /WHERE deleted_at IS NULL AND is_active=1 AND frequency='monthly'[\s\S]{0,100}day_of_month=\?/);
  assert.match(cronWindow, /WHERE id=\? AND tenant_id=\? AND deleted_at IS NULL AND is_active=1[\s\S]{0,100}frequency='monthly'/);
});


