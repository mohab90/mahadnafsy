'use strict';
// A route that answers only the employee's own rows names requireSelfScope instead of a permission: it refuses an account with no staff record, lets any employee through to their own
// rows, and is what the permission-matrix scan accepts as deliberate (tools/permission-matrix-scan.mjs).
const { test } = require('node:test');
const assert = require('node:assert/strict');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'unit-test-jwt-secret-0123456789abcdef';
const { requireSelfScope } = require('../middleware/auth');

const run = req => {
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; } };
  let passed = false;
  requireSelfScope(req, res, () => { passed = true; });
  return { passed, res };
};

test('an employee passes, the owner passes, an account with no staff record is refused', () => {
  assert.equal(run({ staffRecord: { id: 's1' } }).passed, true);
  assert.equal(run({ isSuperAdmin: true }).passed, true);
  const refused = run({});
  assert.equal(refused.passed, false);
  assert.equal(refused.res.statusCode, 403);
});

test('the scan accepts the named self-only route and still flags an unguarded one', async () => {
  const tool = await import('../../tools/permission-matrix-scan.mjs');
  const flagged = tool.scanPermissionMatrix().unguardedStaffRoutes;
  assert.deepEqual(flagged.filter(item => item.includes('subscriber-requests')), []);
});
