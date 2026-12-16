'use strict';
// QA 56: the API listened on every interface with no way to say otherwise. LISTEN_HOST names one address; unset is as before.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { listenArgs } = require('../lib/listenAddress');

test('LISTEN_HOST names the address; without it the port is opened as before', () => {
  assert.deepEqual(listenArgs(3001, { LISTEN_HOST: '127.0.0.1' }), [3001, '127.0.0.1']);
  assert.deepEqual(listenArgs(3001, {}), [3001], 'no host argument at all, so nothing changes where it is unset');
  assert.deepEqual(listenArgs(3001, { LISTEN_HOST: '  ' }), [3001]);
});
