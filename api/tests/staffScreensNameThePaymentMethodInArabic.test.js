'use strict';

// Logic sweep, 25 Nov 2026: the online manager's «الطلبات والمدفوعات» printed the stored code — «TRANSFER», «CASH» — in the method column, and so did the
// staff-payments requests and the client file's payment details. Every desk screen names the method through paymentMethodLabel (shared/paymentMethods.ts).

const test = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('./support/repo');

test('the three screens label the method instead of printing the code', () => {
  assert.match(read('admin/pages/dashboard/tabs/orders/OrdersOnlineManagerView.tsx'), /\{paymentMethodLabel\(\(p as \{paymentMethod\?:string\}\)\.paymentMethod\)\|\|'—'\}/);
  assert.match(read('admin/pages/dashboard/tabs/staff-payments/StaffPaymentsTab.tsx'), /paymentMethodLabel\(request\.payment\.paymentMethod\)/);
  assert.match(read('admin/pages/unified-client/UnifiedClientSubscriberPaymentsPanel.tsx'), /value: paymentMethodLabel\(p\.paymentMethod\)/);
});


test('the notifications screen names every kind it lists (26 Nov 2026: «followup», «client_live», «client_ticket_reply» were printed as codes)', () => {
  const screen = read('admin/pages/dashboard/tabs/NotifInboxMgmtTab.tsx');
  for (const kind of ['followup', 'client_live', 'client_ticket_reply']) assert.match(screen, new RegExp(` ${kind}: '[^']*[\u0621-\u064A]`), kind);
});

test('the branch workspaces are named in Arabic by default (26 Nov 2026: «Online Egypt», «Daqqi Branch»)', () => {
  const { DEFAULT_BRANCH_WORKSPACES } = require('../lib/saasSettings');
  for (const workspace of DEFAULT_BRANCH_WORKSPACES) assert.match(workspace.label, /[ء-ي]/, workspace.key);
});

test('the orders list names an untitled row by its kind in Arabic («other» was printed)', () => {
  const screen = read('admin/pages/dashboard/tabs/orders/OrdersAdminView.tsx');
  assert.match(screen, /if \(t === 'other'\) return 'أخرى';/);
});

test('the «waiting over 24 hours» alert names the method and the currency in words («500 EGP … — CASH» before)', () => {
  const job = read('api/routes/misc/_shared.js');
  assert.match(job, /const CURRENCY_WORD = \{ EGP: 'ج\.م', SAR: 'ر\.س', USD: 'دولار' \};/);
  assert.match(job, /row\.payment_method \? ` — \$\{method\}` : ''/);
});
