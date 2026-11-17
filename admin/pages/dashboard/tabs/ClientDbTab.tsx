import { useEffect, useMemo, useRef, useState } from 'react';
import { copyText } from '../../../../shared/copyText';
import {
  Search, Users, UserCheck, UserPlus, MessageSquare,
  CreditCard, Download, ExternalLink, BookOpen, CheckSquare, Square, Trash2,
} from 'lucide-react';
import { useSiteData } from '../../../context/SiteDataContext';
import { hasPermission, type PermissionKey, type RoleKey } from '../../../constants/permissions';
import { mysqlAdmin } from '../../../lib/mysqlapi';
import { useBranches } from '../../../hooks/useBranches';
import { useNavigate } from 'react-router-dom';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { ClientDbCard } from './client-db/ClientDbCard';
import { LoginAccountsPanel } from './client-db/LoginAccountsPanel';
import { LinkAccount } from './client-db/LinkAccount';
import ArchivedClientsTab from './ArchivedClientsTab';
import { toDialable } from '../../../lib/whatsappLink';
import { confirmDialog } from '../../../../shared/ui/confirmDialog';
import { downloadCsv } from '../../../../shared/csv';
import { cairoDay } from '../../../../shared/cairoDate';
import { branchNameAr } from '../../../constants/branches';
import { phoneShown } from '../../../../shared/phoneDisplay';
import { useRememberedState } from '../../../lib/rememberedState';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

// clientType: raw value from DB (e.g. 'ONLINE_LOCAL_NEW', 'LEAD_INTL_OLD', null)
type ClientRow = {
  id: string;
  clientCode: string;
  name: string;
  phone: string;
  email: string;
  type: 'subscriber' | 'lead' | 'registration';
  clientType: string | null;  // new taxonomy e.g. ONLINE_LOCAL_NEW
  subType: 'online' | 'daqqi' | 'regular' | null; // derived for filters/stats
  status: string;
  branch: string;
  createdAt: string;
  totalPaid: number;
  assignedSalesName: string;
  courseNames: string;
  courseIds: string[];
  // Only a client has them: the export ends with the links of the pictures on file.
  nameEn?: string;
  nationalId?: string;
  personalPhotoUrl?: string;
  idPhotoUrl?: string;
};

function normPhone(p: string) {
  return (p || '').replace(/\D/g, '').replace(/^(002|00)?20/, '').replace(/^0/, '');
}

// Delegates to the shared rule — this used to build country code "2".
function waLink(phone: string) {
  const dialable = toDialable(phone);
  return dialable ? `https://wa.me/${dialable}` : null;
}

// Map: clientType → { Arabic label, entity category, badge color }
const CLIENT_TYPE_INFO: Record<string, { label: string; entity: string; color: string }> = {
  ONLINE_LOCAL_NEW: { label: 'أونلاين محلي جديد',   entity: 'مشترك',       color: 'bg-blue-100 text-blue-700'     },
  ONLINE_LOCAL_OLD: { label: 'أونلاين محلي قديم',    entity: 'مشترك',       color: 'bg-blue-100 text-blue-700'     },
  ONLINE_SAUDI_NEW: { label: 'أونلاين سعودي جديد',  entity: 'مشترك',       color: 'bg-sky-100 text-sky-700'       },
  ONLINE_SAUDI_OLD: { label: 'أونلاين سعودي قديم',   entity: 'مشترك',       color: 'bg-sky-100 text-sky-700'       },
  ONLINE_ABROAD:    { label: 'أونلاين دولي',         entity: 'مشترك',       color: 'bg-cyan-100 text-cyan-700'     },
  DAQQI_NEW:        { label: 'دقي جديد',             entity: 'مشترك',       color: 'bg-violet-100 text-violet-700' },
  DAQQI_OLD:        { label: 'دقي قديم',             entity: 'مشترك',       color: 'bg-violet-100 text-violet-700' },
  QATAMIYA:         { label: 'التجمع',             entity: 'مشترك',       color: 'bg-emerald-100 text-emerald-700'},
  LEAD_LOCAL_NEW:   { label: 'محلي جديد',            entity: 'عميل محتمل',  color: 'bg-amber-100 text-amber-700'   },
  LEAD_LOCAL_OLD:   { label: 'محلي قديم',            entity: 'عميل محتمل',  color: 'bg-amber-100 text-amber-700'   },
  LEAD_INTL_NEW:    { label: 'داتا سعودي',            entity: 'عميل محتمل',  color: 'bg-orange-100 text-orange-700' },
  LEAD_INTL_OLD:    { label: 'داتا سعودي',            entity: 'عميل محتمل',  color: 'bg-orange-100 text-orange-700' },
};

// Derive legacy subType from clientType for filters/stats
function getSubType(branch: string, clientType?: string | null): 'online' | 'daqqi' | 'regular' {
  if (clientType) {
    const ct = clientType.toUpperCase();
    if (ct === 'QATAMIYA') return 'regular';
    if (ct.startsWith('DAQQI')) return 'daqqi';
    if (ct.startsWith('ONLINE') || ct.startsWith('LEAD_LOCAL') || ct.startsWith('LEAD_INTL')) return 'online';
  }
  const b = (branch || '').toUpperCase();
  if (!b || b === 'OTHER') return 'online';
  if (b.startsWith('DAQQI') || b === 'TAGAMOA') return 'daqqi';
  if (b.startsWith('ONLINE')) return 'online';
  if (b === 'QATAMIYA') return 'regular';
  return 'online';
}

// Fallback labels when no clientType set
const SUB_TYPE_LABEL: Record<string, string> = {
  online: 'مشترك أونلاين',
  daqqi: 'مشترك الدقي',
  regular: 'مشترك',
};
const SUB_TYPE_COLOR: Record<string, string> = {
  online: 'bg-blue-100 text-blue-700',
  daqqi: 'bg-violet-100 text-violet-700',
  regular: 'bg-emerald-100 text-emerald-700',
};

export default function ClientDbTab({ notify, onBook }: { notify: NotifyFn; onBook?: (id: string, type: 'subscriber' | 'lead') => void }) {
  const { courses, reloadSubscribers, deleteSubscriber, deleteLead, isAdmin, authUser, currentStaff } = useSiteData();
  const branches = useBranches();
  const navigate = useNavigate();
  const isMobile = useIsMobile();

  /** What a row is called and coloured, for the table and the phone's card alike. */
  const describeRow = (c: ClientRow) => {
    const isRegistration = c.type === 'registration';
    const typeInfo = c.clientType ? CLIENT_TYPE_INFO[c.clientType] : null;
    const typeLabel = isRegistration
      ? 'تسجيل موقع'
      : typeInfo
        ? typeInfo.label
        : (c.subType ? SUB_TYPE_LABEL[c.subType] : 'عميل محتمل');
    const typeColor = isRegistration
      ? 'bg-slate-100 text-slate-700'
      : typeInfo
        ? typeInfo.color
        : (c.subType ? SUB_TYPE_COLOR[c.subType] : 'bg-amber-100 text-amber-700');
    const entityLabel = isRegistration
      ? 'لم يُصنَّف بعد'
      : typeInfo
        ? typeInfo.entity
        : (c.type === 'subscriber' ? 'مشترك' : 'عميل محتمل');
    return { isRegistration, typeLabel, typeColor, entityLabel };
  };
  const bookRow = (c: ClientRow) => {
    // A site registration used to be turned away here with "convert it from the registrations page first",
    // which meant leaving this screen, finding the same person again, and coming back — for a step the button
    // can simply take. Converting is also what issues the client code, which is why a self-registered visitor
    // appeared to have none.
    if (c.type === 'registration') { void convertThenBook(c); return; }
    // The payment window reads the person from the server (Dashboard handleClientDbBook); with no window here, their own page's payments tab opens.
    if (onBook) onBook(c.id, c.type as 'subscriber' | 'lead');
    else navigate(`/client/${c.clientCode || c.id}`, { state: { openTab: 'payments' } });
  };

  const [regBusy, setRegBusy] = useState<string | null>(null);
  // A write on a row (convert, archive) re-reads the page the screen is on.
  const [refreshTick, setRefreshTick] = useState(0);
  const refreshPage = () => setRefreshTick(tick => tick + 1);

  const convertRegistration = async (id: string, to: 'online' | 'lead', name: string) => {
    setRegBusy(id);
    try {
      if (to === 'online') await mysqlAdmin.convertRegistrationToOnline(id, 'ONLINE_EGYPT');
      else await mysqlAdmin.convertRegistrationToLead(id);
      refreshPage();
      notify('success', to === 'online'
        ? `تم تحويل ${name || 'العميل'} لعميل أونلاين`
        : `تم تحويل ${name || 'العميل'} لعميل محتمل`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذّر التحويل');
    } finally { setRegBusy(null); }
  };

  // Taking money from someone who signed up on the site is one action, not two.
  // Converting is also what issues their client code, so this is the moment the
  // code appears — a registration has none because it is not a client yet.
  const convertThenBook = async (row: ClientRow) => {
    if (!await confirmDialog({
      title: 'تحويل لعميل أونلاين',
      message: [
        `${row.name || 'هذا المسجَّل'} لسه تسجيل موقع.`,
        'هيتحوّل لعميل أونلاين ويتصدر له كود عميل، وبعدها تسجّل الدفعة.',
      ].join('\n'),
      confirmLabel: 'تحويل',
      tone: 'normal',
    })) return;
    setRegBusy(row.id);
    try {
      const { subscriberId } = await mysqlAdmin.convertRegistrationToOnline(row.id, 'ONLINE_EGYPT');
      refreshPage();
      await reloadSubscribers();
      notify('success', `تم تحويل ${row.name || 'العميل'} لعميل أونلاين — افتح الدفع الآن`);
      if (onBook && subscriberId) onBook(String(subscriberId), 'subscriber');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذّر تحويل التسجيل لعميل');
    } finally { setRegBusy(null); }
  };

  // Opening the file of somebody who is still only a sign-up: they have no file
  // yet, so this makes one — the same conversion the booking button does, minus
  // the payment — and lands on it.
  const convertThenOpen = async (userId: string, name: string | null) => {
    setRegBusy(userId);
    try {
      const { subscriberId } = await mysqlAdmin.convertRegistrationToOnline(userId, 'ONLINE_EGYPT');
      refreshPage();
      await reloadSubscribers();
      notify('success', `تم تحويل ${name || 'العميل'} لعميل أونلاين`);
      if (subscriberId) navigate(`/client/${subscriberId}`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذّر فتح ملف العميل');
    } finally { setRegBusy(null); }
  };

  const removeClient = async (row: ClientRow) => {
    const label = row.type === 'lead' ? 'العميل المحتمل' : 'العميل';
    // In-app, because window.confirm can be switched off. Chrome offers
    // "prevent this page from creating additional dialogs" after the second
    // one, and from then on confirm() returns false instantly — the click made
    // no request, showed no error and said nothing, which is what
    // "مش بيقبل ابدا" was. The delete itself was never broken.
    if (!await confirmDialog({
      title: `حذف ${label}`,
      message: [
        `${row.name || 'بدون اسم'}`,
        'الحذف أرشفة — البيانات والمدفوعات تفضل محفوظة ويمكن استعادتها من «أرشيف العملاء».',
      ].join('\n'),
    })) return;
    setRegBusy(row.id);
    try {
      const ok = row.type === 'lead' ? await deleteLead(row.id) : await deleteSubscriber(row.id);
      notify(ok ? 'success' : 'error', ok ? `تمت أرشفة ${row.name || label}` : 'تعذر الحذف');
      if (ok) refreshPage();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر الحذف');
    } finally { setRegBusy(null); }
  };

  const [view, setView] = useRememberedState<'clients' | 'accounts' | 'archive'>('clients.view', 'clients');
  // «الأرشيف»: every client deleted from the system — deleting archives them,
  // payments and courses kept — with «استعادة». For whoever may delete (the
  // archive route asks the same permission).
  const canSeeArchive = isAdmin || authUser?.permissions === '*'
    || (Array.isArray(authUser?.permissions) && authUser.permissions.includes('delete_subscribers'));
  const [search, setSearch] = useRememberedState('clients.search', '');
  // One view of the database: this table, which asks the server for the search too (api/routes/misc/clientDbList.js). «البحث في قاعدة البيانات كاملة» above it showed the same
  // people a second time and is gone (4 Nov 2026).
  const emptyMessage = 'لا توجد نتائج';
  const [typeFilter, setTypeFilter] = useRememberedState<'all' | 'subscriber' | 'subscriber_online' | 'subscriber_daqqi' | 'subscriber_regular' | 'lead' | 'lead_local' | 'lead_intl' | 'registration'>('clients.type', 'all');
  const [branchFilter, setBranchFilter] = useRememberedState('clients.branch', '');
  const [courseFilter, setCourseFilter] = useRememberedState('clients.course', '');
  const [sort, setSort] = useRememberedState<'date_desc' | 'date_asc' | 'name_asc'>('clients.sort', 'date_desc');
  const [page, setPage] = useRememberedState('clients.page', 0);
  const PAGE_SIZE = 50;

  // Multi-select
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // The table and the numbers are the server's, over every client, lead and site sign-up in the caller's reach (api/routes/misc/clientDbList.js): this screen
  // counted the 500 clients and 500 leads its browser had loaded and called that the whole database (3 Nov 2026).
  const [rows, setRows] = useState<ClientRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loadingRows, setLoadingRows] = useState(false);
  const [rowsFailed, setRowsFailed] = useState(false);
  const [summary, setSummary] = useState({ total: 0, subscribers: 0, online: 0, daqqi: 0, leads: 0, registrations: 0, leftOut: { hidden: 0, archived: 0, merged: 0, converted: 0 }, seen: { subscribers: true, leads: true, registrations: true } as { subscribers: boolean; leads: boolean; registrations: boolean } | undefined });
  const [summaryFailed, setSummaryFailed] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  const [debouncedSearch, setDebouncedSearch] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    let alive = true;
    // The numbers are the server's and take a few seconds on a big database: a failure is said, kept apart from the last numbers (not turned into zeros), and asked once more.
    const ask = (attempt: number) => mysqlAdmin.adminGet<typeof summary>('/admin/client-db/summary')
      .then(result => { if (alive) { setSummary(result); setSummaryFailed(false); } })
      .catch(() => { if (!alive) return; if (attempt < 1) setTimeout(() => { if (alive) void ask(attempt + 1); }, 2500); else setSummaryFailed(true); });
    void ask(0);
    return () => { alive = false; };
  }, [refreshTick, retryTick]);
  useEffect(() => {
    if (view !== 'clients') return undefined;
    let alive = true;
    setLoadingRows(true);
    const query = new URLSearchParams({ type: typeFilter, sort, limit: String(PAGE_SIZE), offset: String(page * PAGE_SIZE) });
    if (branchFilter) query.set('branch', branchFilter);
    if (courseFilter) query.set('course', courseFilter);
    if (debouncedSearch.length >= 2) query.set('q', debouncedSearch);
    mysqlAdmin.adminGet<{ rows: Array<Omit<ClientRow, 'type' | 'subType'> & { kind: ClientRow['type'] }>; total: number }>(`/admin/client-db/page?${query.toString()}`)
      .then(result => {
        if (!alive) return;
        setRowsFailed(false);
        setRows(result.rows.map(({ kind, ...row }) => ({
          ...row, type: kind, subType: kind === 'subscriber' ? getSubType(row.branch, row.clientType) : null,
        })));
        setTotal(result.total);
      })
      // The rows already on screen stay (a failed page is not an empty database); the toast says so and the button above asks again.
      .catch(error => { if (alive) { setRowsFailed(true); notify('error', error instanceof Error ? error.message : 'تعذر تحميل قاعدة العملاء'); } })
      .finally(() => { if (alive) setLoadingRows(false); });
    return () => { alive = false; };
  }, [view, typeFilter, branchFilter, courseFilter, sort, page, debouncedSearch, refreshTick, retryTick, notify]);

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

  function clearPicked() { setSelectedIds(new Set()); pickedRows.current.clear(); }
  const totalPages = Math.ceil(total / PAGE_SIZE);
  const pageRows = rows;
  const pageRowKeys = pageRows.map(c => `${c.type}-${c.id}`);
  const allPageSelected = pageRowKeys.length > 0 && pageRowKeys.every(k => selectedIds.has(k));
  // What was ticked on other pages stays ticked: the export and the copied numbers read these rows, not only the page on screen.
  const pickedRows = useRef(new Map<string, ClientRow>());
  const stats = summary;

  function toggleSelect(key: string) {
    const row = rows.find(c => `${c.type}-${c.id}` === key);
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(key)) { next.delete(key); pickedRows.current.delete(key); } else { next.add(key); if (row) pickedRows.current.set(key, row); }
      return next;
    });
  }

  function togglePageAll() {
    if (allPageSelected) {
      setSelectedIds(prev => {
        const next = new Set(prev);
        pageRowKeys.forEach(k => { next.delete(k); pickedRows.current.delete(k); });
        return next;
      });
    } else {
      setSelectedIds(prev => {
        const next = new Set(prev);
        pageRows.forEach(row => { next.add(`${row.type}-${row.id}`); pickedRows.current.set(`${row.type}-${row.id}`, row); });
        return next;
      });
    }
  }

  function exportSelectedCSV() {
    const rows = [...pickedRows.current.values()];
    const header = ['الاسم', 'الكود', 'الهاتف', 'الإيميل', 'النوع', 'الفرع', 'الكورسات', 'المدفوع', 'المبيعات', 'التاريخ', 'الاسم بالإنجليزي', 'الرقم القومي', 'رابط الصورة الشخصية', 'رابط صورة الهوية'];
    // The values used to be joined raw, with only الكورسات wrapped in quotes and
    // the quotes inside it left undoubled. A course list with a comma in it
    // opened an extra column, and a name written «أحمد "أبو مازن"» ended its
    // field early — every heading after it in that row was then wrong.
    const lines = rows.map(c => [
      c.name, c.clientCode, c.phone, c.email,
      (() => { const ti = c.clientType ? CLIENT_TYPE_INFO[c.clientType] : null; return ti ? `${ti.label} - ${ti.entity}` : (c.subType ? SUB_TYPE_LABEL[c.subType] : 'عميل محتمل'); })(),
      c.branch, c.courseNames, c.totalPaid, c.assignedSalesName, cairoDay(c.createdAt),
      // The whole row first, the links of the pictures last.
      c.nameEn || '', c.nationalId || '', c.personalPhotoUrl || '', c.idPhotoUrl || '',
    ]);
    downloadCsv('clients_export', [header, ...lines]);
    notify('success', `تم تصدير ${rows.length} عميل`);
  }

  return (
    <div className="space-y-4 animate-fade-in" dir="rtl">
      {/* Header */}
      <div className="bg-gradient-to-r from-emerald-600 to-teal-600 rounded-2xl p-5 text-white">
        <h2 className="text-xl font-extrabold flex items-center gap-2">
          <Users size={22} /> قاعدة العملاء الموحدة
        </h2>
        <p className="text-emerald-100 text-xs mt-1">جميع المشتركين والعملاء المحتملين في مكان واحد</p>
        <div className="flex gap-3 mt-3 flex-wrap">
          {[
            { label: 'الإجمالي', value: stats.total, icon: Users },
            { label: 'مشتركون', value: stats.subscribers, icon: UserCheck },
            { label: 'أونلاين', value: stats.online },
            { label: 'الدقي', value: stats.daqqi },
            // A count outside this account's reach is not drawn (the server says which it counted): «محتملون 0» read as «no leads».
            ...(stats.seen?.leads === false ? [] : [{ label: 'محتملون', value: stats.leads, icon: UserPlus }]),
            ...(stats.seen?.registrations === false ? [] : [{ label: 'تسجيلات الموقع', value: stats.registrations }]),
          ].map(({ label, value }) => (
            <div key={label} className="bg-white/20 rounded-xl px-3 py-1.5 text-center">
              <p className="text-lg font-black">{value.toLocaleString('ar-EG-u-nu-latn')}</p>
              <p className="text-xs opacity-90">{label}</p>
            </div>
          ))}
        </div>
        {summaryFailed && (
          <p className="mt-2 text-xs text-amber-100">
            تعذر تحميل الأرقام — الأرقام اللي فوق مش محدّثة.{' '}
            <button type="button" onClick={() => setRetryTick(tick => tick + 1)} className="font-bold underline">إعادة المحاولة</button>
          </p>
        )}
        {!summaryFailed && (stats.leftOut.hidden + stats.leftOut.archived + stats.leftOut.merged + stats.leftOut.converted) > 0 && (
          <p className="mt-2 text-[11px] text-emerald-100">
            مش محسوب في الإجمالي (موجود في «المحتملين» الأصلي): {stats.leftOut.hidden.toLocaleString('ar-EG-u-nu-latn')} مخفي · {stats.leftOut.archived.toLocaleString('ar-EG-u-nu-latn')} مؤرشف · {stats.leftOut.merged.toLocaleString('ar-EG-u-nu-latn')} اندمج في غيره · {stats.leftOut.converted.toLocaleString('ar-EG-u-nu-latn')} بقى مشترك
          </p>
        )}
      </div>

      {/* View switcher — the sign-in log is an authentication trail, not a CRM
          record, so it gets its own view instead of being mixed into the client
          and lead list. */}
      <div className="flex rounded-xl border border-gray-200 overflow-hidden text-xs w-fit">
        {([
          ['clients', 'قاعدة العملاء'],
          // The accounts and their sign-in log are one page (client-db/LoginAccountsPanel).
          ['accounts', 'تسجيلات الدخول'],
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
          busyId={regBusy}
          notify={notify}
          // Their file, and their booking, from the row itself. A person who
          // signed up is a person the desk works on; making them go and find
          // the same person on another screen first is what left hundreds of
          // accounts sitting here untouched.
          onOpenProfile={row => {
            if (row.subscriberId || row.clientCode) {
              navigate(`/client/${row.clientCode || row.subscriberId}`);
              return;
            }
            void convertThenOpen(row.id, row.name);
          }}
          onBookAndPay={row => {
            if (row.subscriberId) { onBook?.(String(row.subscriberId), 'subscriber'); return; }
            void convertThenBook({ id: row.id, name: row.name || '', type: 'registration' } as ClientRow);
          }}
        />
      ) : view === 'archive' ? <ArchivedClientsTab notify={notify} /> : (<>

      {/* Filters */}
      <div className="bg-white border border-gray-200 rounded-2xl p-3 shadow-sm">
        <div className="flex flex-wrap gap-2 items-center">
          {/* Search — compact */}
          <div className="relative w-48">
            <Search size={14} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              placeholder="اسم / هاتف / كود..."
              value={search}
              onChange={e => { setSearch(e.target.value); setPage(0); clearPicked(); }}
              className="w-full border border-gray-200 rounded-lg pr-8 px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-300"
            />
          </div>

          {/* Type filter with online/daqqi distinction */}
          <select
            value={typeFilter}
            onChange={e => { setTypeFilter(e.target.value as typeof typeFilter); setPage(0); clearPicked(); }}
            className="border border-gray-200 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-300"
          >
            <option value="all">كل الأنواع</option>
            <option value="subscriber">مشتركون (كل)</option>
            <option value="subscriber_online">مشتركون أونلاين</option>
            <option value="subscriber_daqqi">مشتركو الدقي</option>
            <option value="subscriber_regular">مشتركو التجمع</option>
            {stats.seen?.leads !== false && (<>
              <option value="lead">عملاء محتملون (كل)</option>
              <option value="lead_local">عملاء محتملون محليون</option>
              <option value="lead_intl">عملاء محتملون دوليون</option>
            </>)}
            {stats.seen?.registrations !== false && <option value="registration">تسجيلات الموقع (غير مصنَّفة)</option>}
          </select>

          {/* Branch filter */}
          {branchOptions.length > 1 && (
            <select
              value={branchFilter}
              onChange={e => { setBranchFilter(e.target.value); setPage(0); clearPicked(); }}
              className="border border-gray-200 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-300"
            >
              <option value="">كل الفروع</option>
              {branchOptions.map(b => (
                <option key={b.value} value={b.value}>{b.label}</option>
              ))}
            </select>
          )}

          {/* Course filter */}
          {allCourseOptions.length > 0 && (
            <select
              value={courseFilter}
              onChange={e => { setCourseFilter(e.target.value); setPage(0); clearPicked(); }}
              className="border border-gray-200 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-300 max-w-[160px]"
            >
              <option value="">كل الكورسات</option>
              {allCourseOptions.map(c => (
                <option key={c.id} value={c.id}>{c.title}</option>
              ))}
            </select>
          )}

          {/* Sort */}
          <select
            value={sort}
            onChange={e => { setSort(e.target.value as typeof sort); setPage(0); }}
            className="border border-gray-200 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-300"
          >
            <option value="date_desc">الأحدث أولاً</option>
            <option value="date_asc">الأقدم أولاً</option>
            <option value="name_asc">أبجدي</option>
          </select>

          <span className="text-xs text-gray-500 font-medium mr-auto">
            {total.toLocaleString('ar-EG-u-nu-latn')} نتيجة{loadingRows ? ' …' : ''}
            {rowsFailed && <button type="button" onClick={() => setRetryTick(tick => tick + 1)} className="mr-2 rounded-lg bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">تعذر التحميل — إعادة المحاولة</button>}
          </span>
        </div>
      </div>

      {/* Bulk action bar */}
      {selectedIds.size > 0 && (
        <div className="bg-indigo-50 border border-indigo-200 rounded-xl px-4 py-2.5 flex items-center gap-3 flex-wrap">
          <span className="text-indigo-700 font-bold text-sm">{selectedIds.size} عميل محدد</span>
          <button
            onClick={exportSelectedCSV}
            className="flex items-center gap-1.5 bg-indigo-600 text-white text-xs font-bold px-3 py-1.5 rounded-lg hover:bg-indigo-700 transition"
          >
            <Download size={13} /> تصدير CSV
          </button>
          <button
            onClick={() => {
              const phones = [...pickedRows.current.values()]
                .filter(c => c.phone)
                .map(c => c.phone)
                .join('\n');
              void copyText(phones).then(ok => notify(ok ? 'success' : 'error', ok ? 'تم نسخ الأرقام' : 'تعذر النسخ — المتصفح منع الوصول للحافظة'));
            }}
            className="flex items-center gap-1.5 bg-green-600 text-white text-xs font-bold px-3 py-1.5 rounded-lg hover:bg-green-700 transition"
          >
            <MessageSquare size={13} /> نسخ الأرقام
          </button>
          <button
            onClick={() => clearPicked()}
            className="text-gray-500 text-xs hover:text-gray-700 mr-auto"
          >
            إلغاء التحديد
          </button>
        </div>
      )}

      {/* Table */}
      <div className={isMobile ? '' : 'bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden'}>
        {isMobile ? (
          <div className="space-y-2.5">
            {pageRows.length === 0 && <p className="rounded-2xl border border-dashed border-gray-200 bg-white py-12 text-center text-sm text-gray-400">{emptyMessage}</p>}
            {pageRows.map(c => {
              const rowKey = `${c.type}-${c.id}`;
              const { isRegistration, typeLabel, typeColor } = describeRow(c);
              return (
                <ClientDbCard key={rowKey} row={c} selected={selectedIds.has(rowKey)} onToggle={() => toggleSelect(rowKey)}
                  typeLabel={typeLabel} typeColor={typeColor} branch={branchLabel(c.branch)} wa={waLink(c.phone)}
                  isRegistration={isRegistration} canArchive={isAdmin} busy={regBusy === c.id}
                  onOpen={() => navigate(`/client/${c.clientCode || c.id}`)}
                  onConvert={() => void convertRegistration(c.id, 'lead', c.name)}
                  onBook={() => bookRow(c)} onArchive={() => void removeClient(c)} />
              );
            })}
          </div>
        ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" dir="rtl">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>
                {/* Checkbox col */}
                <th className="px-3 py-3 text-center w-8">
                  <button onClick={togglePageAll} className="text-gray-400 hover:text-indigo-600 transition" title="تحديد الكل في الصفحة">
                    {allPageSelected
                      ? <CheckSquare size={15} className="text-indigo-600" />
                      : <Square size={15} />}
                  </button>
                </th>
                <th className="px-3 py-3 text-right font-bold text-gray-600 text-xs w-24">الكود</th>
                <th className="px-3 py-3 text-right font-bold text-gray-600 text-xs">الاسم</th>
                <th className="px-3 py-3 text-right font-bold text-gray-600 text-xs">النوع</th>
                <th className="px-3 py-3 text-right font-bold text-gray-600 text-xs">الهاتف</th>
                <th className="px-3 py-3 text-right font-bold text-gray-600 text-xs">الفرع</th>
                <th className="px-3 py-3 text-right font-bold text-gray-600 text-xs">الكورسات</th>
                <th className="px-3 py-3 text-center font-bold text-gray-600 text-xs">المدفوع</th>
                <th className="px-3 py-3 text-center font-bold text-gray-600 text-xs">التاريخ</th>
                <th className="px-3 py-3 text-center font-bold text-gray-600 text-xs">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {pageRows.length === 0 && (
                <tr>
                  <td colSpan={10} className="text-center py-16 text-gray-400">
                    <Users size={32} className="mx-auto mb-2 opacity-30" />
                    <p>{emptyMessage}</p>
                  </td>
                </tr>
              )}
              {pageRows.map(c => {
                const rowKey = `${c.type}-${c.id}`;
                const isSelected = selectedIds.has(rowKey);
                const wa = waLink(c.phone);
                const profilePath = `/client/${c.clientCode || c.id}`;
                const { isRegistration, typeLabel, typeColor, entityLabel } = describeRow(c);
                return (
                  <tr key={rowKey} className={`transition ${isSelected ? 'bg-indigo-50' : 'hover:bg-gray-50'}`}>
                    {/* Checkbox */}
                    <td className="px-3 py-3 text-center">
                      <button onClick={() => toggleSelect(rowKey)} role="checkbox" aria-checked={isSelected} aria-label="تحديد العميل" className="text-gray-400 hover:text-indigo-600 transition">
                        {isSelected
                          ? <CheckSquare size={15} className="text-indigo-600" />
                          : <Square size={15} />}
                      </button>
                    </td>
                    {/* Client code — first column */}
                    <td className="px-3 py-3">
                      {c.clientCode
                        ? <span className="text-xs text-indigo-500 font-mono bg-indigo-50 px-1.5 py-0.5 rounded">#{c.clientCode}</span>
                        : <span className="text-gray-300 text-xs">—</span>}
                    </td>
                    {/* Name + email */}
                    <td className="px-3 py-3">
                      <button
                        onClick={() => { if (!isRegistration) navigate(profilePath); }}
                        className="font-semibold text-indigo-700 hover:text-indigo-900 hover:underline text-sm text-right transition"
                      >
                        {c.name}
                      </button>
                      {c.email && !c.email.endsWith('@lead.local') && (
                        <div className="text-xs text-gray-400 mt-0.5 truncate max-w-[160px]" title={c.email}>{c.email}</div>
                      )}
                      {isRegistration && <div className="mt-1"><LinkAccount row={{ id: c.id, name: c.name, email: c.email || null, phone: c.phone || null }} onLinked={refreshPage} /></div>}
                    </td>
                    {/* Type badge */}
                    <td className="px-3 py-3">
                      <div className="flex flex-col gap-0.5">
                        <span className={`text-xs font-bold px-2 py-0.5 rounded-full whitespace-nowrap ${typeColor}`}>
                          {typeLabel}
                        </span>
                        <span className="text-[10px] text-gray-400 pr-1">{entityLabel}</span>
                      </div>
                    </td>
                    {/* Phone */}
                    <td className="px-3 py-3 text-gray-600 text-xs font-mono">{phoneShown(c.phone) || '—'}</td>
                    {/* Branch */}
                    <td className="px-3 py-3 text-gray-500 text-xs">
                      {branchLabel(c.branch)}
                    </td>
                    {/* Courses */}
                    <td className="px-3 py-3 text-gray-600 text-xs max-w-[150px] truncate" title={c.courseNames}>
                      {c.courseNames
                        ? <span className="flex items-center gap-1"><BookOpen size={11} className="text-gray-400 shrink-0" />{c.courseNames}</span>
                        : '—'}
                    </td>
                    {/* Total paid */}
                    <td className="px-3 py-3 text-center font-bold text-emerald-700 text-sm">
                      {c.totalPaid > 0 ? `${c.totalPaid.toLocaleString('ar-EG-u-nu-latn')} ج` : '—'}
                    </td>
                    {/* Date */}
                    <td className="px-3 py-3 text-center text-gray-400 text-xs">
                      {c.createdAt ? cairoDay(c.createdAt) : '—'}
                    </td>
                    {/* Actions */}
                    <td className="px-3 py-3">
                      <div className="flex items-center gap-1.5 justify-center">
                        {/* A registration has no client record yet, so there is
                            no profile page to open. The "أونلاين" button that
                            used to sit here is gone: converting to an online
                            client is what the حجز/دفعة button now does on its
                            way to taking the money, so keeping a second button
                            for the same conversion only split one action in
                            two. "محتمل" stays, as a plain icon like the rest. */}
                        {isRegistration ? (
                          <button
                            onClick={() => void convertRegistration(c.id, 'lead', c.name)}
                            disabled={regBusy === c.id}
                            className="p-1.5 rounded-lg text-amber-600 hover:bg-amber-50 hover:text-amber-700 transition disabled:opacity-50"
                            title="تحويل لعميل محتمل"
                          >
                            <UserPlus size={13} />
                          </button>
                        ) : (
                          <button
                            onClick={() => navigate(profilePath)}
                            className="p-1.5 rounded-lg text-indigo-500 hover:bg-indigo-50 hover:text-indigo-700 transition"
                            title="فتح ملف العميل"
                          >
                            <ExternalLink size={13} />
                          </button>
                        )}
                        {/* WhatsApp */}
                        {wa && (
                          <a
                            href={wa}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="p-1.5 rounded-lg text-green-600 hover:bg-green-50 hover:text-green-700 transition"
                            title="واتس أب"
                          >
                            <MessageSquare size={13} />
                          </a>
                        )}
                        {/* Booking/payment — all client types */}
                        <button
                          onClick={() => bookRow(c)}
                          className="p-1.5 rounded-lg text-emerald-600 hover:bg-emerald-50 hover:text-emerald-700 transition"
                          title="حجز / دفعة"
                        >
                          <CreditCard size={13} />
                        </button>
                        {/* Deleting a client archives them — the record and its
                            payments survive and can be restored from أرشيف
                            العملاء. Admin only, because it removes someone from
                            everyone else's lists. */}
                        {isAdmin && !isRegistration && (
                          <button
                            onClick={() => void removeClient(c)}
                            disabled={regBusy === c.id}
                            className="p-1.5 rounded-lg text-red-500 hover:bg-red-50 hover:text-red-700 transition disabled:opacity-50"
                            title="حذف (أرشفة)"
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between px-4 py-3 border-t border-gray-100 bg-gray-50">
            <button
              onClick={() => setPage(p => Math.max(0, p - 1))}
              disabled={page === 0}
              className="px-3 py-1.5 text-xs font-bold bg-white border border-gray-200 rounded-lg disabled:opacity-40 hover:bg-gray-50 transition"
            >
              السابق
            </button>
            <span className="text-xs text-gray-500">
              صفحة {page + 1} من {totalPages} ({total.toLocaleString('ar-EG-u-nu-latn')} نتيجة)
            </span>
            <button
              onClick={() => setPage(p => Math.min(totalPages - 1, p + 1))}
              disabled={page === totalPages - 1}
              className="px-3 py-1.5 text-xs font-bold bg-white border border-gray-200 rounded-lg disabled:opacity-40 hover:bg-gray-50 transition"
            >
              التالي
            </button>
          </div>
        )}
      </div>
      </>)}
    </div>
  );
}
