'use strict';

// Logic sweep, second pass (26 Nov 2026), the admin's inner tabs: codes printed to staff — «daqqi_manager» beside a lecturer's name, «ONLINE_EGYPT» in the job's branch
// picker, «no_answer_wa» in the marketing segments' status filter, «not_configured» on the privacy tab, «payment_unconfirm» in the journal entries.

const test = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('./support/repo');

test('each screen names what it printed as a code', () => {
  assert.match(read('admin/pages/dashboard/tabs/courses/CourseInstructorsPanel.tsx'), /item\.role \? ` — \$\{roleLabel\(item\.role\)\}`/);
  assert.match(read('admin/pages/dashboard/tabs/JobPostingsPanel.tsx'), /branchNameAr\(b\.label, b\.label\)/);
  assert.match(read('admin/pages/dashboard/tabs/marketing-hub-sections/SegmentationTab.tsx'), /STATUS_LABEL_SEG\[s\] \|\| crmStatusLabels\[s\] \|\| s/);
  assert.match(read('admin/pages/dashboard/tabs/PrivacyOperationsPanel.tsx'), /policy\.deployment_region === 'not_configured'/);
  const journal = read('admin/pages/dashboard/tabs/JournalEntriesTab.tsx');
  assert.doesNotMatch(journal, /\{entry\.ref_type\}/);
  for (const kind of ['payment_unconfirm', 'payment_unconfirm_undo', 'expense_reversal', 'payment_void']) assert.match(journal, new RegExp(`[ ,]${kind}: '`), kind);
});
