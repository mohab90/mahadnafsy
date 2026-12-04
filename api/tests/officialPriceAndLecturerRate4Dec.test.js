'use strict';

/**
 * 4 Dec 2026, the owner: «السعر الرسمي السيستم طبعا» — only a price below the system's official price asks for a reason, never one that differs from the
 * site's; and «اعملي مساحه ادخل سعر المحاضر بالساعه او بالمحاضرة» — «حسابات المحاضرين» sets the rate through HR's own form.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('./support/repo');

test('the booking dialog asks a reason only below the system price', () => {
  const model = read('admin/components/payment-modal/usePaymentModalModel.tsx');
  assert.match(model, /const priceReasonMissing = belowOfficial && !String\(d\.priceReason \|\| ''\)\.trim\(\);/);
  assert.doesNotMatch(model, /\bownPrice\b/);
  assert.doesNotMatch(read('admin/components/PaymentModal.tsx'), /سعر مختلف عن الموقع/);
});

test('the lecturer accounts screen opens HR\'s rate form for a lecturer', () => {
  const panel = read('admin/pages/dashboard/tabs/financial/LecturerAccountsPanel.tsx');
  assert.match(panel, /import \{ RateModal, type Instructor \} from '\.\.\/hr-sections\/HrInstructorPayPanel';/);
  assert.match(panel, /<RateModal instructor=\{asInstructor\(editing\)\}/);
  assert.match(read('admin/pages/dashboard/tabs/hr-sections/HrInstructorPayPanel.tsx'), /export function RateModal\(/);
  assert.match(read('api/lib/lecturerAccounts.js'), /lectureHours: Number\(rate\.lecture_hours\) \|\| null/);
});
