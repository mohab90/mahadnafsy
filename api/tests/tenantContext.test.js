'use strict';
// One institute (16 Dec 2026, the owner: «خليه مركز علي معهد واحد»): every request is the institute's, whatever its host or X-Tenant-Id
// header says (architecture check F-01); a signed token of another institute is refused; an old token without a tenant claim is the institute's.
const { test } = require('node:test');
const assert = require('node:assert');
const jwt = require('jsonwebtoken');
const { DEFAULT_TENANT, extractSignedTenant, resolveTenant } = require('../middleware/tenantContext');

const req = (over = {}) => ({ headers: {}, ...over });
const withSecret = async fn => {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'unit-test-secret-for-tenant-context';
  try { await fn(); } finally {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  }
};
const run = request => {
  let continued = false; let status = null;
  const res = { status(code) { status = code; return { json: () => {} }; } };
  resolveTenant(request, res, () => { continued = true; });
  return { continued, status };
};

test('the host and the X-Tenant-Id header never choose the institute', () => {
  for (const headers of [{ host: 'acme.mahad.app' }, { host: 'academy.example.com' }, { 'x-tenant-id': 'tenant-attacker' }, { host: 'mahadnafsy.com', 'x-tenant-id': 'beta' }]) {
    const request = req({ headers });
    assert.deepEqual(run(request), { continued: true, status: null }, JSON.stringify(headers));
    assert.equal(request.tenantId, DEFAULT_TENANT);
  }
});

test('a valid old token without a tenant claim is the institute\'s, header or not', () => withSecret(() => {
  const token = jwt.sign({ uid: 'legacy-user' }, process.env.JWT_SECRET);
  assert.equal(extractSignedTenant(req({ headers: { authorization: `Bearer ${token}` } })), DEFAULT_TENANT);
  const request = req({ headers: { authorization: `Bearer ${token}`, 'x-tenant-id': 'tenant-attacker' } });
  assert.equal(run(request).continued, true);
  assert.equal(request.tenantId, DEFAULT_TENANT);
  assert.equal(request.signedUid, 'legacy-user');
}));

test('a signed token of another institute is refused', () => withSecret(() => {
  const token = jwt.sign({ uid: 'u', tid: 'tenant-other' }, process.env.JWT_SECRET);
  assert.deepEqual(run(req({ headers: { authorization: `Bearer ${token}` } })), { continued: false, status: 400 });
}));

test('the tests\' own tenant header works only with the test flag, never in production', () => {
  const previous = { flag: process.env.MAHAD_TEST_TENANT_HEADER, env: process.env.NODE_ENV };
  try {
    process.env.MAHAD_TEST_TENANT_HEADER = '1';
    const inTests = req({ headers: { 'x-tenant-id': 'tenant-it-file' } });
    run(inTests);
    assert.equal(inTests.tenantId, 'tenant-it-file');
    process.env.NODE_ENV = 'production';
    const live = req({ headers: { 'x-tenant-id': 'tenant-it-file' } });
    run(live);
    assert.equal(live.tenantId, DEFAULT_TENANT);
  } finally {
    if (previous.flag === undefined) delete process.env.MAHAD_TEST_TENANT_HEADER; else process.env.MAHAD_TEST_TENANT_HEADER = previous.flag;
    if (previous.env === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous.env;
  }
});
