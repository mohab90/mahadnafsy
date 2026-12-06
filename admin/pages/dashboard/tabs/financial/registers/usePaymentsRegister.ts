// «سجل المدفوعات»'s data: a page of the register from the server (GET /admin/finance/payments-register — filtered, counted and paged there, so it does not depend
// on which client histories the browser loaded) and the file of everything the filters match, written by the server.
import { useCallback, useEffect, useState } from 'react';
import { mysqlAdmin } from '../../../../../lib/mysqlapi';
import { useRememberedPage } from '../../../../../lib/rememberedState';
import { cairoDay } from '../../../../../../shared/cairoDate';
import { downloadCsvText } from '../../../../../../shared/csv';
import { PAGE_SIZE, type Register } from './registerModel';

export type RegisterData = {
  data: Register | null; loading: boolean; error: string; page: number; setPage: (page: number) => void; exporting: boolean; exportCsv: () => Promise<void>;
  /** Read the page again (after a payment on it was corrected or wiped). */
  reload?: () => void;
};

export function usePaymentsRegister(query: string): RegisterData {
  const [data, setData] = useState<Register | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);
  const [round, setRound] = useState(0);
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
  }, [query, page, round]);

  // Every payment the filters match, read and written by the server a page at a time (GET /admin/finance/payments-register/export); a failed download shows the reason and makes no file.
  const exportCsv = useCallback(async () => {
    setExporting(true); setError('');
    try { downloadCsvText(`payments_${cairoDay(new Date())}`, await mysqlAdmin.adminDownloadCsv(`/admin/finance/payments-register/export?${query}`)); }
    catch (err) { setError(err instanceof Error ? err.message : 'تعذر التصدير.'); }
    finally { setExporting(false); }
  }, [query]);

  const reload = useCallback(() => setRound(value => value + 1), []);
  return { data, loading, error, page, setPage, exporting, exportCsv, reload };
}
