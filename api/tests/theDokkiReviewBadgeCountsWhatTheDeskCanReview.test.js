'use strict';
/**
 * 21 Nov 2026 (lab, Dokki manager): the badge on «مراجعة الدفعات» said 3 while the list said 0 waiting — the badge counted every pending payment of the
 * branch, the list asks the server for the Dokki cash box and visa only (desk=1).
 * 25 Nov 2026: the accounts' «مراجعة الدفعات» tab (and its badge) is gone — it was the payments page's «قيد المراجعة» again. The Dokki desk's own check stays on her page.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = rel => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8');

test('the Dokki desk list asks the server for the desk boxes only; the accounts tab and its badge are gone, its mark is on the payments page', () => {
  const list = read('admin/pages/dashboard/tabs/financial/PaymentReviewPanel.tsx');
  assert.match(list, /const deskMode = branchFilter === 'daqqi'/);
  assert.match(list, /if \(deskMode\) params\.set\('desk', '1'\)/);
  assert.equal(fs.existsSync(path.join(__dirname, '..', '..', 'admin/pages/dashboard/tabs/financial/usePendingReviewCount.ts')), false);
  assert.doesNotMatch(read('admin/pages/dashboard/tabs/financial/FinancialSubTabs.tsx'), /\['review',/);
  assert.match(read('admin/pages/dashboard/tabs/orders/OrdersAdminView.tsx'), /راجعها الدقي/);
  assert.match(read('api/routes/admin/stafflists.js'), /branchReviewedBy: p\.branch_reviewed_by \|\| null/);
});
