// The certificates desk's data: a page of requests from the server (it filters, searches and counts over everything), the filters that are the screen's own,
// and the three writes (a status, a delete, an edit) that each change one row.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { useRememberedPage, useRememberedState } from '../../../../lib/rememberedState';
import { confirmDialog } from '../../../../../shared/ui/confirmDialog';
import {
  branchesOf, countOfStatuses, draftOf, editResultText, partiesOf, requestQuery, STATUS_META,
  type CertRequestsReply, type CertRow, type CertStatus, type EditDraft, type FinishedFilter, type PayState,
} from './certRequestModel';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

type Args = {
  notify: NotifyFn;
  /** The requests of the new era or of the old («شهادات إضافية قديمة»: before 1 Oct 2026); any other inner tab asks for nothing. */
  innerTab: string;
  certSearch: string;
  certTypeFilter: string;
  certStatusFilter: string;
};

export function useCertRequests({ notify, innerTab, certSearch, certTypeFilter, certStatusFilter }: Args) {
  const [rows, setRows] = useState<CertRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [branchFilter, setBranchFilter] = useRememberedState('certs.branch', '');
  const [ownerFilter, setOwnerFilter] = useRememberedState('certs.owner', '');
  const [partyFilter, setPartyFilter] = useRememberedState('certs.party', '');
  const [doneFilter, setDoneFilter] = useRememberedState<FinishedFilter>('certs.done', '');
  const [finished, setFinished] = useState({ fee: 0, both: 0 });
  const [typeCounts, setTypeCounts] = useState<Record<string, number>>({});
  const [editing, setEditing] = useState<{ row: CertRow; draft: EditDraft } | null>(null);

  // Fifty a page, from the server (18 Nov 2026): it filters, searches and counts over everything.
  const [paging, setPaging] = useState({ total: 0, pages: 1, otherEraCount: 0 });
  const [serverCounts, setServerCounts] = useState<Record<string, number>>({});
  const [serverOwners, setServerOwners] = useState<string[]>([]);
  const [serverBranches, setServerBranches] = useState<string[]>([]);
  const [searchText, setSearchText] = useState(() => certSearch.trim());
  const era = innerTab === 'old' ? 'old' : 'new';
  useEffect(() => { const timer = setTimeout(() => setSearchText(certSearch.trim()), 300); return () => clearTimeout(timer); }, [certSearch]);
  // A new search or filter starts at the first page; a save or a return to the desk keeps the page that was open.
  const [page, setPage] = useRememberedPage('certs.page', [searchText, certTypeFilter, certStatusFilter, branchFilter, ownerFilter, partyFilter, doneFilter, era].join('|'), 1);

  const load = useCallback(async () => {
    if (innerTab !== 'requests' && innerTab !== 'old') return;
    setLoading(true);
    try {
      const params = requestQuery({ page, era, searchText, type: certTypeFilter, status: certStatusFilter, branch: branchFilter, owner: ownerFilter, party: partyFilter, done: doneFilter });
      const reply = await mysqlAdmin.adminGet<CertRequestsReply>(`/admin/certificate-requests?${params}`);
      setRows(reply.rows); setPaging({ total: reply.total, pages: reply.pages, otherEraCount: reply.otherEraCount });
      setServerCounts(reply.counts); setServerOwners(reply.owners); setServerBranches(reply.branches);
      setFinished(reply.finished || { fee: 0, both: 0 });
      setTypeCounts(reply.typeCounts || {});
    } catch (error) {
      notify('error', error instanceof Error ? `تعذر تحميل الشهادات: ${error.message}` : 'تعذر تحميل الشهادات');
    } finally { setLoading(false); }
  }, [notify, innerTab, page, era, searchText, certTypeFilter, certStatusFilter, branchFilter, ownerFilter, partyFilter, doneFilter]);
  useEffect(() => { void load(); }, [load]);

  const changeStatus = async (row: CertRow, status: CertStatus, shipping?: { address: string; governorate: string; date: string }) => {
    if (busyId) return false;
    setBusyId(row.id);
    try {
      await mysqlAdmin.updateCertificateRequest(row.id, status, undefined, shipping);
      // the server stamps the dates and keeps the address: read the page again so the card shows what was saved
      if (shipping || status === 'in_warehouse') await load();
      else setRows(prev => prev.map(item => (item.id === row.id ? { ...item, status } : item)));
      notify('success', `${row.subscriberName}: ${STATUS_META[status].label}`);
      return true;
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر تحديث حالة الشهادة');
      return false;
    } finally { setBusyId(null); }
  };

  const remove = async (row: CertRow) => {
    if (!await confirmDialog(`حذف طلب الشهادة لـ "${row.subscriberName}"؟ هذا الإجراء لا يمكن التراجع عنه.`)) return;
    setBusyId(row.id);
    try {
      await mysqlAdmin.deleteCertificateRequest(row.id);
      setRows(prev => prev.filter(item => item.id !== row.id));
      notify('success', 'تم حذف الطلب.');
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر حذف طلب الشهادة');
    } finally { setBusyId(null); }
  };

  const saveEdit = async () => {
    if (!editing) return;
    const { row, draft } = editing;
    setBusyId(row.id);
    try {
      const result = await mysqlAdmin.updateCertificateDetails(row.id, {
        ...draft, nationality: draft.nationality || null, courseId: draft.courseId || null,
      }) as { changed?: string[] };
      notify('success', editResultText(result.changed));
      setEditing(null);
      await load();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر حفظ التعديل');
    } finally { setBusyId(null); }
  };

  const branches = useMemo(() => branchesOf(serverBranches), [serverBranches]);
  const parties = useMemo(() => partiesOf(rows), [rows]);
  const countOf = (match: CertStatus[], payState?: PayState) => countOfStatuses(serverCounts, match, payState);
  const everything = Object.values(serverCounts).reduce((sum, n) => sum + n, 0);
  const startEdit = (row: CertRow) => setEditing({ row, draft: draftOf(row) });
  const clearFilters = () => { setBranchFilter(''); setOwnerFilter(''); setPartyFilter(''); setDoneFilter(''); };

  return {
    rows, loading, busyId, page, setPage, paging, era, load,
    branchFilter, setBranchFilter, ownerFilter, setOwnerFilter, partyFilter, setPartyFilter, doneFilter, setDoneFilter, finished, clearFilters,
    owners: serverOwners, branches, parties, countOf, everything, typeCounts,
    editing, setEditing, startEdit, saveEdit, changeStatus, remove,
  };
}
