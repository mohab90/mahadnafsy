import { useCallback, useEffect, useState } from 'react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { confirmDialog } from '../../../../../shared/ui/confirmDialog';
import { ratingsQuery, type RatingRow } from './ratingsRules';

type Notify = (type: 'success' | 'error' | 'info', text: string) => void;

/** The ratings of a period from the server, and the delete of one (after a confirmation). */
export function useClientRatings(notify: Notify) {
  const [rows, setRows] = useState<RatingRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const list = await mysqlAdmin.adminGet<RatingRow[]>(`/admin/client-ratings${ratingsQuery(from, to)}`);
      setRows(Array.isArray(list) ? list : []);
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر تحميل التقييمات');
    } finally { setLoading(false); }
  }, [notify, from, to]);
  useEffect(() => { void load(); }, [load]);

  const remove = async (row: RatingRow) => {
    if (!await confirmDialog(`حذف تقييم ${row.subscriberName}؟`)) return;
    try {
      await mysqlAdmin.adminDelete(`/admin/client-ratings/${encodeURIComponent(row.id)}`);
      notify('success', 'اتحذف التقييم');
      void load();
    } catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر الحذف'); }
  };

  return { rows, loading, from, setFrom, to, setTo, load, remove };
}
