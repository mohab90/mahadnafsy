import { useMemo, useState } from 'react';
import { copyText } from '../../../../shared/copyText';
import { useSiteData } from '../../../context/SiteDataContext';
import { useBranches } from '../../../hooks/useBranches';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { LoginAccountsPanel } from './client-db/LoginAccountsPanel';
import ArchivedClientsTab from './ArchivedClientsTab';
import { SocialContactsPanel } from './client-db/SocialContactsPanel';
import { downloadCsv } from '../../../../shared/csv';
import { branchNameAr } from '../../../constants/branches';
import { useRememberedState } from '../../../lib/rememberedState';
import { ClientDbHeader } from './client-db/ClientDbHeader';
import { ClientDbFilters } from './client-db/ClientDbFilters';
import { ClientDbBulkBar } from './client-db/ClientDbBulkBar';
import { ClientDbTable } from './client-db/ClientDbTable';
import { ClientDbPager } from './client-db/ClientDbPager';
import { EXPORT_HEADER, exportLine, phonesOf, type ClientDbView, type ClientRow } from './client-db/clientDbRules';
import { useClientDbList } from './client-db/useClientDbList';
import { useClientPicks } from './client-db/useClientPicks';
import { useClientDbActions } from './client-db/useClientDbActions';
import { MergeClientDialog } from './client-db/MergeClientDialog';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

export default function ClientDbTab({ notify, onBook }: { notify: NotifyFn; onBook?: (id: string, type: 'subscriber' | 'lead') => void }) {
  const { courses, reloadSubscribers, deleteLead, isAdmin, authUser } = useSiteData();
  const branches = useBranches();
  const isMobile = useIsMobile();

  const [chosenView, setView] = useRememberedState<ClientDbView>('clients.view', 'clients');
  // The sign-in accounts are the administrator's (every /api/admin/security route): customer service was offered the view and refused its rows (30 Nov 2026).
  const view: ClientDbView = chosenView === 'accounts' && !isAdmin ? 'clients' : chosenView;
  // «الأرشيف»: every client deleted from the system — deleting archives them,
  // payments and courses kept — with «استعادة». For whoever may delete (the
  // archive route asks the same permission).
  const canSeeArchive = isAdmin || authUser?.permissions === '*'
    || (Array.isArray(authUser?.permissions) && authUser.permissions.includes('delete_subscribers'));

  const list = useClientDbList(view, notify);
  const picks = useClientPicks(list.rows);
  // «دمج» (10 Dec 2026): the file the admin started from; the dialog picks the other.
  const [merging, setMerging] = useState<ClientRow | null>(null);
  const actions = useClientDbActions({ notify, onBook, refreshPage: list.refreshPage, reloadSubscribers, deleteLead });

  const allCourseOptions = useMemo(
    () => courses.map(c => ({ id: c.id, title: c.title })).sort((a, b) => a.title.localeCompare(b.title, 'ar')),
    [courses],
  );

  // Always use settings branches; fall back to raw values only if settings empty
  const branchOptions = useMemo(
    () => branches.map(b => ({ value: b.id.toUpperCase(), label: branchNameAr(b.label) })),
    [branches],
  );

  function branchLabel(branchRaw: string) {
    const up = (branchRaw || '').toUpperCase();
    // The branches table may hold the code itself as a branch's label: it is named in Arabic either way (16 Nov 2026 full test).
    return branchNameAr(branchOptions.find(b => b.value === up)?.label || branchRaw);
  }

  // A change of a filter starts again from the first page and drops what was ticked.
  const refilter = <T,>(set: (value: T) => void) => (value: T) => { set(value); list.setPage(0); picks.clear(); };

  function exportSelectedCSV() {
    const rows = picks.picked();
    downloadCsv('clients_export', [EXPORT_HEADER, ...rows.map(exportLine)]);
    notify('success', `تم تصدير ${rows.length} عميل`);
  }

  return (
    <div className="space-y-4 animate-fade-in" dir="rtl">
      <ClientDbHeader stats={list.summary} loading={!list.summaryLoaded} summaryFailed={list.summaryFailed} onRetry={list.retry} />

      {/* View switcher — the sign-in log is an authentication trail, not a CRM
          record, so it gets its own view instead of being mixed into the client
          and lead list. */}
      <div className="flex rounded-xl border border-gray-200 overflow-hidden text-xs w-fit">
        {([
          ['clients', 'قاعدة العملاء'],
          // The accounts and their sign-in log are one page (client-db/LoginAccountsPanel).
          ...(isAdmin ? [['accounts', 'تسجيلات الدخول']] as const : []),
          // Everyone who wrote on Messenger, WhatsApp or Instagram — kept out of «العملاء المحتملين» until a rep adds them.
          ['social', 'عملاء السوشيال'],
          ...(canSeeArchive ? [['archive', '🗄️ الأرشيف']] as const : []),
        ] as const).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setView(key)}
            className={`px-4 py-2 font-bold transition ${view === key ? 'bg-emerald-600 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {view === 'accounts' ? (
        <LoginAccountsPanel
          busyId={actions.regBusy}
          notify={notify}
          // Their file, and their booking, from the row itself. A person who
          // signed up is a person the desk works on; making them go and find
          // the same person on another screen first is what left hundreds of
          // accounts sitting here untouched.
          onOpenProfile={row => {
            if (row.subscriberId || row.clientCode) {
              actions.openClient(String(row.clientCode || row.subscriberId));
              return;
            }
            void actions.convertThenOpen(row.id, row.name);
          }}
          onBookAndPay={row => {
            if (row.subscriberId) { onBook?.(String(row.subscriberId), 'subscriber'); return; }
            void actions.convertThenBook({ id: row.id, name: row.name || '', type: 'registration' } as ClientRow);
          }}
        />
      ) : view === 'social' ? <SocialContactsPanel notify={notify} courses={allCourseOptions} onAdded={list.refreshPage} />
      : view === 'archive' ? <ArchivedClientsTab notify={notify} /> : (<>
        <ClientDbFilters
          search={list.search} onSearch={value => { list.setSearch(value); list.setPage(0); picks.clear(); }}
          typeFilter={list.typeFilter} onType={refilter(list.setTypeFilter)}
          branchFilter={list.branchFilter} onBranch={refilter(list.setBranchFilter)} branchOptions={branchOptions}
          courseFilter={list.courseFilter} onCourse={refilter(list.setCourseFilter)} courseOptions={allCourseOptions}
          // Sorting keeps what was ticked.
          sort={list.sort} onSort={value => { list.setSort(value); list.setPage(0); }}
          seen={list.summary.seen}
          total={list.total} loading={list.loadingRows} failed={list.rowsFailed} onRetry={list.retry}
        />

        <ClientDbBulkBar
          count={picks.keys.size}
          onExport={exportSelectedCSV}
          onCopyPhones={() => { void copyText(phonesOf(picks.picked())).then(ok => notify(ok ? 'success' : 'error', ok ? 'تم نسخ الأرقام' : 'تعذر النسخ — المتصفح منع الوصول للحافظة')); }}
          onClear={picks.clear}
        />

        <div className={isMobile ? '' : 'bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden'}>
          <ClientDbTable
            rows={list.rows} isMobile={isMobile} picked={picks.keys} allPagePicked={picks.allOfPagePicked}
            onToggle={picks.toggle} onTogglePage={picks.togglePage} branchLabel={branchLabel}
            canArchive={isAdmin} busyId={actions.regBusy}
            onOpen={row => actions.openClient(row.clientCode || row.id)}
            onConvertToLead={row => { void actions.convertRegistration(row.id, 'lead', row.name); }}
            onBook={actions.bookRow} onArchive={row => { void actions.removeClient(row); }}
            canMerge={isAdmin} onMerge={setMerging}
            onLinked={list.refreshPage}
          />
          <ClientDbPager page={list.page} totalPages={list.totalPages} total={list.total} onPage={list.setPage} />
        </div>
        {merging && <MergeClientDialog row={merging} notify={notify} onClose={() => setMerging(null)} onChanged={list.refreshPage} />}
      </>)}
    </div>
  );
}
