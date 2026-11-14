'use strict';
/**
 * Two fields on the HR policy screen do not move any pay: «معامل الإضافي» is read by no pay code (a worked weekly day off pays the days HR set on the day times the day's
 * rate, lib/payrollCalc.js) and «أيام العمل/الشهر» only decides when a month shows its «unmarked days» warning (the day's pay is always a thirtieth). The screen says so
 * beside each, so nobody sets one to change a salary. Wiring either to the pay is the owner's choice.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const panel = fs.readFileSync(path.join(__dirname, '..', '..', 'admin', 'pages', 'dashboard', 'tabs', 'hr-sections', 'HrPolicyPanel.tsx'), 'utf8');
const labelOf = field => panel.match(new RegExp(`numberField\\('${field}', '([^']+)'`))?.[1] || '';

test('the fields that do not move pay are labelled so on the policy screen', () => {
  assert.match(labelOf('overtime_multiplier'), /غير مستخدم في الحساب/);
  assert.match(labelOf('work_days_per_month'), /للتنبيه فقط/);
});

test('no pay code reads the overtime multiplier', () => {
  for (const file of ['lib/payrollCalc.js', 'lib/payrollSalary.js', 'routes/hr/payroll.js']) {
    assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), /overtime_multiplier/, file);
  }
});
