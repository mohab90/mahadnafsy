'use strict';
/**
 * 6 Dec 2026 report, U15: «سيلز وتحصيل» had no «صندوق الرسائل». The shared inbox is ticked per person (use_team_inbox, no job carries it), and the job's quick preset
 * in the staff profile replaced every tick with the job's defaults — so pressing «سيلز وتحصيل» took the inbox from whoever had it.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { bundle, read, codeOnly } = require('./support/repo');

const m = bundle('admin/pages/staff-profile/staffProfileConstants.ts');
test('a job preset keeps the person\'s own inbox tick and sets the rest to the job', { skip: !m && 'admin dependencies are not installed here' }, () => {
  const job = m.ROLE_DEFAULT_PERMISSIONS.sales_collection;
  assert.ok(!job.includes('use_team_inbox'), 'the premise: no job carries the shared inbox');
  const after = m.presetKeepingPersonal(job, ['use_team_inbox', 'delete_leads']);
  assert.ok(after.includes('use_team_inbox'), 'the inbox tick was lost');
  assert.ok(!after.includes('delete_leads') || job.includes('delete_leads'), 'a job tick the preset does not carry stays off');
  assert.deepEqual(m.presetKeepingPersonal(job, []), [...new Set(job)], 'without the tick, the preset is the job itself');
});

test('the profile\'s presets go through it', () => {
  const panel = codeOnly(read('admin/pages/staff-profile/StaffSettingsPanel.tsx'));
  assert.ok(panel.includes('presetKeepingPersonal(ROLE_DEFAULT_PERMISSIONS[preset.role] || [], draft.permissions || [])'));
  assert.ok(!panel.includes('permissions: ROLE_DEFAULT_PERMISSIONS[preset.role] || [] })'));
});
