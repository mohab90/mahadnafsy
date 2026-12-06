'use strict';
// 6 Dec 2026, code review: an optional step inside a money transaction swallowed a deadlock, and what followed was committed without the rolled-back part.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { optionalStep, ignoreUnlessFatal } = require('../lib/optionalStep');

const failing = code => Promise.reject(Object.assign(new Error(code), { code }));

test('an ordinary failure of an optional step is swallowed', async () => {
  assert.equal(await optionalStep(failing('ER_DUP_ENTRY'), 0), 0);
  assert.equal(await failing('ER_NO_SUCH_TABLE').catch(ignoreUnlessFatal), undefined);
});

test('a failure that ended the transaction is thrown', async () => {
  await assert.rejects(optionalStep(failing('ER_LOCK_DEADLOCK')), { code: 'ER_LOCK_DEADLOCK' });
  await assert.rejects(failing('ER_LOCK_WAIT_TIMEOUT').catch(ignoreUnlessFatal), { code: 'ER_LOCK_WAIT_TIMEOUT' });
});
