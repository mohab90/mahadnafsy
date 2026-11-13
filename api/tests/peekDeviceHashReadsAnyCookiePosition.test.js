'use strict';

// A failed sign-in logs the device the browser already carries. The cookie is found
// wherever it sits in the Cookie header, not only when it comes first.

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-device-peek-secret-0123456789-abcdefghijklmnopqrstuvwxyz';

const test = require('node:test');
const assert = require('node:assert');
const { peekDeviceHash, hashDeviceId } = require('../lib/customerDevices');

const ID = '3f2b9c1e-5a6d-4c8e-9b7a-1d2e3f4a5b6c';

test('the device cookie is found after other cookies', () => {
  const expected = hashDeviceId(ID);
  assert.strictEqual(peekDeviceHash({ headers: { cookie: `mahadDevice=${ID}` } }), expected);
  assert.strictEqual(peekDeviceHash({ headers: { cookie: `a=1; b=2; mahadDevice=${ID}; c=3` } }), expected);
  assert.strictEqual(peekDeviceHash({ headers: { cookie: `session=abc; mahadDevice=${ID}` } }), expected);
});

test('no cookie means no device hash and none is minted', () => {
  assert.strictEqual(peekDeviceHash({ headers: { cookie: 'a=1; b=2' } }), null);
  assert.strictEqual(peekDeviceHash({ headers: {} }), null);
});
