import { useCallback, useEffect, useMemo, useState } from 'react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { useRememberedPage, useRememberedState } from '../../../../lib/rememberedState';
import { normBranchKey } from '../../../unified-client/constants';
import { afterPrint, type Row, type Stage } from './instituteCertificateRules';

type Notify = (type: 'success' | 'error' | 'info', text: string) => void;
type Shipping = { address: string; governorate: string; date: string };
/** «شهادات المعهد للدقي»: a round that holds certificates, how many in all and how many the filters set leave ('none' = no Dokki round found). */
export type RoundGroup = { id: string; code: string; courseTitle: string; startDate: string | null; count: number; shown: number };
/** «شهادات المعهد» (29 Nov 2026): الكل / أونلاين / الدقي. */
export type Scope = 'online' | 'dokki' | 'all';
type Reply = { rows: Row[]; total: number; pages: number; counts: { all: number; downloaded: number; printed: number; byStage: Record<string, number> }; branches: string[]; rounds?: RoundGroup[] };

/** The query string of one page of the list: the server filters, searches and counts over everything, fifty a page. */
export const certificatesQuery = (filters: { page: number; scope?: Scope; round?: string; q?: string; stage?: string; branch?: string; printed?: string; downloaded?: string }): string => {
  const params = new URLSearchParams({ page: String(filters.page) });
  if (filters.scope === 'dokki' || filters.scope === 'all') params.set('scope', filters.scope);
  if (filters.scope === 'dokki' && filters.round) params.set('round', filters.round);
  if (filters.q) params.set('q', filters.q);
  if (filters.stage) params.set('stage', filters.stage);
  if (filters.branch) params.set('branch', filters.branch);
  if (filters.printed) params.set('printed', filters.printed);
  if (filters.downloaded) params.set('downloaded', filters.downloaded);
  return params.toString();
};

/** The data and the actions of «شهادات المعهد»: the page, its filters and counts, the sync, the stage change and the print mark. */
export function useInstituteCertificates(notify: Notify, scope: Scope = 'online', fixedStage: Stage | '' = '') {
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [busy, setBusy] = useState('');
  // Remembered for the browser tab: a save or a return to the screen keeps the search, the filters and the page (lib/rememberedState.ts).
  // Each list keeps its own: the online one as before, the Dokki one under its own keys.
  const key = scope === 'dokki' ? 'dokkiInstituteCerts' : scope === 'all' ? 'allInstituteCerts' : 'instituteCerts';
  const [query, setQuery] = useRememberedState(`${key}.search`, '');
  const [chosenStage, setStage] = useRememberedState(`${key}.stage`, '');
  // «الشحن» / «مُسلّمة» / «مرتجع» are tabs of one stage.
  const stage = fixedStage || chosenStage;
  const [branch, setBranch] = useRememberedState(`${key}.branch`, '');
  const [downloaded, setDownloaded] = useRememberedState(`${key}.downloaded`, '');
  const [printed, setPrinted] = useRememberedState(`${key}.printed`, '');
  const [round, setRound] = useRememberedState(`${key}.round`, '');
  const [rounds, setRounds] = useState<RoundGroup[]>([]);
  const [paging, setPaging] = useState({ total: 0, pages: 1 });
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [serverBranches, setServerBranches] = useState<string[]>([]);
  const [searchText, setSearchText] = useState(() => query.trim());
  useEffect(() => { const timer = setTimeout(() => setSearchText(query.trim()), 300); return () => clearTimeout(timer); }, [query]);
  // A new search or filter starts at the first page; a save keeps the page that was open.
  const [page, setPage] = useRememberedPage(`${key}.page`, [searchText, stage, branch, downloaded, printed, round].join('|'), 1);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const reply = await mysqlAdmin.adminGet<Reply>(`/admin/institute-certificates?${certificatesQuery({ page, scope, round, q: searchText, stage, branch, printed, downloaded })}`);
      setRows(Array.isArray(reply.rows) ? reply.rows : []);
      setPaging({ total: reply.total, pages: reply.pages });
      setCounts({ all: reply.counts.all, downloaded: reply.counts.downloaded, printed: reply.counts.printed, ...reply.counts.byStage });
      setServerBranches(reply.branches || []);
      setRounds(reply.rounds || []);
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر تحميل شهادات المعهد');
    } finally { setLoading(false); }
  }, [notify, page, scope, round, searchText, stage, branch, printed, downloaded]);
  useEffect(() => { void load(); }, [load]);

  const sync = async () => {
    setSyncing(true);
    try {
      const result = await mysqlAdmin.adminPost<{ issued: number; running?: boolean }>('/admin/institute-certificates/sync', {});
      notify('success', result.running ? 'التحديث شغال في الخلفية — افتح القائمة تاني بعد دقايق' : result.issued ? `اتصدرت ${result.issued} شهادة جديدة` : 'مفيش شهادات جديدة — القائمة محدّثة');
      await load();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر تحديث القائمة');
    } finally { setSyncing(false); }
  };

  /** A stage change; «في الشحن» carries the address, the governorate and the day (the server refuses it without them). True when the server took it. */
  const move = async (row: Row, next: Stage, shipping?: Shipping): Promise<boolean> => {
    setBusy(row.id);
    try {
      await mysqlAdmin.adminPatch(`/admin/institute-certificates/${encodeURIComponent(row.id)}/status`, { status: next, ...(shipping ? { shipping } : {}) });
      setRows(current => current.filter(item => !fixedStage || item.id !== row.id || next === fixedStage).map(item => (item.id === row.id
        ? { ...item, status: next, ...(shipping ? { shippingAddress: shipping.address, governorate: shipping.governorate, shippedAt: shipping.date } : {}) }
        : item)));
      if (shipping) notify('success', `${row.subscriberName}: في الشحن — ظهر في شيت «شركة الشحن»`);
      return true;
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر تغيير الحالة');
      return false;
    } finally { setBusy(''); }
  };

  /** «العنوان والمحافظة», kept before it is shipped. True when the server took it. */
  const keepAddress = async (row: Row, { address, governorate }: Shipping): Promise<boolean> => {
    setBusy(row.id);
    try {
      await mysqlAdmin.adminPatch(`/admin/institute-certificates/${encodeURIComponent(row.id)}/address`, { address, governorate });
      setRows(current => current.map(item => (item.id === row.id ? { ...item, shippingAddress: address, governorate } : item)));
      notify('success', 'اتسجل العنوان والمحافظة');
      return true;
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر حفظ العنوان');
      return false;
    } finally { setBusy(''); }
  };

  // «أي شهادة اتطبعت في المعهد لازم يظهر عليها علامة»: every print from here is recorded (and READY moves to «اتطبعت»).
  const markPrinted = async (row: Row, mode: 'full' | 'form') => {
    try {
      await mysqlAdmin.adminPost(`/admin/institute-certificates/${encodeURIComponent(row.id)}/printed`, { mode });
      const now = new Date().toISOString();
      setRows(current => current.map(item => (item.id === row.id ? afterPrint(item, now) : item)));
    } catch { /* the print is already open; the mark can be missed, the paper cannot */ }
  };

  // «ترجمة الأسماء الناقصة» (25 Nov 2026): the server makes an English name for the clients on this page who have none (AI, else its table), marked «ترجمة تلقائية».
  const [naming, setNaming] = useState(false);
  const autoNames = async () => {
    const ids = [...new Set(rows.filter(row => !row.printed?.name).map(row => row.subscriberId))];
    if (!ids.length) return;
    setNaming(true);
    try {
      const result = await mysqlAdmin.adminPost<{ filled: number }>('/admin/certificate-names/auto', { subscriberIds: ids });
      notify(result.filled ? 'success' : 'info', result.filled ? `اتترجم ${result.filled} اسم — راجعهم (عليهم علامة «ترجمة تلقائية»)` : 'مفيش أسماء ناقصة تتترجم دلوقتي — اللي اتترجم عليه علامة «ترجمة تلقائية»');
      await load();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر ترجمة الأسماء');
    } finally { setNaming(false); }
  };

  const branches = useMemo(() => [...new Set(serverBranches.map(key => normBranchKey(key || '')).filter(Boolean))], [serverBranches]);

  return {
    rows, loading, syncing, busy, counts, branches, rounds, page, setPage, paging,
    filters: { query, setQuery, stage, setStage, branch, setBranch, downloaded, setDownloaded, printed, setPrinted, round, setRound },
    load, sync, move, keepAddress, markPrinted, autoNames, naming,
  };
}
