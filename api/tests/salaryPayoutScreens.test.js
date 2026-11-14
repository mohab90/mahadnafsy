'use strict';
// 14 Nov 2026, the owner: a «صرف» button beside «تعديل» on every employee of the HR list, and in the accounts the payout asks first «موظف ولا محاضر؟». The components are drawn for real
// (esbuild + react-dom/server, see _renderAdmin.js): the card carries the button only when the viewer may pay, and the payout dialog opened from the accounts asks the first question before
// anything else — no list, no amount, no box until it is answered.
const test = require('node:test');
const assert = require('node:assert/strict');
const { renderAdmin } = require('./_renderAdmin');

const MEMBER = { id: 'st-1', name: 'سارة أحمد', role: 'SALES', status: 'active', email: 'sara@example.test', phone: '01012345678', joinedAt: '2025-01-01' };
const skip = renderAdmin('admin/pages/dashboard/tabs/hr-sections/hrFormat.ts') ? false : 'admin dependencies are not installed';

test('the employee card has a «صرف» button beside «تعديل» only for someone who may pay', { skip }, () => {
  const card = renderAdmin('admin/pages/dashboard/tabs/hr-sections/HrStaffCard.tsx');
  const draw = props => card.markup(card.React.createElement(card.module.default, { member: MEMBER, showPay: true, onOpen() {}, onEdit() {}, ...props }));
  const withPay = draw({ onPay() {} });
  assert.match(withPay, /aria-label="صرف مرتب سارة أحمد"/);
  assert.ok(withPay.indexOf('صرف مرتب') < withPay.indexOf('تعديل بيانات'), 'the pay button comes before the edit button');
  assert.doesNotMatch(draw({}), /صرف مرتب/, 'no button without the permission');
});

test('the payout dialog opened from the accounts asks «هو موظف ولا محاضر؟» first and shows nothing else yet', { skip }, () => {
  const dialog = renderAdmin('admin/pages/dashboard/tabs/financial/SalaryPayoutDialog.tsx', { automaticJsx: true });
  const markup = dialog.markup(dialog.React.createElement(dialog.module.SalaryPayoutDialog, { onClose() {} }));
  assert.match(markup, /هو موظف ولا محاضر؟/);
  assert.match(markup, />موظف</);
  assert.match(markup, />محاضر</);
  assert.doesNotMatch(markup, /الخزنة اللي هتصرف منها/, 'no box before the question is answered');
  assert.doesNotMatch(markup, /المبلغ/);
});

test('from the HR list the employee is already chosen: no first question, the pay form is for him', { skip }, () => {
  const dialog = renderAdmin('admin/pages/dashboard/tabs/financial/SalaryPayoutDialog.tsx', { automaticJsx: true });
  const markup = dialog.markup(dialog.React.createElement(dialog.module.SalaryPayoutDialog, { payee: 'employee', staffId: 'st-1', staffName: 'سارة أحمد', onClose() {} }));
  assert.doesNotMatch(markup, /هو موظف ولا محاضر؟/);
  assert.match(markup, /صرف مرتب — سارة أحمد/);
});
