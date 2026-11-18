// «سجل النظام»'s data: pages of the log from the server (it searches and filters over the whole log), the filters with their typing delay, and the full exports.
import { useCallback, useEffect, useState } from 'react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { downloadCsvText as writeCsvText } from '../../../../../shared/csv';
import { exportStamp, logQuery, NO_FILTERS, withPage, type Filters, type LogRow } from './activityLogModel';

export function useActivityLog() {
  const [draft, setDraft] = useState<Filters>(NO_FILTERS);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [rows, setRows] = useState<LogRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState('');
  const [exportError, setExportError] = useState('');
  const [exporting, setExporting] = useState('');

  // The search box waits for the typing to stop; the dropdowns apply at once.
  useEffect(() => {
    const timer = setTimeout(() => setFilters(draft), draft.q === filters.q ? 0 : 400);
    return () => clearTimeout(timer);
  }, [draft, filters.q]);

  const load = useCallback(async (offset: number) => {
    setLoading(true);
    setError('');
    try {
      const page = await mysqlAdmin.adminGet<LogRow[]>(`/admin/activity-logs?${logQuery(filters, offset)}`);
      setRows(prev => withPage(prev, page, offset).rows);
      setHasMore(withPage([], page, offset).hasMore);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل السجل');
    } finally { setLoading(false); }
  }, [filters]);
  useEffect(() => { void load(0); }, [load]);

  // The whole table, written by the server a row at a time (GET /api/admin/export/…); a failed or broken download shows the reason and makes no file.
  const exportAll = async (kind: 'subscribers' | 'leads' | 'payments', name: string) => {
    setExporting(kind);
    setExportError('');
    try { writeCsvText(`${name}_${exportStamp(new Date())}`, await mysqlAdmin.adminDownloadCsv(`/admin/export/${kind}`)); }
    catch (err) { setExportError(err instanceof Error ? err.message : 'تعذر التصدير.'); }
    finally { setExporting(''); }
  };

  const setField = (key: keyof Filters, value: string) => setDraft(prev => ({ ...prev, [key]: value }));
  return { draft, setDraft, setField, rows, loading, hasMore, error, exportError, exporting, load, exportAll };
}
