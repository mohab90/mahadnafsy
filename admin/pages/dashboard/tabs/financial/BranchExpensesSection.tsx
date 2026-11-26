import type React from 'react';
import { useSiteData } from '../../../../context/SiteDataContext';
import type { BranchType } from '../../../../types';
import { FinancialExpensesPanel } from './FinancialExpensesPanel';
import type { useExpenseState } from './useExpenseState';
import { useFxRates } from './useFxRates';
import { exportCSV } from './financialExports';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

/**
 * «المصروفات» inside «حسابات الفرع» (23 Nov 2026, the owner: the Dokki manager lost the expenses page and «إضافة مصروف»). It is the books' own expenses panel, fixed to the
 * manager's branch: the list and its totals come from the server's page route (scoped there to the branch), the form offers the branch's own cash and visa boxes only, and the
 * server refuses any other box or branch. The state is the page's (25 Nov 2026: «إضافة مصروف» sits outside the tabs and opens this form), the period buttons come in `periods`.
 */
export default function BranchExpensesSection({ branch, notify, expense, periods }: {
  branch: 'DAQQI' | 'TAGAMOA'; notify: NotifyFn; expense: ReturnType<typeof useExpenseState>; periods: React.ReactNode;
}) {
  const { addExpense, updateExpense, deleteExpense, content, setContentValue } = useSiteData();
  const { toEGP } = useFxRates(content, setContentValue, notify);
  const { expensePage } = expense;
  const totalEGP = expensePage.filteredTotals.reduce((sum, item) => sum + toEGP(item.amount, item.currency), 0);
  return (
    <FinancialExpensesPanel
      expenseDraft={expense.expenseDraft}
      setExpenseDraft={expense.setExpenseDraft}
      expenseCategories={expense.expenseCategories}
      fixedBranch={(expense.expenseBranch || branch) as BranchType}
      editingExpenseId={expense.editingExpenseId}
      setEditingExpenseId={expense.setEditingExpenseId}
      isExpenseFormOpen={expense.isExpenseFormOpen}
      setIsExpenseFormOpen={expense.setIsExpenseFormOpen}
      expenseCategoryFilter={expense.expenseCategoryFilter}
      setExpenseCategoryFilter={expense.setExpenseCategoryFilter}
      setExpenseBranchFilter={expense.setExpenseBranchFilter}
      expenseDateFrom={expense.expenseDateFrom}
      setExpenseDateFrom={expense.setExpenseDateFrom}
      expenseNumber={expense.expenseNumber}
      setExpenseNumber={expense.setExpenseNumber}
      expenseDateTo={expense.expenseDateTo}
      setExpenseDateTo={expense.setExpenseDateTo}
      filteredExpenses={expensePage.rows}
      matchingCount={expensePage.total}
      filteredTotalEGP={totalEGP}
      loadMoreExpenses={expensePage.more}
      loadAllMatching={() => expensePage.all()}
      expensesError={expensePage.error}
      exportCSV={exportCSV}
      addExpense={expense.saveAndReload(addExpense)}
      updateExpense={expense.saveAndReload(updateExpense)}
      deleteExpense={expense.saveAndReload(deleteExpense)}
      notify={notify}
      addButton={false}
      filtersStart={periods}
    />
  );
}
