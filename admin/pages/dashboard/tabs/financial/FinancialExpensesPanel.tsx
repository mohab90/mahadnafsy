import React from 'react';
import { cairoDateOnly } from '../../../../../shared/cairoDate';
import { Plus, Wallet } from 'lucide-react';
import type { ExpenseItem } from '../../../../types';
import { ExpenseForm } from './ExpenseForm';
import { newIdempotencyKey } from '../../../../lib/idempotencyKey';
import { ExpenseTable } from './ExpenseTable';
import { confirmDialog } from '../../../../../shared/ui/confirmDialog';
import { branchNameAr } from '../../../../constants/branches';

/** The branches the main books' expenses can be filtered by. */
// The Tagamoa branch is stopped (26 Nov 2026): no new expense is filed under it.
const EXPENSE_BRANCHES = ['ONLINE_EGYPT', 'DAQQI'];

type ExpenseDraft = Omit<ExpenseItem, 'id' | 'createdAt'>;

interface Props {
  expenseDraft: ExpenseDraft;
  setExpenseDraft: React.Dispatch<React.SetStateAction<ExpenseDraft>>;
  expenseCategories: string[];
  editingExpenseId: string;
  setEditingExpenseId: React.Dispatch<React.SetStateAction<string>>;
  isExpenseFormOpen: boolean;
  setIsExpenseFormOpen: React.Dispatch<React.SetStateAction<boolean>>;
  expenseCategoryFilter: string;
  setExpenseCategoryFilter: React.Dispatch<React.SetStateAction<string>>;
  /** The main books' branch filter; absent in a branch's own books. */
  expenseBranchFilter?: string;
  setExpenseBranchFilter: (branch: string) => void;
  expenseDateFrom: string;
  setExpenseDateFrom: React.Dispatch<React.SetStateAction<string>>;
  /** The receipt-number search («صرف 12» / «#12»); shown when the screen passes it. */
  expenseNumber?: string;
  setExpenseNumber?: (value: string) => void;
  expenseDateTo: string;
  setExpenseDateTo: React.Dispatch<React.SetStateAction<string>>;
  filteredExpenses: ExpenseItem[];
  matchingCount: number;
  filteredTotalEGP: number;
  loadMoreExpenses: () => Promise<void>;
  loadAllMatching: () => Promise<ExpenseItem[]>;
  expensesError?: string;
  exportCSV: (filename: string, rows: string[][], headers: string[]) => void;
  addExpense: (expense: ExpenseItem) => Promise<void>;
  updateExpense: (expense: ExpenseItem) => Promise<void>;
  deleteExpense: (id: string) => Promise<void>;
  notify: (type: 'success' | 'error' | 'info', text: string) => void;
  /** الدقي / التجمع: every expense on this screen is the branch's. */
  fixedBranch?: string | null;
  /** false where the screen has its own «إضافة مصروف» outside this panel (the branch manager's accounts page). */
  addButton?: boolean;
  /** Put before the filters (the branch page's period buttons). */
  filtersStart?: React.ReactNode;
}

export function FinancialExpensesPanel({
  expenseDraft,
  setExpenseDraft,
  expenseCategories,
  editingExpenseId,
  setEditingExpenseId,
  isExpenseFormOpen,
  setIsExpenseFormOpen,
  expenseCategoryFilter,
  setExpenseCategoryFilter,
  expenseBranchFilter,
  setExpenseBranchFilter,
  expenseDateFrom,
  setExpenseDateFrom,
  expenseDateTo,
  setExpenseDateTo,
  expenseNumber,
  setExpenseNumber,
  filteredExpenses,
  matchingCount,
  filteredTotalEGP,
  loadMoreExpenses,
  loadAllMatching,
  expensesError = '',
  exportCSV,
  addExpense,
  updateExpense,
  deleteExpense,
  notify,
  fixedBranch = null,
  addButton = true,
  filtersStart = null,
}: Props) {
  const freshDraft = (): ExpenseDraft => ({ category: expenseCategories[0] || 'أخرى', description: '', amount: 0, currency: 'EGP', date: cairoDateOnly(), receiptUrl: '', branchType: fixedBranch || 'ONLINE_EGYPT' });
  const closeForm = () => { setIsExpenseFormOpen(false); setEditingExpenseId(''); };
  const [saving, setSaving] = React.useState(false);
  const [deletingId, setDeletingId] = React.useState('');
  // One key for as long as a form stays open, so a second press on «حفظ» (the state above lags a click behind) saves nothing twice; a form opened again gets a new one.
  const formKey = React.useRef('');
  const submitting = React.useRef(false);
  React.useEffect(() => { formKey.current = ''; }, [isExpenseFormOpen]);
  const submitExpense = async () => {
    if (!expenseDraft.description.trim() || expenseDraft.amount <= 0 || saving || submitting.current) return;
    submitting.current = true;
    setSaving(true);
    try {
      const now = new Date().toISOString();
      if (editingExpenseId) {
        await updateExpense({ ...expenseDraft, branchType: fixedBranch || expenseDraft.branchType, id: editingExpenseId, createdAt: now });
        setEditingExpenseId('');
      } else {
        if (!formKey.current) formKey.current = newIdempotencyKey();
        await addExpense({ ...expenseDraft, branchType: fixedBranch || expenseDraft.branchType, id: `exp-${Date.now()}`, createdAt: now, idempotencyKey: formKey.current });
      }
      setIsExpenseFormOpen(false);
      notify('success', 'تم حفظ المصروف وقيده المحاسبي');
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر حفظ المصروف');
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };
  const removeExpense = async (id: string) => {
    if (deletingId || !await confirmDialog('هل تؤكد حذف المصروف وعكس قيده المحاسبي؟')) return;
    setDeletingId(id);
    try {
      await deleteExpense(id);
      notify('success', 'تم حذف المصروف وعكس القيد');
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر حذف المصروف');
    } finally {
      setDeletingId('');
    }
  };
  return (
  <article className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h4 className="font-bold text-gray-800 flex items-center gap-2"><Wallet size={16} className="text-red-500" />سجل المصروفات</h4>
              {addButton && <button type="button" onClick={() => { setEditingExpenseId(''); setExpenseDraft(freshDraft()); setIsExpenseFormOpen(true); }} className="flex items-center gap-1.5 bg-red-600 hover:bg-red-700 text-white px-3 py-2 rounded-xl text-sm font-bold"><Plus size={14}/>إضافة مصروف</button>}
            </div>
            {isExpenseFormOpen && (
              <ExpenseForm
                expenseDraft={expenseDraft}
                setExpenseDraft={setExpenseDraft}
                expenseCategories={expenseCategories}
                editingExpenseId={editingExpenseId}
                onSubmit={() => void submitExpense()}
                onClose={closeForm}
                saving={saving}
                fixedBranch={fixedBranch}
              />
            )}
            {/* Filters */}
            {filtersStart}
            <div className="flex gap-3 flex-wrap">
              <select className="border border-gray-300 rounded-xl px-3 py-2 text-sm" value={expenseCategoryFilter} onChange={e => setExpenseCategoryFilter(e.target.value)}>
                <option value="all">كل البنود</option>
                {expenseCategories.map(c => <option key={c}>{c}</option>)}
              </select>
              {expenseBranchFilter !== undefined && (
                <select aria-label="الفرع" className="border border-gray-300 rounded-xl px-3 py-2 text-sm" value={expenseBranchFilter} onChange={e => setExpenseBranchFilter(e.target.value)}>
                  <option value="">كل الفروع</option>
                  {EXPENSE_BRANCHES.map(key => <option key={key} value={key}>{branchNameAr(key)}</option>)}
                </select>
              )}
              {setExpenseNumber && (
                <input aria-label="رقم إيصال الصرف" inputMode="numeric" placeholder="رقم إيصال الصرف" className="w-36 border border-gray-300 rounded-xl px-3 py-2 text-sm" value={expenseNumber || ''}
                  onChange={e => setExpenseNumber(e.target.value.replace(/[^\d#]/g, ''))} />
              )}
              <input type="date" className="border border-gray-300 rounded-xl px-3 py-2 text-sm" value={expenseDateFrom} onChange={e => setExpenseDateFrom(e.target.value)} />
              <input type="date" className="border border-gray-300 rounded-xl px-3 py-2 text-sm" value={expenseDateTo} onChange={e => setExpenseDateTo(e.target.value)} />
            </div>
            {expensesError && <p className="rounded-xl bg-red-50 px-3 py-2 text-xs font-bold text-red-700">{expensesError}</p>}
            <ExpenseTable
              filteredExpenses={filteredExpenses}
              matchingCount={matchingCount}
              totalEGP={filteredTotalEGP}
              loadMore={loadMoreExpenses}
              loadAllMatching={loadAllMatching}
              exportCSV={exportCSV}
              onEdit={(expense) => { setExpenseDraft({ category: expense.category, description: expense.description, amount: expense.amount, currency: expense.currency, date: expense.date, receiptUrl: expense.receiptUrl || '', boxMethod: expense.boxMethod || '', branchType: expense.branchType }); setEditingExpenseId(expense.id); setIsExpenseFormOpen(true); }}
              onDelete={removeExpense}
              deletingId={deletingId}
            />
          </article>
  );
}
