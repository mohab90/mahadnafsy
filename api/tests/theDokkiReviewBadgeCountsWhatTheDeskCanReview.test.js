'use strict';
/**
 * 21 Nov 2026 (lab, Dokki manager): the badge on «مراجعة الدفعات» said 3 while the list said 0 waiting — the badge counted every pending payment of the
 * branch, the list asks the server for the Dokki cash box and visa only (desk=1). The badge asks the same question the list asks.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = rel => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8');

test('the badge and the list of the Dokki books both ask the server for the desk boxes only', () => {
  const badge = read('admin/pages/dashboard/tabs/financial/usePendingReviewCount.ts');
  const list = read('admin/pages/dashboard/tabs/financial/PaymentReviewPanel.tsx');
  assert.match(list, /const deskMode = branchFilter === 'daqqi'/);
  assert.match(list, /if \(deskMode\) params\.set\('desk', '1'\)/);
  assert.match(badge, /branch === 'daqqi' \? '&desk=1' : ''/);
});
