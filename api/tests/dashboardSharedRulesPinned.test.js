'use strict';
/**
 * dashboardShared.tsx: dead helpers (an `async` status badge that returned a Promise, two blank-record builders, two unused label tables and a lint-silencing line)
 * are gone. What it still exports are rules every screen leans on, run here: branch ids compare case- and dash-insensitively, a phone is dialled by the shared rule,
 * every role has its default permissions and every lead status has a word.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { bundle } = require('./support/repo');

global.localStorage = global.localStorage || { getItem: () => null, setItem() {}, removeItem() {} };
const m = bundle('admin/pages/dashboard/dashboardShared.tsx');
const skip = !m && 'admin dependencies are not installed here';

test('a branch id compares the same in any case, with dashes or spaces', { skip }, () => {
  assert.equal(m.normBranchId('online-egypt'), 'ONLINE_EGYPT');
  assert.equal(m.normBranchId('Online Egypt'), 'ONLINE_EGYPT');
  assert.equal(m.normBranchId('DAQQI'), 'DAQQI');
  assert.equal(m.normBranchId(''), '');
  assert.equal(m.normBranchId(null), '');
  assert.equal(m.normBranchId(undefined), '');
});

test('the WhatsApp phone is the shared rule’s, and a number that cannot be dialled is empty', { skip }, () => {
  assert.equal(m.formatWaPhone('01001112222'), '201001112222');
  assert.ok(!m.formatWaPhone('abc'));
  assert.ok(!m.formatWaPhone(null));
});

test('every role has default permissions, the legacy roles are kept, and every lead status has a word and a card', { skip }, () => {
  const roles = m.ROLE_DEFAULT_PERMISSIONS;
  assert.ok(Object.keys(roles).length >= 14);
  for (const [role, perms] of Object.entries(roles)) assert.ok(Array.isArray(perms), role);
  assert.deepEqual(roles.other, ['view_dashboard']);
  assert.ok(roles.expert.includes('view_courses'));
  for (const status of Object.keys(m.LEAD_STATUS_CFG)) assert.ok(m.crmStatusLabels[status], `${status} has a word`);
  assert.equal(m.crmStatusLabels.new, 'جديد');
  assert.equal(m.shortName('منى أحمد علي حسن'), 'منى أحمد');
  assert.equal(m.shortName('منى'), 'منى');
  assert.ok(m.SUB_STATUS_CFG.refunded.label && m.SUB_STATUS_CFG.refund_pending.label);
});

test('the dead helpers do not come back', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', '..', 'admin', 'pages', 'dashboard', 'dashboardShared.tsx'), 'utf8');
  for (const dead of ['subStatusBadge', 'blankLead', 'blankStaffMember', 'crmInterestLabels', 'crmStatusColors']) assert.ok(!source.includes(dead), dead);
  assert.ok(!/Dummy reference to suppress/.test(source), 'no line exists only to silence the linter');
});
