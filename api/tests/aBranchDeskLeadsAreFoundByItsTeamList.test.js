'use strict';

// A Dokki or Tagamoa desk account's lead lists took 9 s on 600,000 leads (role sweep, 21 Nov 2026): the scope named its team through a subquery
// under an OR, which the database answered by walking every lead. The team's ids now travel with the staff record (lib/authTenant.js) and the
// scope names them as a list; without them the scope is the subquery as before.

const test = require('node:test');
const assert = require('node:assert/strict');
const { findActiveStaff } = require('../lib/authTenant');
const { leadScope } = require('../lib/leadAccess');

const fakeQuery = answers => async (sql, params) => {
  if (/FROM staff\s+WHERE tenant_id = \?\s+AND LOWER\(TRIM\(email\)\)/.test(sql)) return [[answers.staff]];
  if (/SELECT id FROM staff WHERE tenant_id=\? AND LOWER\(role\) IN/.test(sql)) { answers.teamAsked = params; return [answers.team.map(id => ({ id }))]; }
  throw new Error(`unexpected query ${sql}`);
};

test('a Dokki desk record carries its team and the scope lists it', async () => {
  const answers = { staff: { id: 'st-1', role: 'RECEPTION_DAQQI', data_scope: null, tenant_id: 't1' }, team: ['st-1', 'st-2'] };
  const staff = await findActiveStaff({ tenantId: 't1', user: { tenant_id: 't1' } }, 'a@b.test', { query: fakeQuery(answers) });
  assert.deepEqual(answers.teamAsked, ['t1', 'daqqi_manager', 'reception_daqqi']);
  const scope = leadScope({ tenantId: 't1', staffRecord: staff, isSuperAdmin: false }, 'l');
  assert.equal(scope.scope, 'branch:DAQQI');
  assert.doesNotMatch(scope.sql, /SELECT/);
  assert.deepEqual(scope.params, ['st-1', 'st-2', 'st-1', 'st-2']);
});

test('a record without the team list keeps the subquery scope, and a sales rep gets no team', async () => {
  const bare = leadScope({ tenantId: 't1', staffRecord: { id: 'st-9', role: 'RECEPTION_DAQQI' }, isSuperAdmin: false }, 'l');
  assert.match(bare.sql, /SELECT id FROM staff/);
  const answers = { staff: { id: 'st-3', role: 'SALES', tenant_id: 't1' }, team: [] };
  const sales = await findActiveStaff({ tenantId: 't1', user: { tenant_id: 't1' } }, 'a@b.test', { query: fakeQuery(answers) });
  assert.equal(sales.branch_team, undefined);
});
