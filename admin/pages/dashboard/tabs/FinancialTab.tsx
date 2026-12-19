import { useAccess } from '../../../hooks/useAccess';
import React, { useCallback, useRef, useState } from 'react';
import { cairoDateOnly, cairoMonthOnly, cairoMonthStart } from '../../../../shared/cairoDate';
import { FINANCIAL_SCREEN_KEYS, FINANCIAL_SCREENS, FinancialSubTabs } from './financial/FinancialSubTabs';
import FinancialHeader from './financial/FinancialHeader';
import { useFinancialRoute } from './financial/useFinancialRoute';
import { useFxRates } from './financial/useFxRates';
import { useLedgerPnl } from './financial/useLedgerPnl';
import { useIncomeForm } from './financial/useIncomeForm';
import { useExpenseState } from './financial/useExpenseState';
import { useFinancialExports } from './financial/useFinancialExports';
import { ReceiptSequencePanel } from './financial/ReceiptSequencePanel';
import { ExpensesWithoutBoxPanel } from './financial/ExpensesWithoutBoxPanel';
import { FinancialSummaryPanel } from './financial/FinancialSummaryPanel';
import { PaymobPaymentsPanel } from './financial/PaymobPaymentsPanel';
import { PaymentsRegister } from './financial/PaymentsRegister';
import { useFinancialCommissionsData } from './financial/useFinancialCommissionsData';
import { useRevenueBreakdown } from './financial/useRevenueBreakdown';
import { usePaymentProofsReview } from './financial/usePaymentProofsReview';
import { exportCSV } from './financial/financialExports';
import { useSiteData } from '../../../context/SiteDataContext';
import { hasPermission } from '../../../constants/permissions';
import type { PermissionKey, RoleKey } from '../../../constants/permissions';
import { useSubscriberStats } from '../hooks/useSubscriberStats';
import { BRANCH_SUB_TABS } from './financial/financialTabUtils';
import SalaryPayoutsPanel from './financial/SalaryPayoutsPanel';
import LecturerAccountsPanel from './financial/LecturerAccountsPanel';
import { usePaymentBoxesWithHistory } from '../../../lib/paymentMethods';
import { ledgerLoadFailed } from '../../../lib/ledgerNotice';
type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

const AgingReportPanel = React.lazy(() => import('./financial/AgingReportPanel').then(module => ({ default: module.AgingReportPanel })));
const AuditLogPanel = React.lazy(() => import('./financial/AuditLogPanel').then(module => ({ default: module.AuditLogPanel })));
const FinancialBudgetPanel = React.lazy(() => import('./financial/FinancialBudgetPanel'));
const FinancialCommissionsPanel = React.lazy(() => import('./financial/FinancialCommissionsPanel').then(module => ({ default: module.FinancialCommissionsPanel })));
const FinancialExpensesPanel = React.lazy(() => import('./financial/FinancialExpensesPanel').then(module => ({ default: module.FinancialExpensesPanel })));
const FinancialInstallmentsPanel = React.lazy(() => import('./financial/FinancialInstallmentsPanel').then(module => ({ default: module.FinancialInstallmentsPanel })));
const FinancialOverviewPanel = React.lazy(() => import('./financial/FinancialOverviewPanel').then(module => ({ default: module.FinancialOverviewPanel })));
const FinancialProfitLossPanel = React.lazy(() => import('./financial/FinancialProfitLossPanel').then(module => ({ default: module.FinancialProfitLossPanel })));
const FinancialRefundsPanel = React.lazy(() => import('./financial/FinancialRefundsPanel'));
const BoxesReportPanel = React.lazy(() => import('./financial/BoxesReportPanel').then(module => ({ default: module.BoxesReportPanel })));
const PaymentModal = React.lazy(() => import('../../../components/PaymentModal'));
const MonthlyRevenuePanel = React.lazy(() => import('./financial/MonthlyRevenuePanel').then(module => ({ default: module.MonthlyRevenuePanel })));
const OutstandingPanel = React.lazy(() => import('./financial/OutstandingPanel').then(module => ({ default: module.OutstandingPanel })));
const ReconciliationPanel = React.lazy(() => import('./financial/ReconciliationPanel'));
const PaymentProofsPanel = React.lazy(() => import('./financial/PaymentProofsPanel').then(module => ({ default: module.PaymentProofsPanel })));
const PeriodClosingPanel = React.lazy(() => import('./FinancialPanels').then(module => ({ default: module.PeriodClosingPanel })));
const FinanceAdvancesPanel = React.lazy(() => import('./hr-sections/HrAdvancesPanel'));
const FinanceOperationsPanel = React.lazy(() => import('./financial/FinanceOperationsPanel'));
const FinancialStatementPanel = React.lazy(() => import('./financial/FinancialStatementPanel'));

/**
 * The books: «الحسابات» (FinancialMainTab) and «حسابات الدقي» / «حسابات التجمع» (FinancialBranchTab). It holds no list of clients: the orders, expenses, instalments, the payments
 * waiting for review, the person a payment is for and the exports all come from the server.
 */
/** The branch's own clients for the branch's books — it read the whole company's, «14274 مشترك» on Dokki's books with 4,660 at Dokki (6 Dec 2026, L22). */
export function branchClients(stats: { total: number; byBranch?: Record<string, number> } | null | undefined, branch?: string): number | undefined {
  if (!stats) return undefined;
  if (!branch) return stats.total;
  const wanted = branch.toUpperCase();
  return Object.entries(stats.byBranch || {}).reduce((sum, [key, n]) => sum + (key.toUpperCase() === wanted ? Number(n) || 0 : 0), 0);
}

export default function FinancialTab({ notify, branchFilter }: {
  notify: NotifyFn; branchFilter?: string;
}) {
  const {
    recordSubscriberPayment, reloadSubscribers, staffMembers,
    addExpense, updateExpense, deleteExpense, content, mergeContent, isAdmin, currentStaff,
  } = useSiteData();
  // The payments waiting for review, counted by the server.

  // POST /api/admin/fx-rates/refresh is requirePermission('set_site_prices'),
  // and محاسبة الدقي opens on manage_daqqi — so reception_daqqi was shown a
  // refresh button that answered 403 every time.
  // From the context: staffMembers is empty for the ten roles that cannot read
  // the staff list, and this used to search it alone.
  const { can } = useAccess();
  const canManageFinancial = can('set_site_prices');
  // A branch manager's books (branch_books) are the branch's own screens; everyone else opens the screens whose part they hold.
  const mayOpen = (screen: string) => can('branch_books') || (FINANCIAL_SCREEN_KEYS[screen] || []).every(key => can(key));
  // This screen does not load the subscriber table, so counting the array here
  // reported the first page — 500 against a real 1,361.
  const subscriberStats = useSubscriberStats();

  const route = useFinancialRoute(branchFilter);
  const { aggregate, navigate, routeTab, registerQuery, setRegisterQuery, orderMethodFilter, registerRange, financialSubTab, setFinancialSubTab } = route;
  const expense = useExpenseState({ branchFilter, financialSubTab, registerQuery, setRegisterQuery });
  const { expensePage, expenseBranch } = expense;
  const branchName = branchFilter === 'tagamoa' ? 'التجمع' : 'الدقي';
  const {
    allProofs,
    proofCounts,
    moreProofs,
    loadOlderProofs,
    proofsLoading,
    proofFilter,
    setProofFilter,
    reviewingProofId,
    setReviewingProofId,
    proofsReviewerNote,
    setProofsReviewerNote,
    proofsReviewLoading,
    proofImages,
    loadAllProofs,
    loadProofImg,
    handleProofReview,
    pendingProofsCount,
  } = usePaymentProofsReview({
    notify,
    reloadSubscribers,
    branchFilter,
  });

  const { fxRefreshing, refreshFxRates, fxFresh, sarRate, usdRate, toEGP } = useFxRates(content, mergeContent, notify);

  // ── خزنة date filter ──
  const currentMonth = cairoMonthOnly();
  const [vaultMonth, setVaultMonth] = useState(currentMonth);
  const breakdown = useRevenueBreakdown(vaultMonth, branchFilter, financialSubTab === 'overview' || financialSubTab === 'pl' || financialSubTab === 'monthly');

  // ── Global date range filter and the ledger's profit and loss (for overview / P&L) ──
  const ledger = useLedgerPnl(aggregate, branchFilter);
  const {
    globalDateFrom, setGlobalDateFrom, globalDateTo, setGlobalDateTo, ledgerAllPnl, ledgerFilteredPnl, ledgerLoading, isGlobalFiltered,
    totalRevenueEGP, totalExpensesEGP, netProfitEGP, profitMargin, gRevenue, gExpenses, gProfit, gMargin,
  } = ledger;
  const { exportFullReport, exportPaymentsExcel, exportExpensesPDF } = useFinancialExports({ branchFilter, content, ledgerAllPnl, allExpenses: expensePage.all, notify });

  const [commissionMonth, setCommissionMonth] = useState(cairoMonthOnly());
  const [commissionFrom, setCommissionFrom] = useState(() => cairoMonthStart(2).slice(0, 7));
  const [commissionTo, setCommissionTo] = useState(cairoMonthOnly());
  const [commissionViewMode, setCommissionViewMode] = useState<'single' | 'range'>('single');
  const income = useIncomeForm(branchFilter, recordSubscriberPayment, notify);
  const { searchIncomeClients } = income;

  const today = cairoDateOnly();

  // ── Revenue by type, course, month and box: the database's sums of the paid payments (GET /api/admin/finance/revenue-breakdown) ──
  const PAYMENT_METHODS: string[] = usePaymentBoxesWithHistory(content['finance.payment_methods']);
  const revenueByCourse = breakdown?.byCourse ?? [];
  // A box on «الخزائن» shows one month's total, so opening it opens the register on that month's transactions of that box.
  const openBox = (method: string) => {
    const [year, month] = vaultMonth.split('-').map(Number);
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const range = new URLSearchParams({ method, from: `${vaultMonth}-01`, to: `${vaultMonth}-${String(lastDay).padStart(2, '0')}` });
    navigate(`/dashboard/${routeTab || 'financial'}/orders?${range}`);
  };

  const revenueByMethodFiltered: Record<string, number> = breakdown?.channels ?? {};
  const onlineRevenueFiltered = breakdown?.online ?? 0;

  const revenueByType = {
    course: breakdown?.byType.course ?? 0, bundle: breakdown?.byType.bundle ?? 0, consultation: breakdown?.byType.consultation ?? 0,
    certificate: breakdown?.byType.certificate ?? 0, book: breakdown?.byType.book ?? 0, carneh: breakdown?.byType.carneh ?? 0, other: breakdown?.byType.other ?? 0,
  };
  // The category split and the filtered total are the database's sums over every expense, converted here at the screen's rates as before
  // (api/routes/admin-operations.js GET /api/admin/expenses/page); the rows are the page on screen.
  const expenseByCategory = expensePage.byCategory.reduce((acc: Record<string, number>, item) => {
    acc[item.category] = (acc[item.category] || 0) + toEGP(item.amount, item.currency);
    return acc;
  }, {});
  const filteredExpenses = expensePage.rows;
  const filteredExpensesEGP = expensePage.filteredTotals.reduce((sum, item) => sum + toEGP(item.amount, item.currency), 0);
  // الإعدادات › فئات المصاريف — the list was saved there and never read here.
  const EXPENSE_CATS = expense.expenseCategories;

  // the last twelve months, newest first, online and desk (the database's)
  const monthlyRevenue: Array<[string, { online: number; manual: number }]> = (breakdown?.monthly ?? []).map(row => [row.month, { online: row.online, manual: row.manual }] as [string, { online: number; manual: number }]).reverse();

  const { commissionsData, rangeMonths, rangeCommissionsData, failed: commissionsFailed } = useFinancialCommissionsData(staffMembers, commissionMonth, commissionFrom, commissionTo);

  // One function for the life of the screen. Written inline it was new on every
  // render, and the panels below reload when their notify changes: a refused
  // request raised a toast, the toast re-rendered this screen, the new notify
  // reloaded the panel — 177 requests to the cockpit in one minute on 30 Sep 2026.
  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  const notifyLegacy = useCallback((msg: string, type?: 'success' | 'error') => notifyRef.current(type || 'info', msg), []);

  return (
    <div className="space-y-5">
      <FinancialHeader
        branchFilter={branchFilter} branchName={branchName} subscriberCount={branchClients(subscriberStats, branchFilter)}
        fxFresh={fxFresh} sarRate={sarRate} usdRate={usdRate} canManageFinancial={canManageFinancial} fxRefreshing={fxRefreshing} onRefreshFx={refreshFxRates}
        onAddIncome={income.openIncomeForm}
        onAddExpense={() => { expense.openExpenseForm(); route.moveToExpensesToAdd(); }}
      />
      <FinancialSubTabs
        activeTab={financialSubTab}
        allowed={(aggregate ? (branchFilter ? BRANCH_SUB_TABS : FINANCIAL_SCREENS.filter(screen => screen !== 'overview')) : (branchFilter ? BRANCH_SUB_TABS : FINANCIAL_SCREENS).filter(screen => screen !== 'cockpit' && screen !== 'boxes')).filter(mayOpen)}
        pendingProofsCount={pendingProofsCount}
        onChange={setFinancialSubTab}
        onOpenProofs={() => { if (!allProofs) loadAllProofs(); }}
      />

      {/* «تسجيل دخل» is a customer payment like any other. It had its own
          eleven-field form here — the same fields as the shared screen, minus
          the discount and the receipt — so the accountant saw a different
          dialog from the one the desk uses for the same money. */}
      {income.isIncomeFormOpen && (
        <PaymentModal
          mode="subscriber"
          subject={income.incomeSubject}
          subjectSearch={searchIncomeClients}
          onSubjectChange={income.pickIncomeClient}
          draft={income.incomeDraft}
          setDraft={income.setIncomeDraft}
          onSubmit={income.handleAddIncome}
          onClose={income.closeIncomeForm}
        />
      )}

      {financialSubTab === 'no_box' && <ExpensesWithoutBoxPanel />}
      {financialSubTab === 'sequence' && <ReceiptSequencePanel branch={branchFilter ? branchFilter.toUpperCase() : undefined} />}
      {financialSubTab === 'boxes' && <BoxesReportPanel branch={branchFilter || undefined} />}
      {financialSubTab === 'statement' && <FinancialStatementPanel branchFilter={branchFilter} onOpen={tab => setFinancialSubTab(branchFilter && !BRANCH_SUB_TABS.includes(tab) ? 'aging' : tab)} />}

      {financialSubTab === 'cockpit' && <FinancialSummaryPanel />}

      {financialSubTab === 'budget' && (
        <FinancialBudgetPanel notify={notifyLegacy} branch={branchFilter || undefined} />
      )}

      {financialSubTab === 'paymob' && <PaymobPaymentsPanel notify={notify} />}

      {financialSubTab === 'refunds' && (
        <FinancialRefundsPanel notify={notifyLegacy} branch={branchFilter || undefined} />
      )}

      {financialSubTab === 'salaries' && <SalaryPayoutsPanel notify={notify} />}

      {financialSubTab === 'lecturers' && <LecturerAccountsPanel notify={notify} branch={branchFilter || undefined} />}

      {financialSubTab === 'advances' && (
        <FinanceAdvancesPanel notify={notify} canDisburse financeMode />
      )}

      {financialSubTab === 'operations' && (
        <FinanceOperationsPanel notify={notifyLegacy} branch={branchFilter} />
      )}

      {financialSubTab === 'overview' && (
        <FinancialOverviewPanel
          globalDateFrom={globalDateFrom}
          setGlobalDateFrom={setGlobalDateFrom}
          globalDateTo={globalDateTo}
          setGlobalDateTo={setGlobalDateTo}
          isGlobalFiltered={isGlobalFiltered}
          exportFullReport={exportFullReport}
          exportPaymentsExcel={exportPaymentsExcel}
          exportExpensesPDF={exportExpensesPDF}
          gRevenue={gRevenue}
          gExpenses={gExpenses}
          gProfit={gProfit}
          gMargin={gMargin}
          totalRevenueEGP={totalRevenueEGP}
          totalExpensesEGP={totalExpensesEGP}
          netProfitEGP={netProfitEGP}
          profitMargin={profitMargin}
          revenueByType={revenueByType}
          expenseByCategory={expenseByCategory}
          vaultMonth={vaultMonth}
          setVaultMonth={setVaultMonth}
          currentMonth={currentMonth}
          onlineRevenueFiltered={onlineRevenueFiltered}
          revenueByMethodFiltered={revenueByMethodFiltered}
          setFinancialSubTab={setFinancialSubTab}
          onOpenBox={openBox}
          paymentMethods={PAYMENT_METHODS}
          revenueByCourse={revenueByCourse}
          exportCSV={exportCSV}
        />
      )}
      {/* The payments register, from the server: numbered, the service by name,
          channels merged, who recorded each, the client one click away. */}
      {financialSubTab === 'orders' && (
        <PaymentsRegister branch={branchFilter || undefined} initialMethod={orderMethodFilter || undefined} initialFrom={registerRange.from} initialTo={registerRange.to} notify={notify} />
      )}

      {/* Expenses sub-tab */}
      {financialSubTab === 'expenses' && (
        <FinancialExpensesPanel
          expenseDraft={expense.expenseDraft}
          setExpenseDraft={expense.setExpenseDraft}
          expenseCategories={EXPENSE_CATS}
          fixedBranch={expenseBranch}
          editingExpenseId={expense.editingExpenseId}
          setEditingExpenseId={expense.setEditingExpenseId}
          isExpenseFormOpen={expense.isExpenseFormOpen}
          setIsExpenseFormOpen={expense.setIsExpenseFormOpen}
          expenseCategoryFilter={expense.expenseCategoryFilter}
          setExpenseCategoryFilter={expense.setExpenseCategoryFilter}
          expenseBranchFilter={branchFilter ? undefined : expense.expenseBranchFilter}
          setExpenseBranchFilter={expense.setExpenseBranchFilter}
          expenseDateFrom={expense.expenseDateFrom}
          setExpenseDateFrom={expense.setExpenseDateFrom}
          expenseNumber={expense.expenseNumber}
          setExpenseNumber={expense.setExpenseNumber}
          expenseDateTo={expense.expenseDateTo}
          setExpenseDateTo={expense.setExpenseDateTo}
          filteredExpenses={filteredExpenses}
          matchingCount={expensePage.total}
          filteredTotalEGP={filteredExpensesEGP}
          loadMoreExpenses={expensePage.more}
          loadAllMatching={() => expensePage.all()}
          expensesError={expensePage.error}
          exportCSV={exportCSV}
          addExpense={expense.saveAndReload(addExpense)}
          updateExpense={expense.saveAndReload(updateExpense)}
          deleteExpense={expense.saveAndReload(deleteExpense)}
          notify={notify}
        />
      )}

      {/* P&L sub-tab */}
      {financialSubTab === 'pl' && (
        <FinancialProfitLossPanel
          isGlobalFiltered={isGlobalFiltered}
          setFinancialSubTab={setFinancialSubTab}
          gRevenue={gRevenue}
          gExpenses={gExpenses}
          gProfit={gProfit}
          gMargin={gMargin}
          totalRevenueEGP={totalRevenueEGP}
          totalExpensesEGP={totalExpensesEGP}
          netProfitEGP={netProfitEGP}
          profitMargin={profitMargin}
          globalDateFrom={globalDateFrom}
          globalDateTo={globalDateTo}
          today={today}
          revenueByType={revenueByType}
          expenseByCategory={expenseByCategory}
        />
      )}

      {financialSubTab === 'installments' && (
        <FinancialInstallmentsPanel
          branch={branchFilter || undefined}
          notify={notify}
          today={today}
          toEGP={toEGP}
          exportCSV={exportCSV}
        />
      )}
      {ledgerLoadFailed({ aggregate, loading: ledgerLoading, allLoaded: Boolean(ledgerAllPnl), filteredLoaded: Boolean(ledgerFilteredPnl) }) && (
        <div className="rounded-2xl border border-red-300 bg-red-50 px-5 py-3 text-sm text-red-800">
          تعذر تحميل الدفتر المحاسبي. تم إيقاف عرض الإجماليات الرسمية بدل استخدام أرقام محلية غير معتمدة. أعد المحاولة بعد استعادة اتصال الـAPI/قاعدة البيانات.
        </div>
      )}

      {financialSubTab === 'monthly' && <MonthlyRevenuePanel monthlyRevenue={monthlyRevenue} />}

      {/* ─── Commissions sub-tab ─── */}
      {financialSubTab === 'commissions' && commissionsFailed && (
        <div role="alert" className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800">تعذر تحميل أرقام العمولات — الأرقام أدناه غير مكتملة.</div>
      )}
      {financialSubTab === 'commissions' && (
        <FinancialCommissionsPanel
          commissionViewMode={commissionViewMode}
          setCommissionViewMode={setCommissionViewMode}
          commissionMonth={commissionMonth}
          setCommissionMonth={setCommissionMonth}
          commissionFrom={commissionFrom}
          setCommissionFrom={setCommissionFrom}
          commissionTo={commissionTo}
          setCommissionTo={setCommissionTo}
          commissionsData={commissionsData}
          rangeMonths={rangeMonths}
          rangeCommissionsData={rangeCommissionsData}
        />
      )}

      {/* ─── Payment Proofs sub-tab ─── */}
      {financialSubTab === 'proofs' && (
        <PaymentProofsPanel
          allProofs={allProofs}
          proofsLoading={proofsLoading}
          proofFilter={proofFilter}
          setProofFilter={setProofFilter}
          pendingProofsCount={pendingProofsCount}
          proofCounts={proofCounts}
          moreProofs={moreProofs}
          loadOlderProofs={loadOlderProofs}
          loadAllProofs={loadAllProofs}
          proofImages={proofImages}
          loadProofImg={loadProofImg}
          reviewingProofId={reviewingProofId}
          setReviewingProofId={setReviewingProofId}
          proofsReviewerNote={proofsReviewerNote}
          setProofsReviewerNote={setProofsReviewerNote}
          proofsReviewLoading={proofsReviewLoading}
          handleProofReview={handleProofReview}
        />
      )}

      {/* ─── Aging Report Tab ─── */}
      {financialSubTab === 'aging' && (
        <AgingReportPanel branchFilter={branchFilter} toEGP={toEGP} exportCSV={exportCSV} />
      )}

      {/* ─── Outstanding Balances Tab ─── */}
      {financialSubTab === 'outstanding' && <OutstandingPanel notify={notify} />}

      {financialSubTab === 'reconciliation' && <ReconciliationPanel branchFilter={branchFilter} showRepairs={isAdmin} />}

      {/* ── Audit Log ─────────────────────────────────────────────────── */}
      {financialSubTab === 'audit' && <AuditLogPanel />}


      {/* ── Period Closing ──────────────────────────────────────────────── */}
      {financialSubTab === 'period_closing' && (
        <PeriodClosingPanel notify={notify} />
      )}
    </div>
  );
}
