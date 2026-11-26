'use strict';
/**
 * 21 Nov 2026 (lab, customer service on «الطلبات والمدفوعات ← التحويلات»): the screen offered «حذف» and loaded the account-merge panel, and the server
 * answered 403 MANAGERS_ONLY to both (routes/core/financepay.js managesTransfers). Correcting a transfer is customer service's (correctsTransfers); deleting
 * one and merging accounts are the managers'. The screen offers each to whoever the server serves it to.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = rel => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8');

test('the transfers table offers edit to customer service and delete and merge to the managers only', () => {
  const view = read('admin/pages/dashboard/tabs/orders/OrdersAdminView.tsx');
  assert.match(view, /canManage=\{canManageFinancial && canAccept\} canEdit=\{canManageFinancial && canAcceptDirectly\}/);
  const table = read('admin/pages/dashboard/tabs/orders/IncomingTransfers.tsx');
  assert.match(table, /\{canEdit && onEdit && \(/);
  assert.match(table, /\{canManage && onDelete && !transfer\.paymentId && \(/);
  assert.doesNotMatch(table, /TransferAccountsMerge/, 'the duplicate-accounts banner is gone (25 Nov 2026)');
});

test('the server holds the same line', () => {
  const server = read('api/routes/core/financepay.js');
  assert.match(server, /const correctsTransfers = req => managesTransfers\(req\) \|\| String\(req\.staffRecord\?\.role \|\| ''\)\.toLowerCase\(\) === 'support'/);
  assert.match(server, /if \(!managesTransfers\(req\)\) return res\.status\(403\)\.json\(\{ error: 'حذف التحويلات للمديرين'/);
});
