'use strict';
// 3 Dec 2026, the owner: «حساب نور مسئول الموارد البشرية ليه بيظهره المساعد وليه يظهرله صفحه سجل النشاط شيلهم منه فورا ومن اي حد غير حازم والادارة».
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { hasPermission } = require('../constants/permissions');

test('the activity log is the administration\'s whatever a grid or a job default says', () => {
  assert.equal(hasPermission({ role: 'HR', permissions: ['view_activity', 'view_hr'] }, 'view_activity'), false);
  assert.equal(hasPermission({ role: 'ACCOUNTANT', permissions: null }, 'view_activity'), false);
  assert.equal(hasPermission({ role: 'MANAGER', permissions: ['view_hr'] }, 'view_activity'), true, 'Hazem: a manager with a grid');
  assert.equal(hasPermission({ role: 'ADMIN', permissions: null }, 'view_activity'), true);
});

test('the assistant route asks for the administration, not the ask_ai key', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'routes', 'admin-ai-agent.js'), 'utf8');
  assert.match(source, /'\/api\/admin\/ai\/ask', requireAuth, requireAdminOrStaff, requireAdministration,/);
});
