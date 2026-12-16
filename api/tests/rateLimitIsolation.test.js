'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const jwt = require('jsonwebtoken');
process.env.JWT_SECRET = 'test-only-rate-limit-secret-0123456789-abcdefghijklmnopqrstuvwxyz';
const { keyBy, normalizedAction, publicRequestMax } = require('../middleware/rateLimits');

const request = (overrides = {}) => ({
  method: 'POST',
  baseUrl: '/api/admin',
  path: '/subscribers/123',
  ip: '203.0.113.10',
  tenantId: 'tenant-a',
  user: { uid: 'user-a' },
  body: {},
  ...overrides,
});

test('privileged limiter isolates tenant, user, IP and normalized action', () => {
  const key = keyBy('user');
  const base = key(request());
  assert.notEqual(base, key(request({ tenantId: 'tenant-b' })));
  assert.notEqual(base, key(request({ user: { uid: 'user-b' } })));
  assert.notEqual(base, key(request({ ip: '203.0.113.11' })));
  assert.notEqual(base, key(request({ path: '/payments/123' })));
});

test('resource ids cannot create fresh action buckets', () => {
  assert.equal(
    normalizedAction(request({ path: '/subscribers/123' })),
    normalizedAction(request({ path: '/subscribers/999' })),
  );
  assert.equal(
    normalizedAction(request({ path: '/requests/550e8400-e29b-41d4-a716-446655440000/decision' })),
    normalizedAction(request({ path: '/requests/2c5ea4c0-4067-4dc9-9c45-83b92c412aa1/decision' })),
  );
});

test('Emailed-code challenges are rate-limited per pending account instead of one shared anonymous bucket', () => {
  const key = keyBy('user');
  const tokenA = jwt.sign(
    { uid: 'user-a', purpose: 'login_email_code' },
    process.env.JWT_SECRET,
  );
  const tokenB = jwt.sign(
    { uid: 'user-b', purpose: 'login_email_code' },
    process.env.JWT_SECRET,
  );
  const anonymous = { user: null, body: {}, path: '/api/auth/login/email-code/verify' };
  const pendingA = { ...anonymous, body: { pendingToken: tokenA } };
  const pendingB = { ...anonymous, body: { pendingToken: tokenB } };
  assert.notEqual(key(request(pendingA)), key(request(pendingB)));
});

test('public reads tolerate shared office NAT while mutations remain conservative', () => {
  assert.equal(publicRequestMax({ method: 'GET' }), 600);
  assert.equal(publicRequestMax({ method: 'HEAD' }), 600);
  assert.equal(publicRequestMax({ method: 'POST' }), 60);
});



test('successful staff logins do not exhaust a shared branch IP limit', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'middleware', 'rateLimits.js'), 'utf8');
  const loginWindow = source.slice(source.indexOf('const loginLimiter'), source.indexOf('const resetPasswordLimiter'));
  // Every login bucket counts failures only (four since the account-wide and
  // known-browser buckets were added).
  assert.equal((loginWindow.match(/limiter\('login-/g) || []).length, (loginWindow.match(/skipSuccessfulRequests: true/g) || []).length);
  
  
  
});

test('one phone written nine ways is one login bucket (QA 17)', () => {
  const key = keyBy('account');
  const login = name => key(request({ user: null, path: '/api/auth/login', body: { email: name } }));
  const spellings = ['01012345678', '+201012345678', '00201012345678', '201012345678', '1012345678', '010 1234 5678', '٠١٠١٢٣٤٥٦٧٨', '010-1234-5678', ' 01012345678 '];
  assert.equal(new Set(spellings.map(login)).size, 1);
  assert.notEqual(login('01012345678'), login('01112345678'));
  assert.notEqual(login('a@example.com'), login('01012345678'));
});
