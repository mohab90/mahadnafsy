'use strict';
// QA 14: the staff grid «مش بتتحفظ». It was filled in and «تم الحفظ» shown for a change that was never sent (not the owner, or one's own
// account), and anyone but the owner saving their own file was refused 409 because the pay fields travelled on every save.
const test = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('./support/repo');

const panel = read('admin/pages/staff-profile/StaffSettingsPanel.tsx');

test('the grid stands still where it cannot be saved, and a change there is refused out loud', () => {
  assert.match(panel, /const permsLocked = !isAdmin \|\| currentStaff\?\.id === draft\.id;/);
  assert.match(panel, /disabled=\{Boolean\(forced\) \|\| permsLocked\}/, 'each box');
  assert.ok((panel.match(/disabled=\{permsLocked\}/g) || []).length >= 4, 'select all, clear, each job preset, each group');
  assert.match(panel, /if \(permsChanged && \(!isAdmin \|\| !notMyOwnRecord\)\) \{[\s\S]{0,200}setSaveMsg\(!isAdmin \? '❌/);
});

test('the pay fields go only when they moved', () => {
  assert.match(panel, /\.\.\.payChanges\(payload, staff\),/);
  assert.doesNotMatch(panel, /commission_rate: Number\(payload\.commissionRate\) \|\| 0,\n\s+monthly_target:/);
});

test('a signed-in employee\'s own record is read again when the panel is shown after a while', () => {
  const hook = read('admin/context/site-data-hooks/useSignedInStaff.ts');
  assert.match(hook, /addEventListener\('visibilitychange', onShown\)/);
  assert.match(hook, /\}, \[isAdmin, email, rereadTick\]\);/);
});
