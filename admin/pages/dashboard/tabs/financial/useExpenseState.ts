import { useEffect, useState } from 'react';
import { cairoDateOnly } from '../../../../../shared/cairoDate';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import type { ExpenseItem } from '../../../../types';
import { useExpensesPage } from './useExpensesPage';
import { useRememberedState } from '../../../../lib/rememberedState';
import type { FinancialSubTab } from './financialTabUtils';

type ExpenseDraft = Omit<ExpenseItem, 'id' | 'createdAt'>;

/**
 * The expenses screen's state: the categories saved in الإعدادات › فئات المصاريف, the form (open, editing, the draft), the filters, and the server's page of expenses.
 * «إضافة مصروف» at the top of the books opens the form here — from another screen the request arrives in the address as ?add=expense (moving to «المصروفات» rebuilds the screen,
 * so the address is the only thing that survives), and is taken once.
 */
export function useExpenseState(opts: {
  branchFilter?: string;
  financialSubTab: FinancialSubTab;
  registerQuery: URLSearchParams;
  setRegisterQuery: (next: URLSearchParams, options?: { replace?: boolean }) => void;
}) {
  const { branchFilter, financialSubTab, registerQuery, setRegisterQuery } = opts;
  const [expenseCategories, setExpenseCategories] = useState<string[]>(['أخرى']);
  useEffect(() => {
    let cancelled = false;
    mysqlAdmin.adminGet<{ code: string; label: string }[]>('/admin/expense-categories')
      .then(rows => { if (!cancelled && Array.isArray(rows) && rows.length) setExpenseCategories(rows.map(row => row.label)); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);
  const [expenseDraft, setExpenseDraft] = useState<ExpenseDraft>({
    category: 'أخرى', description: '', amount: 0, currency: 'EGP',
    date: cairoDateOnly(), receiptUrl: '',
  });
  const [editingExpenseId, setEditingExpenseId] = useState('');
  const [isExpenseFormOpen, setIsExpenseFormOpen] = useState(false);
  // The filters outlive a save or a return to the screen (lib/rememberedState.ts); a branch's books keep theirs apart.
  const filterKey = (name: string) => `expenses.${branchFilter || 'all'}.${name}`;
  const [expenseDateFrom, setExpenseDateFrom] = useRememberedState(filterKey('from'), '');
  const [expenseDateTo, setExpenseDateTo] = useRememberedState(filterKey('to'), '');
  const [expenseCategoryFilter, setExpenseCategoryFilter] = useRememberedState<string>(filterKey('category'), 'all');
  // 19 Nov 2026: the main books filter their expenses by branch too (a branch's books are that branch already).
  const [expenseBranchFilter, setExpenseBranchFilter] = useRememberedState(filterKey('branch'), '');
  const [expenseNumber, setExpenseNumber] = useRememberedState(filterKey('number'), '');
  const expensePage = useExpensesPage({
    branch: branchFilter || expenseBranchFilter, category: expenseCategoryFilter, from: expenseDateFrom, to: expenseDateTo, number: expenseNumber,
    enabled: financialSubTab === 'expenses' || financialSubTab === 'overview' || financialSubTab === 'pl',
    pageSize: financialSubTab === 'expenses' ? 100 : 1,
  });

  const expenseBranch = branchFilter === 'tagamoa' ? 'TAGAMOA' : branchFilter ? 'DAQQI' : null;
  const blankExpense = (): ExpenseDraft => ({ category: expenseCategories[0] || 'أخرى', description: '', amount: 0, currency: 'EGP', date: cairoDateOnly(), receiptUrl: '', branchType: expenseBranch || 'ONLINE_EGYPT' });
  const openExpenseForm = () => { setEditingExpenseId(''); setExpenseDraft(blankExpense()); setIsExpenseFormOpen(true); };
  const addExpenseRequested = registerQuery.get('add') === 'expense';
  useEffect(() => {
    if (!addExpenseRequested) return;
    openExpenseForm();
    const rest = new URLSearchParams(registerQuery); rest.delete('add'); setRegisterQuery(rest, { replace: true });
  }, [addExpenseRequested]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Whatever is saved, the page is read again. */
  const saveAndReload = <A extends unknown[]>(action: (...args: A) => Promise<void>) => async (...args: A) => { await action(...args); await expensePage.reload(); };

  return {
    expenseCategories, expenseDraft, setExpenseDraft, editingExpenseId, setEditingExpenseId, isExpenseFormOpen, setIsExpenseFormOpen,
    expenseDateFrom, setExpenseDateFrom, expenseDateTo, setExpenseDateTo, expenseCategoryFilter, setExpenseCategoryFilter,
    expenseBranchFilter, setExpenseBranchFilter, expenseNumber, setExpenseNumber, expensePage, expenseBranch, openExpenseForm, saveAndReload,
  };
}
