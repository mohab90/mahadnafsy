'use strict';
// QA 20: an authToken cookie with a broken %-sequence threw URIError in requireAuth,
// optionalAuth and tenantContext, so the request failed with a server error. It now
// reads as no token (lib/requestToken.js), and a Bearer header beside it still counts.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requestToken } = require('../lib/requestToken');

test('a cookie that cannot be decoded is no token', () => {
  assert.equal(requestToken({ headers: { cookie: 'authToken=%E0%A4%A' } }), null);
  assert.equal(requestToken({ headers: { cookie: 'x=1; authToken=%E0%A4%A', authorization: 'Bearer abc' } }), 'abc');
  assert.equal(requestToken({ headers: { cookie: 'authToken=a%2Eb' } }), 'a.b');
  assert.equal(requestToken({ headers: {} }), null);
});
