import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { useRememberedPage } from '../../../../lib/rememberedState';
import type { BranchOption } from '../../../../hooks/useBranches';
import type { LeadItem, LeadStatus } from '../../../../types';
import { BRANCH_ENUM_LABELS, calcLeadScore, getStaleDays } from '../leadUtils';

/**
 * One page of the main lead table, filtered and counted by the server
 * (GET /admin/leads/table, api/lib/leadTableFilter.js).
 *
 * The table used to filter the whole leads array in the browser — every lead
 * downloaded first, 20 MB at 30k leads, and past the fetch's 50,000-row cap it
 * silently showed the newest tenth as the whole. The server applies the same
 * predicate as useLeadFilteringData (checked case by case against it) and sends
 * one page and the true total.
 */
type LeadTableFilters = {
  searchTerm: string;
  assignFilter: Set<string>;
  tagFilter: string | null;
  sourceFilter: Set<string>;
  courseFilter: string | null;
  branchFilter: string | null;
  singleStatus: LeadStatus | '';
  showHiddenLeads: boolean;
  rottenFilter: boolean;
  salesSourceFilter: string;
  leadsFollowupFilter: string;
};

/** The filter bar as the query string GET /admin/leads/table and /board read. */
function leadTableQuery(filters: LeadTableFilters, instituteBranches: BranchOption[]): string {
  const params = new URLSearchParams();
  const set = (key: string, value: string | null | undefined) => { if (value) params.set(key, value); };
  set('q', filters.searchTerm.trim());
  set('assigned', [...filters.assignFilter].join(','));
  set('tag', filters.tagFilter);
  set('sources', [...filters.sourceFilter].join(','));
  set('course', filters.courseFilter);
  if (filters.branchFilter) {
    set('branch', filters.branchFilter);
    // The browser matched the branch by id or by its label.
    set('branchLabel', instituteBranches.find(branch => branch.id === filters.branchFilter)?.label
      || BRANCH_ENUM_LABELS[filters.branchFilter] || '');
  }
  set('status', filters.singleStatus);
  if (filters.showHiddenLeads) params.set('hidden', '1');
  if (filters.rottenFilter) { params.set('rotten', '1'); params.set('staleDays', String(getStaleDays()[0])); }
  set('salesSource', filters.salesSourceFilter);
  if (filters.leadsFollowupFilter !== 'all') params.set('followup', filters.leadsFollowupFilter);
  return params.toString();
}

const SERVER_TABLE_PAGE_SIZE = 100;

/** The most rows one export reads: a file this long is the whole desk's list, not a day's work. */
const EXPORT_LIMIT = 20000;
const EXPORT_PAGE = 500;

export function useServerLeadTable(enabled: boolean, filters: LeadTableFilters, instituteBranches: BranchOption[], pageSize: number = SERVER_TABLE_PAGE_SIZE) {
  const [rows, setRows] = useState<(LeadItem & { _score?: number })[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [refreshToken, setRefreshToken] = useState(0);
  // The search box fires on every keystroke; the server is asked once typing pauses.
  const [search, setSearch] = useState(filters.searchTerm);
  useEffect(() => {
    const timer = setTimeout(() => setSearch(filters.searchTerm), 300);
    return () => clearTimeout(timer);
  }, [filters.searchTerm]);

  // Keyed on the filter fields, not the object, which is rebuilt every render.
  const query = useMemo(() => leadTableQuery({ ...filters, searchTerm: search }, instituteBranches),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [search, filters.assignFilter, filters.tagFilter, filters.sourceFilter, filters.courseFilter, filters.branchFilter,
      filters.singleStatus, filters.showHiddenLeads, filters.rottenFilter, filters.salesSourceFilter, filters.leadsFollowupFilter,
      instituteBranches]);

  // A new filter, or a different page size (the cards' 48 against the table's 100), starts from the first page; a save or a return to the screen keeps
  // the page that was open (lib/rememberedState.ts). Compared as text: the query is a string, so the same filters are the same page whatever re-rendered.
  const [page, setPage] = useRememberedPage('leads.page', `${query}|${pageSize}`);

  // The total is counted once per set of filters (and on refresh): counting
  // reads every matching lead, a page turn does not change it, and at 500k
  // leads it is most of the request's time.
  const countedFor = useRef('');
  useEffect(() => {
    if (!enabled) return undefined;
    let alive = true;
    setLoading(true);
    setError('');
    const countKey = `${query}#${refreshToken}`;
    const withTotal = countedFor.current !== countKey;
    const path = `/admin/leads/table?${query}${query ? '&' : ''}page=${page}&pageSize=${pageSize}&withTotal=0`;
    mysqlAdmin.adminGet<{ rows: LeadItem[] }>(path).then(
      result => {
        if (!alive) return;
        setRows(result.rows.map(lead => ({ ...lead, _score: calcLeadScore(lead) })));
      },
      err => { if (alive) setError(err instanceof Error ? err.message : 'تعذر تحميل الليدز'); },
    ).finally(() => { if (alive) setLoading(false); });
    // The count is the slow half (every matching lead is read), so it is its own request: the page is drawn when its rows arrive and the total fills in after.
    if (withTotal) {
      mysqlAdmin.adminGet<{ total: number | null }>(`/admin/leads/table?${query}${query ? '&' : ''}page=0&pageSize=1&countOnly=1`).then(
        result => { if (alive && result.total !== null) { setTotal(result.total); countedFor.current = countKey; } },
        () => { /* the rows above already say if the table cannot be read; the total stays as it was */ },
      );
    }
    return () => { alive = false; };
  }, [enabled, query, page, pageSize, refreshToken]);

  const refresh = useCallback(() => setRefreshToken(token => token + 1), []);

  // Every row under the filters on screen, a page at a time, for «تصدير» — the table holds one page only.
  const exportAll = useCallback(async (): Promise<LeadItem[]> => {
    const all: LeadItem[] = [];
    for (let at = 0; all.length < EXPORT_LIMIT; at += 1) {
      const result = await mysqlAdmin.adminGet<{ rows: LeadItem[] }>(`/admin/leads/table?${query}${query ? '&' : ''}page=${at}&pageSize=${EXPORT_PAGE}&withTotal=0`);
      all.push(...result.rows);
      if (result.rows.length < EXPORT_PAGE) break;
    }
    return all;
  }, [query]);
  return { rows, total, page, setPage, loading, error, refresh, pageSize, exportAll };
}
