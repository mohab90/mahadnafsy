// «الخزائن»'s report: GET /api/admin/finance/boxes (a branch sees its own clients' money only, with no balances) and, for the books, the history of corrections.
import { useEffect, useState } from 'react';
import { mysqlAdmin } from '../../../../../lib/mysqlapi';
import type { BoxEvent, BoxesReport } from './boxesModel';

export type BoxesData = {
  report: BoxesReport | null; events: BoxEvent[]; error: string; setError: (message: string) => void; loading: boolean; load: () => void;
};

export function useBoxesReport(branch: string | undefined): BoxesData {
  const [report, setReport] = useState<BoxesReport | null>(null);
  const [events, setEvents] = useState<BoxEvent[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const load = () => {
    setLoading(true);
    setError('');
    mysqlAdmin.adminGet<BoxesReport>(`/admin/finance/boxes${branch ? `?branch=${encodeURIComponent(branch)}` : ''}`)
      .then(result => {
        setReport(result);
        if (result.balances) mysqlAdmin.adminGet<BoxEvent[]>('/admin/finance/boxes/history').then(setEvents).catch(() => setEvents([]));
      })
      .catch(err => setError(err instanceof Error ? err.message : 'تعذر تحميل الخزائن'))
      .finally(() => setLoading(false));
  };
  useEffect(load, [branch]);
  return { report, events, error, setError, loading, load };
}
