import React, { useCallback, useEffect, useMemo, useRef, useState, type SetStateAction } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { cairoDateOnly, cairoMonthOnly, cairoDay, cairoMonthStart } from '../../../../shared/cairoDate';
import {
  Plus, TrendingUp,
} from 'lucide-react';
import { FINANCIAL_SCREENS, FinancialSubTabs } from './financial/FinancialSubTabs';
import { ReceiptGapsAlert } from './daqqi/ReceiptGapsAlert';
import { PaymobPaymentsPanel } from './financial/PaymobPaymentsPanel';
import { PaymentsRegister } from './financial/PaymentsRegister';
import { useFinancialCommissionsData } from './financial/useFinancialCommissionsData';
import { useRevenueBreakdown } from './financial/useRevenueBreakdown';
import { usePaymentProofsReview } from './financial/usePaymentProofsReview';
import { exportCSV, exportExpensesPdfReport, exportFullFinancialReport, exportPaymentsExcelReport } from './financial/financialExports';
import { useSiteData } from '../../../context/SiteDataContext';
import { hasPermission } from '../../../constants/permissions';
import type { PermissionKey, RoleKey } from '../../../constants/permissions';
import { useSubscriberStats } from '../hooks/useSubscriberStats';
import { mysqlAdmin } from '../../../lib/mysqlapi';
import type { PaymentHistoryEntry, ExpenseItem, OrderItem, SubscriberItem } from '../../../types';
import { useBranchAccounting } from './financial/useBranchAccounting';
import { fetchClientsByIds } from '../useClientsByIds';
import { BRANCH_SUB_TABS, branchMatches, type FinancialSubTab } from './financial/financialTabUtils';
import SalaryPayoutsPanel from './financial/SalaryPayoutsPanel';
import LecturerAccountsPanel from './financial/LecturerAccountsPanel';
import { useExpensesPage } from './financial/useExpensesPage';
import { useAggregateFinance } from '../../../hooks/useAggregateFinance';
import { blankPaymentDraft, type PaymentDraft } from '../../../components/PaymentModal';
import { usePaymentBoxesWithHistory } from '../../../lib/paymentMethods';
import { normalizeOrders } from '../../../context/site-data-hooks/normalizeOrders';
import { bookingTierFields } from '../../../lib/bookingIdentity';
type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

const AgingReportPanel = React.lazy(() => import('./financial/AgingReportPanel').then(module => ({ default: module.AgingReportPanel })));
const AuditLogPanel = React.lazy(() => import('./financial/AuditLogPanel').then(module => ({ default: module.AuditLogPanel })));
const FinancialBudgetPanel = React.lazy(() => import('./financial/FinancialBudgetPanel'));
const FinancialCockpitPanel = React.lazy(() => import('./financial/FinancialCockpitPanel'));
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
const PaymentReviewPanel = React.lazy(() => import('./financial/PaymentReviewPanel').then(module => ({ default: module.PaymentReviewPanel })));
const PeriodClosingPanel = React.lazy(() => import('./FinancialPanels').then(module => ({ default: module.PeriodClosingPanel })));
const FinanceAdvancesPanel = React.lazy(() => import('./hr-sections/HrAdvancesPanel'));
const FinanceOperationsPanel = React.lazy(() => import('./financial/FinanceOperationsPanel'));
const FinancialStatementPanel = React.lazy(() => import('./financial/FinancialStatementPanel'));

/**
 * The books. The lists it reads — the clients — are handed in (the orders and the expenses come from the server, a page or a sum at a time): «الحسابات» (FinancialMainTab)
 * reads the context's, «حسابات الدقي» (FinancialBranchTab) holds no list of clients at all and asks the server for
 * what it shows of them (useBranchAccounting, the payment search).
 */
export default function FinancialTab({ notify, branchFilter, subscribers: _allSubscribers }: {
  notify: NotifyFn; branchFilter?: string; subscribers: SubscriberItem[];
}) {
  const {
    recordSubscriberPayment, reloadSubscribers, staffMembers,
    addExpense, updateExpense, deleteExpense, content, setContentValue, courses,
    authUser, isAdmin, currentStaff,
  } = useSiteData();
  // The branch's books ask the server for the few clients they show: the plans, the payments waiting for review.
  const branchAccounting = useBranchAccounting(branchFilter);

  // POST /api/admin/fx-rates/refresh is requirePermission('manage_financial'),
  // and محاسبة الدقي opens on manage_daqqi — so reception_daqqi was shown a
  // refresh button that answered 403 every time.
  // From the context: staffMembers is empty for the ten roles that cannot read
  // the staff list, and this used to search it alone.
  const currentStaffForFx = currentStaff;
  const canManageFinancial = isAdmin || hasPermission(
    currentStaffForFx ? {
      role: currentStaffForFx.role as RoleKey,
      permissions: currentStaffForFx.permissions as PermissionKey[] | undefined,
    } : null,
    'manage_financial',
  );
  // This screen does not load the subscriber table, so counting the array here
  // reported the first page — 500 against a real 1,361.
  const subscriberStats = useSubscriberStats();

  // Apply branch filter: daqqi_accounting passes branchFilter='daqqi' to restrict data to that branch only
  const subscribers = branchFilter ? _allSubscribers.filter(s => branchMatches(s.branch, branchFilter)) : _allSubscribers;
  // Expense management state
  const [expenseCategories, setExpenseCategories] = useState<string[]>(['أخرى']);
  useEffect(() => {
    let cancelled = false;
    mysqlAdmin.adminGet<{ code: string; label: string }[]>('/admin/expense-categories')
      .then(rows => { if (!cancelled && Array.isArray(rows) && rows.length) setExpenseCategories(rows.map(row => row.label)); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);
  const [expenseDraft, setExpenseDraft] = useState<Omit<ExpenseItem, 'id' | 'createdAt'>>({
    category: 'أخرى', description: '', amount: 0, currency: 'EGP',
    date: cairoDateOnly(), receiptUrl: '',
  });
  const [editingExpenseId, setEditingExpenseId] = useState('');
  const [isExpenseFormOpen, setIsExpenseFormOpen] = useState(false);
  const [expenseDateFrom, setExpenseDateFrom] = useState('');
  const [expenseDateTo, setExpenseDateTo] = useState('');
  const [expenseCategoryFilter, setExpenseCategoryFilter] = useState<string>('all');
  // A branch's books open on its boxes; the main books on the cockpit — unless
  // the address names a screen: /dashboard/financial/<screen>. The screen is in
  // the URL so a refresh, the back button and a shared link land on it.
  // An account that sees only its own clients' money (the collection desk) has no books to read: the cockpit, the boxes, the P&L and the receipt gaps answer 403 for it.
  const aggregate = useAggregateFinance();
  const navigate = useNavigate();
  const { tab: routeTab, param: routeScreen } = useParams<{ tab?: string; param?: string }>();
  // A box opened from «الخزائن» travels in the address (?method=&from=&to=): every step through the panel rebuilds the screen (App.tsx keys its error boundary on the path), so state set here would be gone before the register drew.
  const [registerQuery] = useSearchParams();
  const orderMethodFilter = registerQuery.get('method') || '';
  const registerRange = { from: registerQuery.get('from') || undefined, to: registerQuery.get('to') || undefined };
  const screenAllowed = useCallback((screen?: string): screen is FinancialSubTab =>
    !!screen && (FINANCIAL_SCREENS as string[]).includes(screen) && (!branchFilter || BRANCH_SUB_TABS.includes(screen as FinancialSubTab))
      && (aggregate || (screen !== 'cockpit' && screen !== 'boxes')), [branchFilter, aggregate]);
  const defaultScreen: FinancialSubTab = !aggregate ? 'overview' : branchFilter ? 'boxes' : 'cockpit';
  const [financialSubTab, setFinancialSubTabState] = useState<FinancialSubTab>(() => (screenAllowed(routeScreen) ? routeScreen : defaultScreen));
  useEffect(() => {
    setFinancialSubTabState(screenAllowed(routeScreen) ? routeScreen : defaultScreen);
  }, [routeScreen, screenAllowed, defaultScreen]);
  const subTabRef = useRef(financialSubTab);
  subTabRef.current = financialSubTab;
  const expensePage = useExpensesPage({
    branch: branchFilter, category: expenseCategoryFilter, from: expenseDateFrom, to: expenseDateTo,
    enabled: financialSubTab === 'expenses' || financialSubTab === 'overview' || financialSubTab === 'pl',
    pageSize: financialSubTab === 'expenses' ? 100 : 1,
  });
  const setFinancialSubTab = useCallback((next: SetStateAction<FinancialSubTab>) => {
    const value = typeof next === 'function' ? next(subTabRef.current) : next;
    if (value === subTabRef.current) return;
    setFinancialSubTabState(value);
    if (routeTab) navigate(`/dashboard/${routeTab}/${value}`);
  }, [navigate, routeTab]);
  const branchName = branchFilter === 'tagamoa' ? 'التجمع' : 'الدقي';
  const {
    allProofs,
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

  // ── FX rates refresh ──
  const [fxRefreshing, setFxRefreshing] = useState(false);
  const refreshFxRates = async () => {
    setFxRefreshing(true);
    try {
      const r = await mysqlAdmin.adminPost<{ ok: boolean; sar_to_egp: number; usd_to_egp: number }>('/admin/fx-rates/refresh', {});
      if (r && (r as { ok?: boolean }).ok) {
        setContentValue('exchange.sar_to_egp', String((r as { sar_to_egp: number }).sar_to_egp));
        setContentValue('exchange.usd_to_egp', String((r as { usd_to_egp: number }).usd_to_egp));
        notify('success', `تم تحديث أسعار الصرف: 1 ر.س = ${(r as { sar_to_egp: number }).sar_to_egp} ج.م، 1 $ = ${(r as { usd_to_egp: number }).usd_to_egp} ج.م`);
      }
    } catch { notify('error', 'فشل تحديث أسعار الصرف'); }
    finally { setFxRefreshing(false); }
  };

  // ── خزنة date filter ──
  const currentMonth = cairoMonthOnly();
  const [vaultMonth, setVaultMonth] = useState(currentMonth);
  const breakdown = useRevenueBreakdown(vaultMonth, branchFilter, financialSubTab === 'overview' || financialSubTab === 'pl' || financialSubTab === 'monthly');

  // ── Global date range filter (for overview / P&L) ──
  const [globalDateFrom, setGlobalDateFrom] = useState('');
  const [globalDateTo, setGlobalDateTo] = useState('');
  type LedgerPnl = { totalRevenue: number; totalExpenses: number; netProfit: number; margin: number };
  const [ledgerAllPnl, setLedgerAllPnl] = useState<LedgerPnl | null>(null);
  const [ledgerFilteredPnl, setLedgerFilteredPnl] = useState<LedgerPnl | null>(null);
  const [ledgerLoading, setLedgerLoading] = useState(true);
  React.useEffect(() => {
    if (!aggregate) { setLedgerLoading(false); return undefined; }
    let active = true;
    setLedgerLoading(true);
    const today = cairoDateOnly();
    const filteredFrom = globalDateFrom || '2000-01-01';
    const filteredTo = globalDateTo || today;
    Promise.all([
      mysqlAdmin.getFinancialPnl('2000-01-01', today, branchFilter || undefined),
      mysqlAdmin.getFinancialPnl(filteredFrom, filteredTo, branchFilter || undefined),
    ]).then(([allPnl, filteredPnl]) => {
      if (!active) return;
      setLedgerAllPnl(allPnl);
      setLedgerFilteredPnl(filteredPnl);
    }).catch(() => {
      if (!active) return;
      setLedgerAllPnl(null);
      setLedgerFilteredPnl(null);
    }).finally(() => {
      if (active) setLedgerLoading(false);
    });
    return () => { active = false; };
  }, [branchFilter, globalDateFrom, globalDateTo, aggregate]);

  // The online orders the two reports list are asked for when a report is asked for, not downloaded with the screen. A branch's books hold none.
  const ordersForExport = async () => (branchFilter ? [] : normalizeOrders(await mysqlAdmin.listAllOrders(2000)));
  const exportFullReport = async () => {
    if (!ledgerAllPnl) return notify('error', 'تعذر التصدير: دفتر الأستاذ غير متاح.');
    try {
      exportFullFinancialReport({ content, orders: await ordersForExport(), subscribers, expenses: await expensePage.all(true), officialTotals: ledgerAllPnl });
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر تصدير التقرير المالي.');
    }
  };
  const exportPaymentsExcel = async () => {
    try { exportPaymentsExcelReport({ content, orders: await ordersForExport(), subscribers }); }
    catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر تصدير المدفوعات.'); }
  };
  const exportExpensesPDF = async () => {
    try { exportExpensesPdfReport(await expensePage.all(true)); }
    catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر تصدير المصروفات.'); }
  };

  const pendingReviewCount = branchFilter
    ? branchAccounting.pendingReview
    : subscribers.flatMap(s => s.paymentHistory ?? []).filter(p => p.status === 'pending').length;
  const [isIncomeFormOpen, setIsIncomeFormOpen] = useState(false);
  const [commissionMonth, setCommissionMonth] = useState(cairoMonthOnly());
  const [commissionFrom, setCommissionFrom] = useState(() => cairoMonthStart(2).slice(0, 7));
  const [commissionTo, setCommissionTo] = useState(cairoMonthOnly());
  const [commissionViewMode, setCommissionViewMode] = useState<'single' | 'range'>('single');
  const [incomeSubjectId, setIncomeSubjectId] = useState('');
  const [incomeDraft, setIncomeDraft] = useState<PaymentDraft>(blankPaymentDraft);

  // Who the money is for. The picker lives inside the shared screen now, so
  // this is just the chosen row.
  const incomeSubjectOptions = subscribers.map(sub => ({ id: sub.id, name: sub.name, clientCode: sub.clientCode }));
  // The branch's books search the server for the client while the person types, and read the one picked.
  const [incomeClient, setIncomeClient] = useState<SubscriberItem | null>(null);
  const searchIncomeClients = useCallback(async (term: string) => {
    const query = new URLSearchParams({ limit: '30', branch: branchFilter || '' });
    if (term) query.set('q', term);
    const rows = await mysqlAdmin.adminGet<SubscriberItem[]>(`/staff/subscribers?${query.toString()}`);
    return rows.map(row => ({ id: row.id, name: row.name, clientCode: row.clientCode }));
  }, [branchFilter]);
  const pickIncomeClient = (id: string) => {
    setIncomeSubjectId(id);
    setIncomeClient(null);
    if (id) fetchClientsByIds([id]).then(rows => setIncomeClient(rows[0] ?? null)).catch(() => setIncomeClient(null));
  };
  const incomeSubject = (() => {
    const sub = branchFilter ? incomeClient : subscribers.find(candidate => candidate.id === incomeSubjectId);
    if (!sub) return { id: branchFilter ? incomeSubjectId : '', name: '' };
    return {
      id: sub.id, name: sub.name, phone: sub.phone, email: sub.email, branch: sub.branch,
      enrolledCourseIds: sub.enrolledCourseIds,
      paymentHistory: sub.paymentHistory,
      extraCertificateRequests: sub.extraCertificateRequests,
    };
  })();

  // PaymentModal owns closing and the receipt; this only saves.
  const handleAddIncome = async (draft: PaymentDraft) => {
    const sub = branchFilter ? incomeClient : subscribers.find(candidate => candidate.id === incomeSubjectId);
    if (!sub) throw new Error('اختر العميل أولاً');
    const entry: PaymentHistoryEntry = {
      id: `inc-${Date.now()}`,
      amount: Number(draft.amount) || 0,
      currency: draft.currency,
      note: draft.note || undefined,
      // The transaction number is a field of the payment (unique), not note text.
      transactionId: draft.transactionId || undefined,
      paymentMethod: draft.paymentMethod || undefined,
      fromAccountNumber: draft.fromAccountNumber || undefined,
      senderName: draft.senderName || undefined,
      source: 'staff' as const,
      paymentType: draft.paymentType,
      courseId: draft.courseId?.startsWith('bundle:') ? undefined : (draft.courseId || undefined),
      bundleId: draft.courseId?.startsWith('bundle:') ? draft.courseId.slice(7) : undefined,
      courseExpected: Number(draft.customExpected) || undefined,
      isInstallment: draft.bookingType === 'installment',
      at: draft.date,
    };
    // The branch tier and the client's real name (lib/bookingIdentity.ts); the server prices it.
    const tierFields = draft.bookingType === 'new_booking' ? bookingTierFields(draft) : {};
    const result = await recordSubscriberPayment(sub.id, { ...entry, ...tierFields } as unknown as Record<string, unknown>);
    notify(
      result.approvalRequired ? 'info' : 'success',
      result.approvalRequired
        ? 'تم تسجيل الدفعة كمعلّقة وتنتظر اعتماد الإدارة المالية.'
        : 'تم تسجيل الدخل وحفظ القيد المحاسبي بنجاح.',
    );
  };

  const today = cairoDateOnly();
  const subscribersWithPlans = branchFilter ? branchAccounting.clientsWithPlans : subscribers.filter(s => (s.installmentPlans?.length ?? 0) > 0);

  const fxUpdatedAt = new Date(content['exchange.updated_at'] || '').getTime();
  const fxFresh = Number.isFinite(fxUpdatedAt)
    && fxUpdatedAt <= Date.now()
    && Date.now() - fxUpdatedAt <= 48 * 3600000;
  const sarRate = fxFresh ? Number(content['exchange.sar_to_egp']) || 0 : 0;
  const usdRate = fxFresh ? Number(content['exchange.usd_to_egp']) || 0 : 0;
  const toEGP = (amt: number, cur: string) => cur === 'EGP' ? amt : cur === 'SAR' ? amt * sarRate : amt * usdRate;
  // Official financial statements are ledger-only. Never replace an unavailable
  // ledger with browser-derived order/payment totals that can diverge by role.
  const totalRevenueEGP = ledgerAllPnl?.totalRevenue ?? 0;
  const totalExpensesEGP = ledgerAllPnl?.totalExpenses ?? 0;
  const netProfitEGP = ledgerAllPnl?.netProfit ?? 0;
  const profitMargin = ledgerAllPnl?.margin ?? 0;

  // ── فلتر فترة زمنية للنظرة العامة / الأرباح والخسائر ──
  const isGlobalFiltered = !!(globalDateFrom || globalDateTo);
  const gRevenue = ledgerFilteredPnl?.totalRevenue ?? 0;
  const gExpenses = ledgerFilteredPnl?.totalExpenses ?? 0;
  const gProfit = ledgerFilteredPnl?.netProfit ?? 0;
  const gMargin = ledgerFilteredPnl?.margin ?? 0;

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
  const saveAndReload = <A extends unknown[]>(action: (...args: A) => Promise<void>) => async (...args: A) => { await action(...args); await expensePage.reload(); };
  // الإعدادات › فئات المصاريف — the list was saved there and never read here.
  const EXPENSE_CATS = expenseCategories;
  const expenseBranch = branchFilter === 'tagamoa' ? 'TAGAMOA' : branchFilter ? 'DAQQI' : null;

  // the last twelve months, newest first, online and desk (the database's)
  const monthlyRevenue: Array<[string, { online: number; manual: number }]> = (breakdown?.monthly ?? []).map(row => [row.month, { online: row.online, manual: row.manual }] as [string, { online: number; manual: number }]).reverse();

  const { commissionsData, rangeMonths, rangeCommissionsData } = useFinancialCommissionsData(
    staffMembers,
    subscribers,
    commissionMonth,
    commissionFrom,
    commissionTo,
    toEGP,
  );

  // One function for the life of the screen. Written inline it was new on every
  // render, and the panels below reload when their notify changes: a refused
  // request raised a toast, the toast re-rendered this screen, the new notify
  // reloaded the panel — 177 requests to the cockpit in one minute on 30 Sep 2026.
  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  const notifyLegacy = useCallback((msg: string, type?: 'success' | 'error') => notifyRef.current(type || 'info', msg), []);

  return (
    <div className="space-y-5">
      {/* «المفروض يظهر اي تنبيه في حسابات الدقي والحسابات الرئيسية»: a break in a branch's receipt
          numbers is said where its money is kept — the branch's own accounts for that branch, the
          main accounts for every branch — and nowhere else. Nothing is drawn while the run is whole. */}
      {aggregate && <ReceiptGapsAlert branch={branchFilter ? branchFilter.toUpperCase() : undefined} />}
      {/* Branch filter banner */}
      {branchFilter && (
        <div className="flex items-center gap-3 bg-amber-50 border border-amber-200 rounded-2xl px-5 py-3">
          <span className="text-2xl">🏢</span>
          <div>
            <p className="font-bold text-amber-800 text-sm">محاسبة فرع {branchName} فقط</p>
            <p className="text-xs text-amber-600">البيانات مفلترة على المشتركين المسجلين في فرع {branchName} · المدفوعات اليدوية فقط (الأونلاين يُحسب في النظام المحاسبي الرئيسي)</p>
          </div>
          <span className="mr-auto text-xs font-bold text-amber-700 bg-amber-100 border border-amber-200 px-3 py-1 rounded-lg">{subscriberStats?.total ?? subscribers.length} مشترك</span>
        </div>
      )}
      {/* Title and quick actions, then the section tabs on their own row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold text-gray-900">{branchFilter ? `حسابات فرع ${branchName}` : 'الحسابات'}</h2>
          <p className="text-xs text-gray-500">الفلوس الداخلة والخارجة، المديونيات، الدفاتر والتقارير.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {/* FX Rates widget — the main books' only: a branch takes pounds,
              and «ليه بيظهرله فلوس بالريال» was this. */}
          {!branchFilter && <div className="flex items-center gap-2 bg-gray-50 border border-gray-200 rounded-xl px-3 py-1.5 text-xs">
            <span className="text-gray-500">ر.س =</span>
            <span className={`font-bold ${fxFresh ? 'text-gray-800' : 'text-red-600'}`}>{fxFresh ? `${sarRate} ج.م` : 'غير متاح'}</span>
            <span className="text-gray-400">|</span>
            <span className="text-gray-500">$ =</span>
            <span className={`font-bold ${fxFresh ? 'text-gray-800' : 'text-red-600'}`}>{fxFresh ? `${usdRate} ج.م` : 'غير متاح'}</span>
            {canManageFinancial && <button onClick={refreshFxRates} disabled={fxRefreshing} title="تحديث أسعار الصرف من الإنترنت"
              className="mr-1 p-1 rounded-lg hover:bg-gray-200 transition disabled:opacity-50">
              {fxRefreshing
                ? <span className="w-3 h-3 border border-gray-400 border-t-transparent rounded-full animate-spin inline-block" />
                : <TrendingUp size={12} className="text-emerald-600" />}
            </button>}
          </div>}
          <button
            onClick={() => { setIsIncomeFormOpen(true); setIncomeSubjectId(''); setIncomeClient(null); setIncomeDraft(blankPaymentDraft()); }}
            className="flex items-center gap-1.5 bg-emerald-600 text-white px-3 py-2 rounded-xl text-sm font-bold hover:bg-emerald-700 transition">
            <Plus size={14} /> إضافة دخل
          </button>
          <button
            onClick={() => { setFinancialSubTab('expenses'); setIsExpenseFormOpen(true); setEditingExpenseId(''); setExpenseDraft({ category: EXPENSE_CATS[0] || 'أخرى', description: '', amount: 0, currency: 'EGP', date: cairoDateOnly(), receiptUrl: '', branchType: expenseBranch || 'ONLINE_EGYPT' }); }}
            className="flex items-center gap-1.5 bg-red-600 text-white px-3 py-2 rounded-xl text-sm font-bold hover:bg-red-700 transition">
            <Plus size={14} /> إضافة مصروف
          </button>
        </div>
      </div>
      <FinancialSubTabs
        activeTab={financialSubTab}
        allowed={aggregate ? (branchFilter ? BRANCH_SUB_TABS : undefined) : (branchFilter ? BRANCH_SUB_TABS : FINANCIAL_SCREENS).filter(screen => screen !== 'cockpit' && screen !== 'boxes')}
        pendingProofsCount={pendingProofsCount}
        pendingReviewCount={pendingReviewCount}
        onChange={setFinancialSubTab}
        onOpenProofs={() => { if (!allProofs) loadAllProofs(); }}
      />

      {/* «تسجيل دخل» is a customer payment like any other. It had its own
          eleven-field form here — the same fields as the shared screen, minus
          the discount and the receipt — so the accountant saw a different
          dialog from the one the desk uses for the same money. */}
      {isIncomeFormOpen && (
        <PaymentModal
          mode="subscriber"
          subject={incomeSubject}
          subjectOptions={branchFilter ? undefined : incomeSubjectOptions}
          subjectSearch={branchFilter ? searchIncomeClients : undefined}
          onSubjectChange={(id) => (branchFilter ? pickIncomeClient(id) : setIncomeSubjectId(id))}
          draft={incomeDraft}
          setDraft={setIncomeDraft}
          onSubmit={handleAddIncome}
          onClose={() => { setIsIncomeFormOpen(false); setIncomeSubjectId(''); setIncomeDraft(blankPaymentDraft()); }}
        />
      )}

      {financialSubTab === 'boxes' && <BoxesReportPanel branch={branchFilter || undefined} />}
      {financialSubTab === 'statement' && <FinancialStatementPanel branchFilter={branchFilter} onOpen={tab => setFinancialSubTab(branchFilter && !BRANCH_SUB_TABS.includes(tab) ? 'aging' : tab)} />}

      {financialSubTab === 'cockpit' && (
        <FinancialCockpitPanel
          notify={notifyLegacy}
          branch={branchFilter || undefined}
          onNavigate={(tab) => {
            if (tab === 'proofs' && !allProofs) loadAllProofs();
            setFinancialSubTab(tab as typeof financialSubTab);
          }}
        />
      )}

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
        <PaymentsRegister branch={branchFilter || undefined} initialMethod={orderMethodFilter || undefined} initialFrom={registerRange.from} initialTo={registerRange.to} />
      )}

      {/* Expenses sub-tab */}
      {financialSubTab === 'expenses' && (
        <FinancialExpensesPanel
          expenseDraft={expenseDraft}
          setExpenseDraft={setExpenseDraft}
          expenseCategories={EXPENSE_CATS}
          fixedBranch={expenseBranch}
          editingExpenseId={editingExpenseId}
          setEditingExpenseId={setEditingExpenseId}
          isExpenseFormOpen={isExpenseFormOpen}
          setIsExpenseFormOpen={setIsExpenseFormOpen}
          expenseCategoryFilter={expenseCategoryFilter}
          setExpenseCategoryFilter={setExpenseCategoryFilter}
          expenseDateFrom={expenseDateFrom}
          setExpenseDateFrom={setExpenseDateFrom}
          expenseDateTo={expenseDateTo}
          setExpenseDateTo={setExpenseDateTo}
          filteredExpenses={filteredExpenses}
          matchingCount={expensePage.total}
          filteredTotalEGP={filteredExpensesEGP}
          loadMoreExpenses={expensePage.more}
          loadAllMatching={() => expensePage.all()}
          expensesError={expensePage.error}
          exportCSV={exportCSV}
          addExpense={saveAndReload(addExpense)}
          updateExpense={saveAndReload(updateExpense)}
          deleteExpense={saveAndReload(deleteExpense)}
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
          subscribersWithPlans={subscribersWithPlans}
          today={today}
          toEGP={toEGP}
          exportCSV={exportCSV}
        />
      )}
      {!ledgerLoading && (!ledgerAllPnl || !ledgerFilteredPnl) && (
        <div className="rounded-2xl border border-red-300 bg-red-50 px-5 py-3 text-sm text-red-800">
          تعذر تحميل الدفتر المحاسبي. تم إيقاف عرض الإجماليات الرسمية بدل استخدام أرقام محلية غير معتمدة. أعد المحاولة بعد استعادة اتصال الـAPI/قاعدة البيانات.
        </div>
      )}

      {financialSubTab === 'monthly' && <MonthlyRevenuePanel monthlyRevenue={monthlyRevenue} />}

      {/* ─── Commissions sub-tab ─── */}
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

      {financialSubTab === 'reconciliation' && <ReconciliationPanel branchFilter={branchFilter} />}

      {/* ── Audit Log ─────────────────────────────────────────────────── */}
      {financialSubTab === 'audit' && <AuditLogPanel />}

      {financialSubTab === 'review' && <PaymentReviewPanel notify={notify} branchFilter={branchFilter} subscribers={subscribers} reloadSubscribers={reloadSubscribers} actorEmail={authUser?.email} sarRate={sarRate} usdRate={usdRate} />}

      {/* ── Period Closing ──────────────────────────────────────────────── */}
      {financialSubTab === 'period_closing' && (
        <PeriodClosingPanel notify={notify} />
      )}
    </div>
  );
}
