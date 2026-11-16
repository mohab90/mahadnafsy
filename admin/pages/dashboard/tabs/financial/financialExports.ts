import { exportToPDF, fmtCurrency, fmtDate } from '../../../../lib/exportUtils';
import { cairoDateOnly } from '../../../../../shared/cairoDate';
import type { ExpenseItem } from '../../../../types';
import { toCsv, downloadCsv, downloadCsvText, type CsvValue } from '../../../../../shared/csv';

type ContentMap = Record<string, string>;

const toEgpWith = (content: ContentMap) => {
  const rates = {
    SAR: Number(content['exchange.sar_to_egp']),
    USD: Number(content['exchange.usd_to_egp']),
  };
  const updatedAt = new Date(content['exchange.updated_at'] || '').getTime();
  const fresh = Number.isFinite(updatedAt) && Date.now() - updatedAt <= 48 * 3600000 && updatedAt <= Date.now();
  return (amount: number, currency: string) => {
    const normalized = String(currency || 'EGP').toUpperCase();
    if (normalized === 'EGP') return amount;
    if (!fresh || !['SAR', 'USD'].includes(normalized) || !Number.isFinite(rates[normalized as 'SAR' | 'USD'])) {
      throw new Error(`لا يمكن تصدير ${normalized} بدون سعر صرف حديث ومعتمد`);
    }
    return amount * rates[normalized as 'SAR' | 'USD'];
  };
};

export const exportCSV = (filename: string, rows: string[][], headers: string[]) =>
  downloadCsv(filename, [headers, ...rows]);

/**
 * «CSV شامل»: the ledger's official totals, EVERY payment on the books (the server's file — GET /api/admin/export/payments, all of it, not the last 2,000 orders and
 * the first 500 clients' payments it was made of) and the expenses.
 */
export function exportFullFinancialReport(params: {
  content: ContentMap;
  paymentsCsv: string;
  expenses: ExpenseItem[];
  officialTotals: { totalRevenue: number; totalExpenses: number; netProfit: number; margin: number };
}) {
  const { content, paymentsCsv, expenses, officialTotals } = params;
  const toEGP = toEgpWith(content);
  const sections: string[] = [];
  // Several tables stacked in one file, separated by a blank line — so the
  // rows are turned into text here and handed over as text.
  const row = (...cols: CsvValue[]) => toCsv([cols]);

  expenses.forEach(expense => { toEGP(expense.amount, expense.currency); });
  sections.push('=== ملخص مالي ===');
  sections.push(row('الإيرادات الإجمالية (ج.م)', 'المصروفات الإجمالية (ج.م)', 'صافي الربح (ج.م)', 'هامش الربح %'));
  sections.push(row(
    Math.round(officialTotals.totalRevenue),
    Math.round(officialTotals.totalExpenses),
    Math.round(officialTotals.netProfit),
    `${officialTotals.margin}%`,
  ));
  sections.push('');

  sections.push('=== المدفوعات (كل الدفعات) ===');
  sections.push(paymentsCsv.trimEnd());
  sections.push('');

  sections.push('=== المصروفات ===');
  sections.push(row('التاريخ', 'الفئة', 'الوصف', 'المبلغ', 'العملة', 'المبلغ المحوّل (ج.م)'));
  for (const expense of expenses) {
    sections.push(row(expense.date, expense.category, expense.description, expense.amount, expense.currency, Math.round(toEGP(expense.amount, expense.currency))));
  }

  downloadCsvText(`تقرير-مالي-شامل-${cairoDateOnly()}`, sections.join(String.fromCharCode(10)));
}

/** «CSV — كل المدفوعات»: the server's file of every payment, as it came. */
export function exportPaymentsCsv(paymentsCsv: string) {
  downloadCsvText(`المدفوعات-${cairoDateOnly()}`, paymentsCsv);
}

export function exportExpensesPdfReport(expenses: ExpenseItem[]) {
  const rows = expenses.map(expense => ({
    date: fmtDate(expense.date),
    category: expense.category,
    description: expense.description,
    amount: fmtCurrency(expense.amount, expense.currency),
    currency: expense.currency,
  }));

  void exportToPDF(rows, [
    { header: 'التاريخ', key: 'date', width: 14 },
    { header: 'الفئة', key: 'category', width: 16 },
    { header: 'الوصف', key: 'description', width: 40 },
    { header: 'المبلغ', key: 'amount', width: 18 },
  ], {
    filename: `المصروفات-${cairoDateOnly()}`,
    title: 'تقرير المصروفات',
    subtitle: `إجمالي: ${expenses.length} بند`,
  });
}
