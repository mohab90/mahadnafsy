// Expenses and the financial statements. Spread into mysqlAdmin (lib/mysqlapi.ts); the names of the calls are unchanged.
import { apiFetch, A, post, patch, del } from './transport';
import type { ExpensesPage, AR } from '../apiTypes';

export const financeApi = {
  listAllExpenses:         ()             => apiFetch<AR[]>('/admin/expenses', {}, A),
  // The expenses screen, a page at a time, with the figures the database adds up over the whole scope (api/routes/admin-operations.js).
  getExpensesPage:         (query: { limit?: number; offset?: number; category?: string; from?: string; to?: string; branch?: string; number?: string }): Promise<ExpensesPage> => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== '' && value !== 'all') params.set(key, String(value));
    return apiFetch<ExpensesPage>(`/admin/expenses/page?${params}`, {}, A);
  },
  getFinancialPnl: (from: string, to: string, branch?: string) =>
    apiFetch<{ from: string; to: string; branch: string | null; branchId: string | null; totalRevenue: number; totalExpenses: number; netProfit: number; margin: number }>(
      `/admin/financial/pnl?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}${branch ? `&branch=${encodeURIComponent(branch)}` : ''}`,
      {},
      A,
    ),
  getFinancialBalanceSheet: (asOf: string) =>
    apiFetch<{
      asOf: string;
      branch: string | null;
      assets: { cashAndEquivalents: number; totalRevenue: number; totalAssets: number };
      liabilities: { outstandingReceivables: number; totalLiabilities: number };
      equity: { retainedEarnings: number; contributedEquity: number; totalEquity: number };
      summary: { totalRevenue: number; totalExpenses: number; totalRefunds: number; netPosition: number; ledgerImbalance: number };
    }>(`/admin/financial/balance-sheet?asOf=${encodeURIComponent(asOf)}`, {}, A),
  getFinancialCashFlow: (from: string, to: string) =>
    apiFetch<{
      period: { from: string; to: string };
      branch: string | null;
      operating: { inflows: number; outflows: number; refunds: number; netOperatingCashFlow: number };
      monthly: Array<{ month: string; revenue: number; refunds: number; expenses: number; netCashFlow: number }>;
    }>(`/admin/financial/cash-flow?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, {}, A),
  // ── Expenses ──
  saveExpense:   (o: AR) => post('/admin/expenses', o),
  updateExpense: (o: AR) => patch(`/admin/expenses/${o.id}`, o),
  deleteExpense: (id: string) => del(`/admin/expenses/${id}`),
};
