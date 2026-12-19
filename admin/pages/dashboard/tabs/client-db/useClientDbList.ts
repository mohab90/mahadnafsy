import { useEffect, useState } from 'react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { useRememberedState } from '../../../../lib/rememberedState';
import {
  clientDbPageQuery, rowFromServer, PAGE_SIZE,
  type ClientDbSort, type ClientDbTypeFilter, type ClientDbView, type ClientRow,
} from './clientDbRules';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

interface Summary {
  total: number; subscribers: number; online: number; daqqi: number; leads: number; registrations: number;
  leftOut: { hidden: number; archived: number; merged: number; converted: number };
  seen?: { subscribers: boolean; leads: boolean; registrations: boolean };
}
const EMPTY_SUMMARY: Summary = { total: 0, subscribers: 0, online: 0, daqqi: 0, leads: 0, registrations: 0, leftOut: { hidden: 0, archived: 0, merged: 0, converted: 0 }, seen: { subscribers: true, leads: true, registrations: true } };

/**
 * The list of «قاعدة العملاء»: the search, the filters and the page the person left it on (remembered for the browser tab, lib/rememberedState.ts), and
 * the server's page and numbers for them (api/routes/misc/clientDbList.js). This screen counted the 500 clients and 500 leads its browser had loaded and
 * called that the whole database (3 Nov 2026); the table and the numbers are the server's, over every client, lead and site sign-up in the caller's reach.
 */
export function useClientDbList(view: ClientDbView, notify: NotifyFn) {
  const [search, setSearch] = useRememberedState('clients.search', '');
  const [typeFilter, setTypeFilter] = useRememberedState<ClientDbTypeFilter>('clients.type', 'all');
  const [branchFilter, setBranchFilter] = useRememberedState('clients.branch', '');
  const [courseFilter, setCourseFilter] = useRememberedState('clients.course', '');
  const [sort, setSort] = useRememberedState<ClientDbSort>('clients.sort', 'date_desc');
  const [page, setPage] = useRememberedState('clients.page', 0);

  const [rows, setRows] = useState<ClientRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loadingRows, setLoadingRows] = useState(false);
  const [rowsFailed, setRowsFailed] = useState(false);
  const [summary, setSummary] = useState<Summary>(EMPTY_SUMMARY);
  const [summaryFailed, setSummaryFailed] = useState(false);
  // Until the first summary arrives the counters read «…», not the zeros of EMPTY_SUMMARY (live test, 18 Dec 2026).
  const [summaryLoaded, setSummaryLoaded] = useState(false);
  // A write on a row (convert, archive) re-reads the page the screen is on; the retry buttons ask again too.
  const [refreshTick, setRefreshTick] = useState(0);
  const [retryTick, setRetryTick] = useState(0);
  const [debouncedSearch, setDebouncedSearch] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    let alive = true;
    // The numbers are the server's and take a few seconds on a big database: a failure is said, kept apart from the last numbers (not turned into zeros), and asked once more.
    const ask = (attempt: number) => mysqlAdmin.adminGet<Summary>('/admin/client-db/summary')
      .then(result => { if (alive) { setSummary(result); setSummaryFailed(false); setSummaryLoaded(true); } })
      .catch(() => { if (!alive) return; if (attempt < 1) setTimeout(() => { if (alive) void ask(attempt + 1); }, 2500); else setSummaryFailed(true); });
    void ask(0);
    return () => { alive = false; };
  }, [refreshTick, retryTick]);
  useEffect(() => {
    if (view !== 'clients') return undefined;
    let alive = true;
    setLoadingRows(true);
    const query = clientDbPageQuery({ type: typeFilter, sort, branch: branchFilter, course: courseFilter, q: debouncedSearch }, page);
    mysqlAdmin.adminGet<{ rows: Array<Omit<ClientRow, 'type' | 'subType'> & { kind: ClientRow['type'] }>; total: number }>(`/admin/client-db/page?${query}`)
      .then(result => {
        if (!alive) return;
        setRowsFailed(false);
        setRows(result.rows.map(rowFromServer));
        setTotal(result.total);
      })
      // The rows already on screen stay (a failed page is not an empty database); the toast says so and the button above asks again.
      .catch(error => { if (alive) { setRowsFailed(true); notify('error', error instanceof Error ? error.message : 'تعذر تحميل قاعدة العملاء'); } })
      .finally(() => { if (alive) setLoadingRows(false); });
    return () => { alive = false; };
  }, [view, typeFilter, branchFilter, courseFilter, sort, page, debouncedSearch, refreshTick, retryTick, notify]);

  return {
    search, setSearch, typeFilter, setTypeFilter, branchFilter, setBranchFilter, courseFilter, setCourseFilter, sort, setSort, page, setPage,
    rows, total, totalPages: Math.ceil(total / PAGE_SIZE), loadingRows, rowsFailed, summary, summaryFailed, summaryLoaded,
    refreshPage: () => setRefreshTick(tick => tick + 1),
    retry: () => setRetryTick(tick => tick + 1),
  };
}
