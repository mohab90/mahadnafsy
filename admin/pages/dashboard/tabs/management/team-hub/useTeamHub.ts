import { useCallback, useEffect, useMemo, useState } from 'react';
import { mysqlAdmin } from '../../../../../lib/mysqlapi';
import { nextSort, orderRows, teamHubUrl, teamPersonUrl, type Hub, type Row, type Sort } from './teamHubRules';

type DrillItem = { day: string; text: string };

/** The department's answer for a period, the order of its rows, and the list behind the person whose row is open. */
export function useTeamHub(dept: string, from: string, to: string, refresh: unknown) {
  const [hub, setHub] = useState<Hub | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [sort, setSort] = useState<Sort>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [drill, setDrill] = useState<DrillItem[] | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try { setHub(await mysqlAdmin.adminGet<Hub>(teamHubUrl(dept, from, to))); setError(''); }
    catch (err) { setError(err instanceof Error ? err.message : 'تعذر تحميل التقرير'); }
    finally { setLoading(false); }
  }, [dept, from, to]);
  useEffect(() => { void load(); }, [load, refresh]);
  useEffect(() => { setOpen(null); setDrill(null); }, [dept, from, to]);

  const rows = useMemo(() => orderRows(hub?.rows || [], sort), [hub, sort]);

  const toggle = async (row: Row) => {
    if (!row.drill) return;
    if (open === row.id) { setOpen(null); return; }
    setOpen(row.id); setDrill(null);
    try { setDrill((await mysqlAdmin.adminGet<{ rows: DrillItem[] }>(teamPersonUrl(dept, row.id, from, to))).rows); }
    catch { setDrill([]); }
  };

  return { hub, error, loading, rows, sort, sortBy: (key: string) => setSort(current => nextSort(current, key)), open, drill, toggle };
}
