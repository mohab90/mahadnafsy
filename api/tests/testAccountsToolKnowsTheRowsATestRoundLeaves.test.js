'use strict';
// Report 32a4b5df, H-02: six staff rows named «موظف تجريبي QA …» / «QA TEST STAFF …» were active on the live site with money permissions and is_test=0, because the owner's
// tool (tools/test-accounts.cjs) only knew «QA دور …» and two exact names. It marks and switches off the rows a test round leaves, the owner running it as before.
const test = require('node:test');
const assert = require('node:assert/strict');
const { TEST_NAME_PREFIXES } = require('../tools/test-accounts.cjs');

const isTestName = name => TEST_NAME_PREFIXES.some(prefix => String(name).startsWith(prefix));

test('the rows the 9–10 Dec test round left are test accounts', () => {
  for (const name of ['موظف تجريبي QA', 'موظف تجريبي QA 3', 'موظف تجريبي QA H', 'موظف تجريبي QA 202', 'QA TEST STAFF 20261209215806', 'QA-مبيعات-20261210', 'QA دور TRAINER']) {
    assert.ok(isTestName(name), name);
  }
});

test('a real employee is not one', () => {
  for (const name of ['أحمد علي', 'Qasim', 'قسم الجودة QA', 'مها']) assert.ok(!isTestName(name), name);
});
