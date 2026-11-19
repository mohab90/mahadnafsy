// «سجل المدفوعات»'s data: a page of the register from the server (GET /admin/finance/payments-register — filtered, counted and paged there, so it does not depend
// on which client histories the browser loaded) and the file of everything the filters match, written a page of 200 at a time.
import { useCallback, useEffect, useState } from 'react';
import { mysqlAdmin } from '../../../../../lib/mysqlapi';
import { useRememberedPage } from '../../../../../lib/rememberedState';
import { cairoDay } from '../../../../../../shared/cairoDate';
import { downloadCsv } from '../../../../../../shared/csv';
import { PAGE_SIZE, paymentNumber, STATUS_LABEL, type Register, type RegisterRow } from './registerModel';

export type RegisterData = {
  data: Register | null; loading: boolean; error: string; page: number; setPage: (page: number) => void; exporting: boolean; exportCsv: () => Promise<void>;
};

/** The most rows the file holds: 20,000, in pages of 200. */
const EXPORT_PAGE = 200;
const EXPORT_MAX = 20000;

export function usePaymentsRegister(query: string): RegisterData {
  const [data, setData] = useState<Register | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);
  // A new set of filters starts at the first page; a save or a return to the register keeps the page that was open (lib/rememberedState.ts).
  const [page, setPage] = useRememberedPage('register.page', query);

  useEffect(() => {
    let alive = true;
    setLoading(true); setError('');
    mysqlAdmin.adminGet<Register>(`/admin/finance/payments-register?${query}&page=${page}&pageSize=${PAGE_SIZE}`)
      .then(result => { if (alive) setData(result); })
      .catch(err => { if (alive) setError(err instanceof Error ? err.message : 'تعذّر تحميل المدفوعات'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [query, page]);

  const exportCsv = useCallback(async () => {
    if (!data) return;
    setExporting(true);
    try {
      const rows: RegisterRow[] = [];
      for (let p = 0; p * EXPORT_PAGE < Math.min(data.total, EXPORT_MAX); p++) {
        const chunk = await mysqlAdmin.adminGet<Register>(`/admin/finance/payments-register?${query}&page=${p}&pageSize=${EXPORT_PAGE}`);
        rows.push(...chunk.rows);
      }
      downloadCsv('payments', [
        EXPORT_HEADER,
        ...rows.map(r => [paymentNumber(r.number, r.receiptBranch), cairoDay(r.date), r.client.name || '', r.client.code || '', r.service, r.typeLabel, r.channel,
          String(r.amount), r.currency, r.recordedBy || '', r.transactionId || '', r.senderName || '', r.fromAccount || '', STATUS_LABEL[r.status] || r.status]),
      ]);
    } finally { setExporting(false); }
  }, [data, query]);

  return { data, loading, error, page, setPage, exporting, exportCsv };
}

const EXPORT_HEADER = ['رقم العملية', 'التاريخ', 'العميل', 'كود العميل', 'الخدمة', 'النوع', 'القناة', 'المبلغ', 'العملة', 'القائم بالعملية', 'رقم العملية (تحويل)', 'اسم المحوّل', 'تليفون / حساب المحوّل', 'الحالة'];
