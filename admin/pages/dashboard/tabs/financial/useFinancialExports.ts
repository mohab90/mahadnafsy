import { mysqlAdmin } from '../../../../lib/mysqlapi';
import type { ExpenseItem } from '../../../../types';
import { exportExpensesPdfReport, exportFullFinancialReport, exportPaymentsCsv } from './financialExports';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

/**
 * The three exports of the books. Every row comes from the server (the whole payments table, or the branch's own; every expense); a failed read makes no file.
 */
export function useFinancialExports(opts: {
  branchFilter?: string;
  content: Record<string, string>;
  ledgerAllPnl: { totalRevenue: number; totalExpenses: number; netProfit: number; margin: number } | null;
  allExpenses: (wholeScope?: boolean) => Promise<ExpenseItem[]>;
  notify: NotifyFn;
}) {
  const { branchFilter, content, ledgerAllPnl, allExpenses, notify } = opts;
  const paymentsFile = () => mysqlAdmin.adminDownloadCsv(`/admin/export/payments${branchFilter ? `?branch=${encodeURIComponent(branchFilter.toUpperCase())}` : ''}`);
  const exportFullReport = async () => {
    if (!ledgerAllPnl) return notify('error', 'تعذر التصدير: دفتر الأستاذ غير متاح.');
    try {
      exportFullFinancialReport({ content, paymentsCsv: await paymentsFile(), expenses: await allExpenses(true), officialTotals: ledgerAllPnl });
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر تصدير التقرير المالي.');
    }
  };
  const exportPaymentsExcel = async () => {
    try { exportPaymentsCsv(await paymentsFile()); }
    catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر تصدير المدفوعات.'); }
  };
  const exportExpensesPDF = async () => {
    try { exportExpensesPdfReport(await allExpenses(true)); }
    catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر تصدير المصروفات.'); }
  };
  return { exportFullReport, exportPaymentsExcel, exportExpensesPDF };
}
