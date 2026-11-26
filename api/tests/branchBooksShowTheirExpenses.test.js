'use strict';
/** 23 Nov 2026: «حسابات الفرع» holds the branch's expenses page and «إضافة مصروف» again (the list and its figures come from the server, scoped to the branch). */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = file => fs.readFileSync(path.join(__dirname, '..', '..', file), 'utf8');

test('the branch books screen draws the expenses section, built on the books\' own expenses panel and state', () => {
  const summary = read('admin/pages/dashboard/tabs/financial/BranchBooksSummary.tsx');
  assert.match(summary, /import\('\.\/BranchExpensesSection'\)/);
  assert.match(summary, /<BranchExpensesSection branch=\{summary\.branch\}/);
  const section = read('admin/pages/dashboard/tabs/financial/BranchExpensesSection.tsx');
  assert.match(section, /<FinancialExpensesPanel/);
  // 25 Nov 2026: the state is the page's (its «إضافة مصروف» sits outside the tabs) and is handed to the section.
  assert.match(section, /expense: ReturnType<typeof useExpenseState>/);
  assert.match(summary, /const expense = useExpenseState\(\{ branchFilter: branchKey \|\| 'daqqi'/);
});

test('the expenses list and categories answer a holder of branch_books, and an expense is checked against the manager\'s own boxes', () => {
  const routes = read('api/routes/admin-operations.js');
  assert.match(routes, /'\/api\/admin\/expenses\/page'[^\n]*requireAnyPermission\('view_financial', 'branch_books'\)/);
  assert.match(routes, /'\/api\/admin\/expense-categories'[^\n]*requireAnyPermission\('view_financial', 'branch_books'\)/);
  assert.equal((routes.match(/assertOwnBranchBox\(req/g) || []).length, 2, 'add and edit');
});
