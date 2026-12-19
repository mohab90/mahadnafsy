// The certificates desk's data: a page of requests from the server (it filters, searches and counts over everything), the filters that are the screen's own,
// and the three writes (a status, a delete, an edit) that each change one row.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { useRememberedPage, useRememberedState } from '../../../../lib/rememberedState';
import { confirmDialog } from '../../../../../shared/ui/confirmDialog';
import {
  branchesOf, countOfStatuses, draftOf, editResultText, requestQuery, STATUS_META, statusTotal,
  type CertRequestsReply, type CertRow, type CertStatus, type CertTab, type EditDraft, type FinishedFilter, type PayState,
} from './certRequestModel';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

type Args = {
  notify: NotifyFn;
  /** «الشهادات الخارجية»'s tab (29 Nov 2026): its era and its statuses (certRequestModel.ts CERT_TABS). */
  tab: CertTab;
  /** After a certificate moved: the tabs' counts are read again. */
  onMoved?: () => void;
  certSearch: string;
  certTypeFilter: string;
  certStatusFilter: string;
  /** Only those marked «مطلوبة للشحن». */
  wanted: boolean;
};

export function useCertRequests({ notify, tab, onMoved, certSearch, certTypeFilter, certStatusFilter, wanted }: Args) {
  const [rows, setRows] = useState<CertRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [branchFilter, setBranchFilter] = useRememberedState('certs.branch', '');
  const [ownerFilter, setOwnerFilter] = useRememberedState('certs.owner', '');
  const [doneFilter, setDoneFilter] = useRememberedState<FinishedFilter>('certs.done', '');
  const [finished, setFinished] = useState({ fee: 0, both: 0 });
  const [typeCounts, setTypeCounts] = useState<Record<string, number>>({});
  const [editing, setEditing] = useState<{ row: CertRow; draft: EditDraft } | null>(null);

  // Fifty a page, from the server (18 Nov 2026): it filters, searches and counts over everything.
  const [paging, setPaging] = useState({ total: 0, pages: 1, otherEraCount: 0 });
  const [serverCounts, setServerCounts] = useState<Record<string, number>>({});
  // Nothing is counted before the server's first answer: the heading read «0 طلب» and the status filter «(0)» until the list came (18 Dec 2026 live test).
  const [loaded, setLoaded] = useState(false);
  const [serverOwners, setServerOwners] = useState<string[]>([]);
  const [serverBranches, setServerBranches] = useState<string[]>([]);
  const [searchText, setSearchText] = useState(() => certSearch.trim());
  useEffect(() => { const timer = setTimeout(() => setSearchText(certSearch.trim()), 300); return () => clearTimeout(timer); }, [certSearch]);
  // A new search or filter starts at the first page; a save or a return to the desk keeps the page that was open.
  const [page, setPage] = useRememberedPage('certs.page', [searchText, certTypeFilter, certStatusFilter, branchFilter, ownerFilter, doneFilter, tab, wanted].join('|'), 1);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = requestQuery({ page, tab, searchText, type: certTypeFilter, status: certStatusFilter, branch: branchFilter, owner: ownerFilter, done: doneFilter, wanted });
      const reply = await mysqlAdmin.adminGet<CertRequestsReply>(`/admin/certificate-requests?${params}`);
      setRows(reply.rows); setPaging({ total: reply.total, pages: reply.pages, otherEraCount: reply.otherEraCount });
      setServerCounts(reply.counts); setServerOwners(reply.owners); setServerBranches(reply.branches);
      setFinished(reply.finished || { fee: 0, both: 0 });
      setTypeCounts(reply.typeCounts || {});
      setLoaded(true);
    } catch (error) {
      notify('error', error instanceof Error ? `تعذر تحميل الشهادات: ${error.message}` : 'تعذر تحميل الشهادات');
    } finally { setLoading(false); }
  }, [notify, tab, page, searchText, certTypeFilter, certStatusFilter, branchFilter, ownerFilter, doneFilter, wanted]);
  useEffect(() => { void load(); }, [load]);

  const changeStatus = async (row: CertRow, status: CertStatus, shipping?: { address: string; governorate: string; date: string }) => {
    if (busyId) return false;
    setBusyId(row.id);
    try {
      await mysqlAdmin.updateCertificateRequest(row.id, status, undefined, shipping);
      // The certificate leaves this tab for its status's, and the server stamped who and when: the page and the tabs' counts are read again.
      await load();
      onMoved?.();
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
  const countOf = (match: CertStatus[], payState?: PayState) => countOfStatuses(serverCounts, match, payState);
  // «كل الحالات» is the requests of the tab by status: the server's counts also carry the payment states of the waiting ones (pay_*), which are a split of
  // PENDING/PRICED, not more requests — summed in, the filter read 315 beside the tab's 203 (18 Dec 2026 live test).
  const everything = loaded ? statusTotal(serverCounts) : null;
  const startEdit = (row: CertRow) => setEditing({ row, draft: draftOf(row) });
  const clearFilters = () => { setBranchFilter(''); setOwnerFilter(''); setDoneFilter(''); };

  return {
    rows, loading, busyId, page, setPage, paging, load,
    branchFilter, setBranchFilter, ownerFilter, setOwnerFilter, doneFilter, setDoneFilter, finished, clearFilters,
    owners: serverOwners, branches, countOf, everything, typeCounts, loaded,
    editing, setEditing, startEdit, saveEdit, changeStatus, remove,
  };
}
