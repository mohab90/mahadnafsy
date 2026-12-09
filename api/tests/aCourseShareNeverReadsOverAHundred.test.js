'use strict';
// 7 Dec 2026 live test: a certificate card read «الكورس: 108% (7,600 من 7,000)». The share stops at 100%; the amount paid is still shown as it is.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { courseShareFor } = require('../lib/certificateCourseShare');

test('paid over the price reads 100%, with the real amount kept', async () => {
  const balances = new Map([['c-1', { paid: 7600, priorPaid: 0, expected: 7000 }]]);
  const share = await courseShareFor(null, { tenantId: 't', subscriberId: 's', courseId: 'c-1', balances });
  assert.deepEqual([share.percent, share.paid, share.price, share.met], [100, 7600, 7000, true]);
});

test('a part paid reads its own share', async () => {
  const balances = new Map([['c-1', { paid: 3500, priorPaid: 0, expected: 7000 }]]);
  assert.equal((await courseShareFor(null, { tenantId: 't', subscriberId: 's', courseId: 'c-1', balances })).percent, 50);
});
