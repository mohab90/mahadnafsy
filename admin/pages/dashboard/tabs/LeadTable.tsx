import React from 'react';
import { cairoDateOnly, cairoDateTime, cairoDateTimeInput, cairoDay, cairoInputToUtc } from '../../../../shared/cairoDate';
import { ExternalLink, Eye, EyeOff, Phone, Trash2, Wallet } from 'lucide-react';
import { useResizableCols } from '../../../components/useResizableCols';
import { mysqlAdmin } from '../../../lib/mysqlapi';
import type { BranchType, Bundle, LeadItem, LeadStatus, SubscriberItem } from '../../../types';
import { BRANCH_ENUM_LABELS, ROTTEN_CFG, STALE_BADGES_SHOWN, STATUS_CFG, getRottenLevel, communicationsNewestFirst } from './leadUtils';
import { crmStatusLabels } from '../dashboardShared';
import { courseBadgeLabel, isRawCourse } from './leads/leadCourseLabel';
import { isOpenLeadStatus, leadStatusLabel } from '../../../../shared/leadStatuses';
import { useToast } from '../../../../shared/ui/Toast';
import { useCanDelete } from '../../../hooks/useCanDelete';
import { useAccess } from '../../../hooks/useAccess';
import { MoveSelectedToLocalNew } from './leads/MoveToLocalNew';
import { useLeadClients } from './leads/useLeadClients';
import { phoneShown, telHref } from '../../../../shared/phoneDisplay';
import { leadSourceLabel } from '../../../../shared/leadSourceLabel';
import { LeadTableModals, type LeadContactDraft } from './leads/LeadTableModals';
import { LazySelect } from '../../../components/LazySelect';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { confirmDialog } from '../../../../shared/ui/confirmDialog';
import { LeadMobileCards } from './leads/LeadMobileCards';

const LEAD_STATUS_CFG = STATUS_CFG;

const crmSourceLabels: Record<string, { label: string; color: string }> = {
  'واتساب': { label: 'واتساب', color: 'bg-green-100 text-green-800' },
  'فيسبوك': { label: 'فيسبوك', color: 'bg-blue-100 text-blue-800' },
  'إنستغرام': { label: 'إنستغرام', color: 'bg-pink-100 text-pink-800' },
  'توصية': { label: 'توصية', color: 'bg-amber-100 text-amber-800' },
  'الموقع': { label: 'الموقع', color: 'bg-indigo-100 text-indigo-800' },
  'جوجل': { label: 'جوجل', color: 'bg-red-100 text-red-800' },
  'شات الـAI': { label: 'AI', color: 'bg-purple-100 text-purple-800' },
  'تسجيل دخول': { label: 'تسجيل حساب', color: 'bg-gray-100 text-gray-700' },
  'Google Sheet': { label: 'Sheet', color: 'bg-teal-100 text-teal-800' },
  'أخرى': { label: 'أخرى', color: 'bg-gray-100 text-gray-600' },
};

const normBranchId = (v: string | null | undefined): string => {
  if (!v) return '';
  return String(v).trim().toUpperCase().replace(/[\s-]+/g, '_');
};

type LeadTableProps = {
  rows: (LeadItem & { _score?: number })[];
  showCourseCol: boolean;
  courses: { id: string; title: string; price?: { EGP: number } }[];
  bundles: Bundle[];
  navigate: (path: string) => void;
  updateLead: (item: LeadItem) => void | Promise<boolean>;
  reloadLeads: () => void | Promise<void>;
  deleteLead: (id: string) => void;
  addSubscriber: (item: SubscriberItem) => Promise<boolean>;
  updateSubscriber: (item: SubscriberItem) => void;
  salesStaff: { id: string; name: string }[];
  isSalesOnly: boolean;
  canManageLeads: boolean;
  /** Handing leads to a rep or back to «محلي جديد» (assign_leads). */
  canAssignLeads?: boolean;
  onSalesClick?: (salesId: string) => void;
  onBook: (row: LeadItem) => void;
  branchOptions: { id: string; label: string }[];
  sources: string[];
  /** When the server pages the table, `rows` is that one page and this says
   *  where it sits; without it the table slices `rows` itself. */
  paging?: { page: number; pageSize: number; total: number; onPageChange: (page: number) => void; loading?: boolean };
};

export const LeadTable: React.FC<LeadTableProps> = ({ rows, showCourseCol, courses, bundles, navigate, updateLead, reloadLeads, deleteLead: removeLead, salesStaff, isSalesOnly, canManageLeads, canAssignLeads = canManageLeads, onSalesClick, onBook, branchOptions, sources, paging }) => {
  const toast = useToast();
  // One click beside «حجز» deleted the lead for good (30 Nov 2026): every delete of this table asks first.
  const deleteLead = async (id: string) => {
    const name = rows.find(row => row.id === id)?.name;
    if (await confirmDialog(`حذف العميل المحتمل${name ? ` «${name}»` : ''}؟`)) removeLead(id);
  };
  // On a phone each lead is a card (leads/LeadMobileCards.tsx), not a row of a ten-column table.
  const isMobile = useIsMobile();
  // Deleting a lead, or a contact on one, is the owner's list's: «شيل من صلاحيات اي شخص غير المدير وليد وحازم ومهاب الحذف اي ما كان» (12 Oct 2026).
  // The owner's delete list and the account's own «حذف الليدات» box: the server asks for both (routes/admin/leads/write.js).
  const mayDeleteAtAll = useCanDelete();
  const { can: accountCan } = useAccess();
  const canDelete = mayDeleteAtAll && accountCan('delete_leads');
  // The eye: one small request for the one column, and the server's own words
  // when it cannot — not the whole row re-sent and «تحقق من الاتصال بالإنترنت».
  const toggleHidden = async (row: LeadItem) => {
    try {
      await mysqlAdmin.setLeadHidden(row.id, !row.hidden);
      toast.show(row.hidden ? 'العميل ظهر تاني' : 'العميل اتخفى — رجع لمحلي جديد', 'success');
    } catch (error) {
      toast.show(error instanceof Error ? error.message : 'تعذّر الإخفاء', 'error');
    }
    await reloadLeads();
  };
  // Deduplicated branch options: merge instituteBranches with ENUM fallbacks without duplicates
  const mergedBranchOpts = React.useMemo(() => {
    const enumEntries = Object.entries(BRANCH_ENUM_LABELS).map(([id, label]) => ({ id, label }));
    if (branchOptions.length > 0) {
      const seen = new Set(branchOptions.map(b => normBranchId(b.id)));
      const extras = enumEntries.filter(e => !seen.has(normBranchId(e.id)));
      return [...branchOptions, ...extras];
    }
    return enumEntries;
  }, [branchOptions]);
  const leadsCol = useResizableCols('leads', { name: 180, source: 110, courses: 160, notes: 180, branch: 100, sales: 110, status: 120, createdAt: 120, followup: 110 });
  const [contactRow, setContactRow] = React.useState<LeadItem | null>(null);
  const [contactDraft, setContactDraft] = React.useState<LeadContactDraft>({ type: 'call', date: cairoDateTimeInput(), notes: '', outcome: '', nextFollowUp: '', newStatus: '', lostReason: '' });
  const [historyRow, setHistoryRow] = React.useState<LeadItem | null>(null);
  const [waMenuRow, setWaMenuRow] = React.useState<LeadItem | null>(null);

  const handleSaveContact = async () => {
    if (!contactRow || !contactDraft.notes.trim()) return;
    const freshLead = rows.find(r => r.id === contactRow.id) || contactRow;
    const lostReason = contactDraft.lostReason;
    const notesWithReason = lostReason
      ? `[سبب الخسارة: ${lostReason}] ${contactDraft.notes}`
      : contactDraft.notes;
    const newStatus: LeadStatus = (contactDraft.newStatus as LeadStatus) || (freshLead.status === 'new' ? 'contacted' : freshLead.status);
    try {
      await mysqlAdmin.addLeadInteraction(freshLead.id, {
        type: contactDraft.type,
        // Typed on the Cairo clock; stored in UTC like every other instant.
        date: cairoInputToUtc(contactDraft.date),
        notes: notesWithReason,
        outcome: contactDraft.outcome || undefined,
        nextFollowUp: contactDraft.nextFollowUp || undefined,
        newStatus,
      });
      await reloadLeads();
      setContactRow(null);
      setContactDraft({ type: 'call', date: cairoDateTimeInput(), notes: '', outcome: '', nextFollowUp: '', newStatus: '', lostReason: '' });
    } catch (error) {
      window.dispatchEvent(new CustomEvent('site-persist-error', {
        detail: {
          field: 'lead-interaction',
          name: error instanceof Error ? error.message : freshLead.id,
        },
      }));
    }
  };

  const openHistory = async (row: LeadItem) => {
    setHistoryRow(row);
    try {
      const result = await mysqlAdmin.getLeadInteractions(row.id);
      setHistoryRow(current => current?.id === row.id
        ? {
            ...current,
            communications: result.communications as LeadItem['communications'],
            communicationCount: Math.max(current.communicationCount || 0, result.communications.length),
          }
        : current);
    } catch (error) {
      window.dispatchEvent(new CustomEvent('site-persist-error', {
        detail: {
          field: 'lead-interactions-read',
          name: error instanceof Error ? error.message : row.id,
        },
      }));
    }
  };

  // ─── Bulk selection state ───────────────────────────────────────────
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [bulkStatus, setBulkStatus] = React.useState<LeadStatus | ''>('');
  const [bulkSalesId, setBulkSalesId] = React.useState('');
  // ─── Pagination state ────────────────────────────────────────────────
  const PAGE_SIZE = paging?.pageSize ?? 100;
  const [localPage, setLocalPage] = React.useState(0);
  // Reset to page 0 when rows change (filter/search)
  const prevRowsLenRef = React.useRef(rows.length);
  if (!paging && prevRowsLenRef.current !== rows.length) { prevRowsLenRef.current = rows.length; if (localPage !== 0) setLocalPage(0); }
  const totalRows = paging ? paging.total : rows.length;
  const currentPage = paging ? paging.page : localPage;
  const setCurrentPage = (next: number | ((page: number) => number)) => {
    const value = typeof next === 'function' ? next(currentPage) : next;
    if (paging) paging.onPageChange(value); else setLocalPage(value);
  };
  const totalPages = Math.max(1, Math.ceil(totalRows / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages - 1);
  const pageRows = paging ? rows : rows.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);
  const clientOf = useLeadClients(pageRows);

  const tableBodyRef = React.useRef<HTMLDivElement>(null);

  const toggleSelect = (id: string) =>
    setSelectedIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  const toggleSelectAll = () =>
    setSelectedIds(prev => prev.length === pageRows.length ? [] : pageRows.map(r => r.id));
  const handleBulkApply = async () => {
    const updates = rows.filter(r => selectedIds.includes(r.id)).map(r => {
      const updates: Partial<typeof r> = {};
      if (bulkStatus) updates.status = bulkStatus;
      if (bulkSalesId) {
        const s = salesStaff.find(x => x.id === bulkSalesId);
        updates.assignedSalesId = bulkSalesId;
        updates.assignedSalesName = s?.name || '';
      }
      return Object.keys(updates).length > 0 ? updateLead({ ...r, ...updates }) : Promise.resolve(true);
    });
    const results = await Promise.all(updates);
    if (results.some(result => result === false)) return;
    setSelectedIds([]);
    setBulkStatus('');
    setBulkSalesId('');
  };
  return (
    <>
      {/* ─── Bulk Action Bar ─── */}
      {canManageLeads && selectedIds.length > 0 && (
        <div className={`bg-primary-50 border border-primary-200 rounded-xl ${isMobile ? 'fixed inset-x-2 bottom-2 z-40 grid grid-cols-2 gap-2 px-3 py-2 shadow-xl [&>*]:min-w-0 [&_button]:min-h-11 [&_select]:h-11 [&_select]:w-full' : 'flex flex-wrap items-center gap-3 px-4 py-3 mb-3'}`}>
          <span className="text-sm font-bold text-primary-700 max-md:col-span-2">{selectedIds.length} عميل محدد</span>
          <select value={bulkStatus} onChange={e => setBulkStatus(e.target.value as LeadStatus | '')}
            className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm focus:outline-none">
            <option value="">تغيير الحالة...</option>
            <option value="new">جديد</option>
            <option value="interested_booking">✅ مهتم بالحجز</option>
            <option value="interested_followup">📅 مهتم ومتابعة</option>
            <option value="postpone_month">⏳ هيأجل أكتر من شهر</option>
            <option value="not_interested">❌ مش مهتم</option>
            <option value="no_answer_wa">🔇 لا يرد وبعتله واتس</option>
            <option value="no_answer_nowa">🔕 لا يرد ومفيش واتس</option>
            <option value="wrong_number">⛔ الرقم غلط/مقفول دائماً</option>
            <option value="with_colleague">🤝 مع زميل آخر</option>
            <option value="not_interested_hidden">🙈 مش مهتم ومخفي</option>
            <option value="other">📌 أخرى</option>
            <option value="converted">تحول لمشترك</option>
          </select>
          {canAssignLeads && !isSalesOnly && (
            <select value={bulkSalesId} onChange={e => setBulkSalesId(e.target.value)}
              className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm focus:outline-none">
              <option value="">تعيين سيلز...</option>
              {salesStaff.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          )}
          {canAssignLeads && !isSalesOnly && <MoveSelectedToLocalNew selectedIds={selectedIds} reloadLeads={reloadLeads} onDone={() => setSelectedIds([])} />}
          <button
            onClick={handleBulkApply}
            disabled={!bulkStatus && !bulkSalesId}
            className="px-4 py-1.5 bg-primary-600 hover:bg-primary-700 disabled:opacity-40 text-white text-sm font-bold rounded-lg transition"
          >تطبيق</button>
          <button onClick={() => setSelectedIds([])} className="text-xs text-gray-500 hover:text-gray-700 underline max-md:col-span-2">إلغاء التحديد</button>
        </div>
      )}
      {isMobile ? (
        <>
          <LeadMobileCards
            rows={pageRows} courses={courses} bundles={bundles} selectedIds={selectedIds} toggleSelect={toggleSelect}
            canManageLeads={canManageLeads} canDelete={canDelete} isSalesOnly={isSalesOnly} salesStaff={salesStaff} sources={sources}
            branchOptions={mergedBranchOpts} updateLead={updateLead} deleteLead={deleteLead} onBook={onBook} onSalesClick={onSalesClick}
            branchIdOf={row => mergedBranchOpts.find(b => normBranchId(b.id) === normBranchId(row.branch) || b.label === row.branch || normBranchId(b.label) === normBranchId(row.branch))?.id ?? ''}
            sourceMetaOf={row => crmSourceLabels[row.source] || null}
            onProfile={row => navigate(`/client/${row.clientCode || row.id}`)}
            onContact={row => { setContactRow(row); setContactDraft({ type: 'call', date: cairoDateTimeInput(), notes: '', outcome: '', nextFollowUp: '', newStatus: '', lostReason: '' }); }}
            onWhatsapp={setWaMenuRow} onHistory={row => { void openHistory(row); }} onToggleHidden={row => { void toggleHidden(row); }}
          />
          {rows.length === 0 && <p className="mt-4 py-6 text-center text-sm text-gray-400">{paging?.loading ? 'جاري التحميل…' : 'لا توجد نتائج.'}</p>}
          {selectedIds.length > 0 && <div className="h-28" aria-hidden />}
        </>
      ) : (
      <div ref={tableBodyRef} className="overflow-auto rounded-xl" style={{ maxHeight: '70vh', direction: 'rtl' }}>
        <table className="w-full min-w-[1100px] text-sm border-collapse table-fixed">
          <thead>
            <tr className="bg-gray-50 text-gray-700 text-xs">
              <th className="px-3 py-2.5 border border-gray-200 w-8 relative">
                {canManageLeads && (
                  <input type="checkbox" checked={pageRows.length > 0 && pageRows.every(r => selectedIds.includes(r.id))}
                    onChange={toggleSelectAll} className="cursor-pointer" />
                )}
              </th>
              <th style={{ width: leadsCol.colWidth('name') }} className="text-right px-3 py-2.5 border border-gray-200 font-semibold relative">الاسم<span className="resize-handle" onMouseDown={e => leadsCol.startResize('name', e)} /></th>
              <th style={{ width: leadsCol.colWidth('createdAt') }} className="text-right px-3 py-2.5 border border-gray-200 font-semibold relative">تاريخ التسجيل<span className="resize-handle" onMouseDown={e => leadsCol.startResize('createdAt', e)} /></th>
              <th style={{ width: leadsCol.colWidth('source') }} className="text-right px-3 py-2.5 border border-gray-200 font-semibold relative">المصدر<span className="resize-handle" onMouseDown={e => leadsCol.startResize('source', e)} /></th>
              {showCourseCol && <th style={{ width: leadsCol.colWidth('courses') }} className="text-right px-3 py-2.5 border border-gray-200 font-semibold relative">الكورسات<span className="resize-handle" onMouseDown={e => leadsCol.startResize('courses', e)} /></th>}
              <th style={{ width: leadsCol.colWidth('branch') }} className="text-right px-3 py-2.5 border border-gray-200 font-semibold relative">الفرع<span className="resize-handle" onMouseDown={e => leadsCol.startResize('branch', e)} /></th>
              {!isSalesOnly && <th style={{ width: leadsCol.colWidth('sales') }} className="text-right px-3 py-2.5 border border-gray-200 font-semibold relative">السيلز<span className="resize-handle" onMouseDown={e => leadsCol.startResize('sales', e)} /></th>}
              <th style={{ width: leadsCol.colWidth('status') }} className="text-right px-3 py-2.5 border border-gray-200 font-semibold relative">الحالة<span className="resize-handle" onMouseDown={e => leadsCol.startResize('status', e)} /></th>
              <th style={{ width: leadsCol.colWidth('notes') }} className="text-right px-3 py-2.5 border border-gray-200 font-semibold relative">ملاحظات<span className="resize-handle" onMouseDown={e => leadsCol.startResize('notes', e)} /></th>
              <th style={{ width: leadsCol.colWidth('followup') }} className="text-right px-3 py-2.5 border border-gray-200 font-semibold relative">المتابعة القادمة<span className="resize-handle" onMouseDown={e => leadsCol.startResize('followup', e)} /></th>
              <th className="text-center px-0.5 py-2.5 text-[11px] border border-gray-200 font-semibold sticky left-0 bg-gray-50 z-10 w-[52px]">إجراءات</th>
            </tr>
          </thead>
          <tbody>
            {pageRows.map((row, idx) => {
              const commCount = row.communicationCount ?? row.communications?.length ?? 0;
              const interestedCourseIds = [...new Set([...(row.interestedCourseIds || []), ...(row.enrolledCourseId ? [row.enrolledCourseId] : [])])];
              const sourceMeta = crmSourceLabels[row.source] || null;
              // ── CRM metrics ──
              const agingDays = row.createdAt
                ? Math.floor((Date.now() - new Date(row.createdAt.replace(/\//g, '-').replace(' ', 'T')).getTime()) / 86_400_000)
                : 0;
              const lastCommEntry = row.communications?.length
                ? communicationsNewestFirst(row.communications)[0]
                : null;
              const daysSinceContact = lastCommEntry
                ? Math.floor((Date.now() - new Date(cairoDay(lastCommEntry.date)).getTime()) / 86_400_000)
                : null;
              const isStale = agingDays > 14 && isOpenLeadStatus(row.status);
              const rottenLv = STALE_BADGES_SHOWN ? getRottenLevel(row) : 0;
              const rottenCfg = ROTTEN_CFG[rottenLv];
              return (
                <tr
                  key={row.id}
                  className={`hover:bg-primary-50/30 transition-colors ${row.hidden ? 'opacity-50' : ''} ${selectedIds.includes(row.id) ? 'bg-primary-50/50' : idx % 2 === 1 ? 'bg-gray-50/70' : 'bg-white'} ${rottenLv >= 3 ? 'border-r-[3px] border-r-red-500' : rottenLv === 2 ? 'border-r-[3px] border-r-orange-500' : rottenLv === 1 ? 'border-r-[3px] border-r-yellow-400' : isStale && STALE_BADGES_SHOWN ? 'border-r-2 border-r-orange-300' : ''}`}>
                  <td className="px-3 py-2 border border-gray-200 text-center">
                    {canManageLeads && (
                      <input type="checkbox" checked={selectedIds.includes(row.id)} onChange={() => toggleSelect(row.id)} className="cursor-pointer" />
                    )}
                  </td>
                  {/* ── Name ── */}
                  <td className="px-3 py-2 border border-gray-200">
                    <div className="font-bold text-gray-800 text-xs whitespace-nowrap flex items-center gap-1">
                      {row.name}
                      {rottenLv > 0 && (
                        <span title={`لم يُتواصل منذ ${daysSinceContact ?? agingDays} يوم`}
                          className={`text-[9px] font-bold px-1 py-0.5 rounded-full border ${rottenCfg.badge} flex-shrink-0`}>
                          {rottenCfg.label}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1 mt-0.5">
                      <a href={telHref(row.phone)} className="text-blue-600 hover:underline text-xs font-mono font-semibold">{phoneShown(row.phone)}</a>
                    </div>
                    {row.status === 'converted' && (() => {
                      const sub = clientOf[row.id];
                      return sub ? (
                        <button onClick={() => navigate(`/client/${sub.clientCode || sub.id}`)}
                          className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full mt-1 inline-flex items-center gap-1 hover:bg-emerald-100">
                          ✓ مشترك
                        </button>
                      ) : null;
                    })()}
                  </td>
                  {/* ── Created At ── */}
                  <td className="px-3 py-2 border border-gray-200 text-xs whitespace-nowrap">
                    {row.createdAt
                      ? <>
                          <div className="text-[11px] text-gray-700 font-medium">{cairoDay(row.createdAt)}</div>
                          <div className="text-[10px] text-gray-400">{row.createdAt.length > 10 ? cairoDateTime(row.createdAt).slice(11, 16) : ''}</div>
                        </>
                      : <span className="text-gray-300">—</span>
                    }
                  </td>
                  {/* ── Source ── */}
                  <td className="px-3 py-2 border border-gray-200 text-xs">
                    <div className="flex flex-wrap items-center gap-1">
                      {sourceMeta
                        ? <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${sourceMeta.color}`}>{sourceMeta.label}</span>
                        : row.source
                          ? <span className="text-[11px] text-gray-600 bg-gray-100 px-2 py-0.5 rounded-full">{leadSourceLabel(row.source)}</span>
                          : <span className="text-gray-300 text-[11px]">—</span>
                      }
                      {row.fbLeadId && (
                        <span className="text-[10px] bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded font-bold">🔵 FB</span>
                      )}
                    </div>
                    {canManageLeads && (
                      <LazySelect
                        value={row.source || ''}
                        onChange={(e) => updateLead({ ...row, source: e.target.value })}
                        className="mt-1 block border-0 bg-transparent text-[10px] text-gray-400 cursor-pointer focus:ring-0 focus:outline-none w-full"
                      >
                        <option value="">تغيير المصدر...</option>
                        {sources.map(src => <option key={src} value={src}>{leadSourceLabel(src)}</option>)}
                      </LazySelect>
                    )}
                  </td>
                  {/* ── Courses (multiselect) — renamed to الكورسات ── */}
                  {showCourseCol && (
                    <td className="px-3 py-2 border border-gray-200 text-xs min-w-[150px]">
                      {/* One badge per interest, a track included, each with its own ×.
                          A track used to be spread into its courses and guessed back
                          from them: every track whose courses happened to be in the
                          list showed up — «مسار المعالج» brought others with it — and
                          the guessed badge had no × at all, so it could not be removed. */}
                      {(() => {
                        const isTrack = (cid: string) => cid.startsWith('bundle:') || bundles.some(b => b.id === cid);
                        return (
                          <>
                            <div className="flex flex-wrap gap-1 mb-1">
                              {interestedCourseIds.map(cid => {
                                // A `raw:` entry is a course name imported from a
                                // sheet that matched nothing in the catalogue. It
                                // still belongs in this column, just marked as
                                // unlinked so nobody reads it as a real enrolment.
                                const raw = isRawCourse(cid);
                                const displayTitle = courseBadgeLabel(cid, courses, bundles);
                                return (
                                  <span key={cid} className={`inline-flex items-center gap-1 text-[10px] border rounded-full px-2 py-0.5 ${
                                    raw ? 'bg-amber-50 text-amber-700 border-amber-200'
                                      : isTrack(cid) ? 'bg-purple-50 text-purple-700 border-purple-200' : 'bg-blue-50 text-blue-700 border-blue-200'}`}>
                                    <span className="truncate max-w-[90px]" title={raw ? `${displayTitle} — غير مرتبط بكورس في الكتالوج` : displayTitle}>{isTrack(cid) ? '📌 ' : ''}{displayTitle}</span>
                                    {canManageLeads && (
                                      <button onClick={() => updateLead({ ...row, interestedCourseIds: interestedCourseIds.filter(x => x !== cid) })}
                                        className="text-blue-400 hover:text-red-500 font-bold leading-none">×</button>
                                    )}
                                  </span>
                                );
                              })}
                            </div>
                          </>
                        );
                      })()}
                      {canManageLeads && interestedCourseIds.length < 10 && (
                        <LazySelect
                          value=""
                          onChange={(e) => {
                            if (!e.target.value) return;
                            // A track is stored as itself — 'bundle:<id>', the form the
                            // booking and payment screens already read.
                            const next = [...new Set([...interestedCourseIds, e.target.value])];
                            updateLead({ ...row, interestedCourseIds: next });
                          }}
                          className="border border-gray-200 rounded-lg px-2 py-1 text-[10px] w-full bg-white text-gray-600 focus:ring-0"
                        >
                          <option value="">+ إضافة كورس / باقة</option>
                          {bundles.length > 0 && (
                            <optgroup label="📌 الباقات">
                              {bundles.filter(b => !interestedCourseIds.includes(`bundle:${b.id}`) && !interestedCourseIds.includes(b.id)).map(b => (
                                <option key={b.id} value={`bundle:${b.id}`}>{b.title}</option>
                              ))}
                            </optgroup>
                          )}
                          <optgroup label="🎓 الكورسات">
                            {courses.filter(c => !interestedCourseIds.includes(c.id)).map(c => (
                              <option key={c.id} value={c.id}>{c.title}</option>
                            ))}
                          </optgroup>
                        </LazySelect>
                      )}
                    </td>
                  )}
                  {/* ── Branch ── */}
                  <td className="px-3 py-2 border border-gray-200 text-xs" style={{ width: leadsCol.colWidth('branch') }}>
                    {(() => {
                      const selectedId = mergedBranchOpts.find(b =>
                        normBranchId(b.id) === normBranchId(row.branch) ||
                        b.label === row.branch ||
                        normBranchId(b.label) === normBranchId(row.branch)
                      )?.id ?? '';
                      return canManageLeads ? (
                        <LazySelect
                          value={selectedId}
                          onChange={(e) => updateLead({ ...row, branch: (e.target.value || undefined) as BranchType | undefined })}
                          className="border-0 bg-transparent text-xs w-24 cursor-pointer text-gray-700 focus:ring-0 focus:outline-none">
                          <option value="">— الفرع —</option>
                          {mergedBranchOpts.map(b => <option key={b.id} value={b.id}>{b.label}</option>)}
                        </LazySelect>
                      ) : (
                        <span>{mergedBranchOpts.find(b => b.id === selectedId)?.label || row.branch || '—'}</span>
                      );
                    })()}
                  </td>
                  {/* ── Sales ── */}
                  {!isSalesOnly && (
                  <td className="px-3 py-2 border border-gray-200 min-w-[100px]">
                    {row.assignedSalesId && row.assignedSalesName && (
                      onSalesClick ? (
                        <button
                          onClick={() => onSalesClick(row.assignedSalesId!)}
                          className="text-[11px] font-bold text-primary-700 bg-primary-50 border border-primary-200 px-2 py-0.5 rounded-full mb-1 hover:bg-primary-100 transition block w-full text-right truncate"
                        >
                          👤 {row.assignedSalesName}
                        </button>
                      ) : (
                        <span className="text-[11px] font-bold text-primary-700 bg-primary-50 border border-primary-200 px-2 py-0.5 rounded-full mb-1 block w-full text-right truncate">
                          👤 {row.assignedSalesName}
                        </span>
                      )
                    )}
                    {canManageLeads && (
                      <LazySelect value={row.assignedSalesId || ''} onChange={(e) => {
                        const s = salesStaff.find((x) => x.id === e.target.value);
                        // null, not undefined. JSON.stringify drops an undefined
                        // value, so the key never reached the API — and the API
                        // tells "unassign" from "leave alone" by whether the key
                        // is there at all. Choosing the blank option therefore
                        // looked like it worked and changed nothing, which is why
                        // a lead could never be freed back to محلي جديد.
                        updateLead({ ...row, assignedSalesId: e.target.value || null, assignedSalesName: s?.name || '' });
                      }} className="border-0 bg-transparent text-xs w-full cursor-pointer text-gray-500 focus:ring-0 focus:outline-none">
                        <option value="">— بلا مندوب (يرجع لمحلي جديد) —</option>
                        {salesStaff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                      </LazySelect>
                    )}
                  </td>
                  )}
                  {/* ── Status ── */}
                  <td className="px-3 py-2 border border-gray-200 min-w-[130px]">
                    <span className={`inline-flex items-center text-[11px] font-bold px-2 py-0.5 rounded-full border ${LEAD_STATUS_CFG[row.status as LeadStatus]?.color || 'bg-gray-100 border-gray-200 text-gray-600'}`}>
                      {crmStatusLabels[row.status] || leadStatusLabel(row.status)}
                    </span>
                    {commCount > 0 && (
                      <button onClick={() => { void openHistory(row); }}
                        className="text-[10px] text-blue-600 hover:underline mt-1 block">
                        📋 {commCount} تواصل
                      </button>
                    )}
                  </td>
                  {/* ── Notes (last communication) ── */}
                  <td className="px-3 py-2 border border-gray-200 text-xs max-w-[160px]">
                    {(() => {
                      const lastComm = communicationsNewestFirst(row.communications)[0];
                      const display = lastComm ? `${cairoDay(lastComm.date)}: ${lastComm.notes}` : (row.notes || row.lastContactNote || '');
                      return display
                        ? <p className="text-gray-600 text-[11px] leading-snug line-clamp-3 whitespace-pre-wrap break-words">{display}</p>
                        : <span className="text-gray-300 text-[11px]">—</span>;
                    })()}
                  </td>
                  {/* ── Next Follow-Up Date ── */}
                  <td className="px-3 py-2 border border-gray-200 text-xs whitespace-nowrap" style={{ width: leadsCol.colWidth('followup') }}>
                    {row.nextFollowUpDate ? (() => {
                      const td = cairoDateOnly();
                      const isOverdue = row.nextFollowUpDate < td;
                      const isToday = row.nextFollowUpDate === td;
                      return (
                        <span className={`inline-flex items-center gap-1 font-bold text-[11px] px-2 py-0.5 rounded-full border ${
                          isOverdue ? 'bg-red-50 border-red-200 text-red-600' :
                          isToday   ? 'bg-orange-50 border-orange-200 text-orange-600' :
                                      'bg-blue-50 border-blue-200 text-blue-600'
                        }`}>
                          {isOverdue ? '⚠️' : isToday ? '🔔' : '📅'} {row.nextFollowUpDate}
                        </span>
                      );
                    })() : <span className="text-gray-300">—</span>}
                  </td>
                  {/* ── Actions ── */}
                  <td className={`px-0 py-1 border border-gray-200 sticky left-0 z-10 shadow-[3px_0_5px_-2px_rgba(0,0,0,0.08)] w-[52px] ${selectedIds.includes(row.id) ? 'bg-primary-50/50' : idx % 2 === 1 ? 'bg-gray-50/70' : 'bg-white'}`}>
                    <div className="grid grid-cols-3 gap-0 justify-items-center">
                      <button onClick={() => navigate(`/client/${row.clientCode || row.id}`)} title="ملف العميل" className="h-[18px] w-[18px] rounded-md text-gray-400 hover:text-primary-600 flex items-center justify-center transition"><ExternalLink size={12}/></button>
                      {canManageLeads && <button onClick={() => { setContactRow(row); setContactDraft({ type: 'call', date: cairoDateTimeInput(), notes: '', outcome: '', nextFollowUp: '', newStatus: '', lostReason: '' }); }} title="تسجيل تواصل" className="h-[18px] w-[18px] rounded-md text-gray-400 hover:text-blue-600 flex items-center justify-center transition"><Phone size={12}/></button>}
                      <button onClick={() => setWaMenuRow(row)} title="واتساب" className="h-[18px] w-[18px] rounded-md text-gray-400 hover:text-green-600 flex items-center justify-center transition">
                        <svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z"/></svg>
                      </button>
                      {canManageLeads && <button onClick={() => onBook(row)} title="حجز ودفع" className="h-[18px] w-[18px] rounded-md text-gray-400 hover:text-emerald-600 flex items-center justify-center transition"><Wallet size={12}/></button>}
                      {canManageLeads && <button onClick={() => { void toggleHidden(row); }} title={row.hidden ? 'إظهار' : 'إخفاء'} className={`h-[18px] w-[18px] rounded-md flex items-center justify-center transition ${row.hidden ? 'text-amber-500' : 'text-gray-300 hover:text-gray-500'}`}>
                        {row.hidden ? <Eye size={12}/> : <EyeOff size={12}/>}
                      </button>}
                      {canManageLeads && !isSalesOnly && canDelete ? (
                        <button onClick={() => deleteLead(row.id)} title="حذف" className="h-[18px] w-[18px] rounded-md text-gray-300 hover:text-red-500 flex items-center justify-center transition"><Trash2 size={12}/></button>
                      ) : <span />}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {rows.length === 0 && <p className="text-sm text-gray-400 mt-4 text-center py-6">{paging?.loading ? 'جاري التحميل…' : 'لا توجد نتائج.'}</p>}
      </div>
      )}

      {/* ── Pagination controls ──
          Pager on the right, count on the left: the floating support button
          sits in the bottom-left corner and covered «التالي», so the control
          people press every few seconds was the one underneath it. */}
      {totalPages > 1 && (
        <div className="flex flex-row-reverse items-center justify-between mt-3 px-1">
          <span className="text-xs text-gray-500">
            {totalRows.toLocaleString('ar-EG-u-nu-latn')} عميل — عرض {safePage * PAGE_SIZE + 1}–{Math.min((safePage + 1) * PAGE_SIZE, totalRows)}
          </span>
          <div className="flex items-center gap-1">
            <button disabled={safePage === 0} onClick={() => setCurrentPage(0)}
              className="px-2 py-1 text-xs rounded-lg bg-gray-100 hover:bg-gray-200 disabled:opacity-40 font-bold">«</button>
            <button disabled={safePage === 0} onClick={() => setCurrentPage(p => Math.max(0, p - 1))}
              className="px-3 py-1 text-xs rounded-lg bg-gray-100 hover:bg-gray-200 disabled:opacity-40">السابق</button>
            {Array.from({ length: Math.min(5, totalPages) }, (_, k) => Math.max(0, Math.min(safePage - 2, totalPages - 5)) + k)
              .map(i => (
                <button key={i} onClick={() => setCurrentPage(i)}
                  className={`px-2.5 py-1 text-xs rounded-lg font-bold ${i === safePage ? 'bg-primary-600 text-white' : 'bg-gray-100 hover:bg-gray-200 text-gray-700'}`}>
                  {i + 1}
                </button>
              ))}
            <button disabled={safePage >= totalPages - 1} onClick={() => setCurrentPage(p => Math.min(totalPages - 1, p + 1))}
              className="px-3 py-1 text-xs rounded-lg bg-gray-100 hover:bg-gray-200 disabled:opacity-40">التالي</button>
            <button disabled={safePage >= totalPages - 1} onClick={() => setCurrentPage(totalPages - 1)}
              className="px-2 py-1 text-xs rounded-lg bg-gray-100 hover:bg-gray-200 disabled:opacity-40 font-bold">»</button>
          </div>
        </div>
      )}

      <LeadTableModals {...{ contactRow, setContactRow, contactDraft, setContactDraft, handleSaveContact, historyRow, setHistoryRow, openHistory, waMenuRow, setWaMenuRow, canDelete, canManageLeads, courses, bundles, reloadLeads }} />
    </>
  );
};

// ── Cert Pricing sub-component (extracted to avoid hooks-in-IIFE rule violation) ──
