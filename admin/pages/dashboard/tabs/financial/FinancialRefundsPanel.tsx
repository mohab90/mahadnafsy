import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CheckCircle2, Clock, RefreshCw, Plus, XCircle, Wrench, ArrowUpCircle,
  UserX, Trash2, BadgeCheck, Search, Phone, ExternalLink, MessageSquareText, X,
} from 'lucide-react';
import { Modal } from '../../../../../shared/ui/Modal';
import { adminAuthHeaders } from '../../../../lib/adminAuthHeaders';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import type { SubscriberItem } from '../../../../types';
import { useSiteData } from '../../../../context/SiteDataContext';
import { AddRefundModal } from './AddRefundModal';
import { fillPickedClient, pickClients } from './clientPicker';
import { confirmDialog } from '../../../../../shared/ui/confirmDialog';
import { promptDialog } from '../../../../../shared/ui/promptDialog';
import { cairoDateTime } from '../../../../../shared/cairoDate';
import { ClientContactDialog } from '../../../unified-client/ClientContactLog';
import { branchLabels, normBranchKey } from '../../../unified-client/constants';
import { normalizeStatus, num, money, day, branchName, ownerOf, type RefundRow } from './refunds/refundModel';
import { useRefundRequests } from './refunds/useRefundRequests';
import { useRememberedState } from '../../../../lib/rememberedState';

// A refund is a money decision with a story: which course, at which branch, how
// much of it the customer had actually paid, how much they asked back, when
// they booked and when they asked, why, who is handling it, who sold it, and
// how much of the course they had used. This screen used to show four of those
// and offer approve/reject — so the reasoning behind every decision lived
// outside the system, and a partial refund could not be recorded at all.

// Matches the narrower notifier FinancialTab passes; every call here is a
// success or a failure, so 'info' was never needed.
type Notify = (message: string, tone?: 'success' | 'error') => void;

const STATUS_MAP: Record<string, { label: string; icon: React.ReactNode; bg: string; text: string }> = {
  PENDING:  { label: 'قيد المراجعة', icon: <Clock size={12} />,       bg: 'bg-amber-100',   text: 'text-amber-800' },
  APPROVED: { label: 'مقبول',        icon: <CheckCircle2 size={12} />, bg: 'bg-emerald-100', text: 'text-emerald-800' },
  REJECTED: { label: 'مرفوض',        icon: <XCircle size={12} />,      bg: 'bg-red-100',     text: 'text-red-800' },
  HANDLING: { label: 'جارٍ معالجته', icon: <Wrench size={12} />,       bg: 'bg-blue-100',    text: 'text-blue-800' },
  REFUNDED: { label: 'تم رد المبلغ', icon: <BadgeCheck size={12} />,   bg: 'bg-teal-100',    text: 'text-teal-800' },
};

const STATUS_FILTERS: Array<[string, string]> = [
  ['ALL', 'كل الحالات'], ['PENDING', 'قيد المراجعة'], ['APPROVED', 'مقبول'], ['REJECTED', 'مرفوض'],
  ['HANDLING', 'جارٍ معالجته'], ['REFUNDED', 'تم رد المبلغ'], ['ESCALATED', 'مرفوع للإدارة'],
];

// `branch` scopes both the list and the decision: the finance tab renders this
// per branch, and the server checks the caller may act on that branch.
export default function FinancialRefundsPanel({ notify, branch }: { notify: Notify; branch?: string }) {
  const { staffMembers, isAdmin, authUser } = useSiteData();
  const navigate = useNavigate();
  // The refund form searches the clients on the server while the person types (the branch's own, in a branch's books).
  // An account that records refunds and does not read the clients' files (the accounts) picks from the id, the code and the name alone.
  const readsClients = isAdmin || authUser?.permissions === '*' || (Array.isArray(authUser?.permissions) && authUser.permissions.includes('view_subscribers'));
  const lookupClients = useCallback(
    (term: string) => (readsClients
      ? mysqlAdmin.adminGet<SubscriberItem[]>(`/staff/subscribers?limit=50&q=${encodeURIComponent(term)}${branch ? `&branch=${encodeURIComponent(branch)}` : ''}`)
      : pickClients(term, branch)).then(list => (Array.isArray(list) ? list : [])),
    [branch, readsClients],
  );
  // The callers pass notify inline, so it is a new function every render; read
  // through a ref, it no longer reloads the list each time the page renders.
  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  const contactNotify = useCallback((type: 'success' | 'error' | 'info', message: string) =>
    notifyRef.current(message, type === 'error' ? 'error' : 'success'), []);
  // Customer service reads and escalates; accepting, rejecting, adding and
  // paying out are approve_refunds, which the server asks for each of them.
  const canDecide = isAdmin || authUser?.permissions === '*'
    || (Array.isArray(authUser?.permissions) && authUser.permissions.includes('approve_refunds'));
  // Opening a request is customer service's too (the server asks approve_refunds or manage_inbox); deciding it stays with those who hold approve_refunds.
  const canOpen = canDecide || (Array.isArray(authUser?.permissions) && authUser.permissions.includes('manage_inbox'));
  const [addOpen, setAddOpen] = useState(false);
  // The filters outlive a save or a return to the screen (lib/rememberedState.ts).
  const remembered = (name: string) => `refunds.${branch || 'all'}.${name}`;
  const [statusFilter, setStatusFilter] = useRememberedState(remembered('status'), 'ALL');
  const [search, setSearch] = useRememberedState(remembered('search'), '');
  const [courseFilter, setCourseFilter] = useRememberedState(remembered('course'), '');
  const [branchFilter, setBranchFilter] = useRememberedState(remembered('branch'), '');
  const [ownerFilter, setOwnerFilter] = useRememberedState(remembered('owner'), '');
  const [salesFilter, setSalesFilter] = useRememberedState(remembered('sales'), '');
  const [menuAt, setMenuAt] = useState<{ id: string; top: number; left: number } | null>(null);
  const [contactRow, setContactRow] = useState<RefundRow | null>(null);
  // The server filters, counts and pages (GET /admin/finance/refunds): the panel draws its page, its counts by status and the dropdowns' choices.
  const filters = { statusFilter, courseFilter, branchFilter, ownerFilter, salesFilter, search };
  const {
    rows, total, counts, facets: options, loadMore, loading, busy, history, setHistory, load, openHistory, decide, escalate, blame, markRefunded, remove,
  } = useRefundRequests({ branch, notify, staffMembers, closeMenu: () => setMenuAt(null), filters });
  const shown = rows;
  const hasFilters = statusFilter !== 'ALL' || courseFilter || branchFilter || ownerFilter || salesFilter || search;
  const selectCls = 'rounded-xl border border-gray-200 bg-white px-2.5 py-2 text-xs font-bold text-gray-700';

  const th = 'px-3 py-2.5 text-right font-bold whitespace-nowrap';
  const td = 'px-3 py-2.5 align-top';

  // The compact action buttons: icons only (the label is the tooltip), so the row never needs a horizontal
  // scroll to reach them. «خلي الايقونات صغيره لان في سكرول القايمة مش بتبان زر النتيجة».
  const iconBtn = 'inline-flex h-7 w-7 items-center justify-center rounded-lg border text-[0px] transition disabled:opacity-50';

  // The «النتيجة» menu opens at the button, in the page's own layer: inside the table's scrolling box it was clipped.
  const openMenu = (event: React.MouseEvent<HTMLButtonElement>, id: string) => {
    if (menuAt?.id === id) { setMenuAt(null); return; }
    const rect = event.currentTarget.getBoundingClientRect();
    const width = 176;
    setMenuAt({ id, top: Math.min(rect.bottom + 4, window.innerHeight - 190), left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)) });
  };

  const actions = (row: RefundRow) => {
    const status = normalizeStatus(row.status);
    const working = busy === row.id;
    return (
      <div className="flex flex-wrap md:flex-nowrap items-center gap-1">
        <button disabled={working} onClick={() => setContactRow(row)} title="تواصل وسجّل اللي حصل" aria-label="تواصل"
          className={`${iconBtn} border-blue-600 bg-blue-600 text-white hover:bg-blue-700`}><Phone size={14} /></button>
        <button onClick={() => navigate(`/client/${row.client_code || row.subscriber_id}`)} title="ملف العميل" aria-label="ملف العميل"
          className={`${iconBtn} border-gray-200 bg-white text-gray-600 hover:bg-gray-100`}><ExternalLink size={14} /></button>
        {(canDecide || isAdmin) && (
          <button disabled={working} onClick={event => openMenu(event, row.id)} title="النتيجة — قبول أو رفض أو معالجة" aria-label="النتيجة" aria-haspopup="menu"
            className={`${iconBtn} border-slate-800 bg-slate-800 text-white hover:bg-slate-900`}><CheckCircle2 size={14} /></button>
        )}
        {!row.escalated_at && status !== 'REFUNDED' && (
          <button disabled={working} onClick={() => escalate(row)} title="رفع للإدارة" aria-label="رفع للإدارة"
            className={`${iconBtn} border-purple-200 bg-purple-50 text-purple-700 hover:bg-purple-100`}><ArrowUpCircle size={14} /></button>
        )}
        {isAdmin && (
          <button disabled={working} onClick={() => void remove(row)} title="حذف الطلب" aria-label="حذف الطلب"
            className={`${iconBtn} border-red-200 bg-red-50 text-red-700 hover:bg-red-100`}><Trash2 size={14} /></button>
        )}
      </div>
    );
  };

  const statusBlock = (row: RefundRow) => {
    const status = normalizeStatus(row.status);
    const badge = STATUS_MAP[status] || STATUS_MAP.PENDING;
    return (
      <div className="space-y-0.5">
        <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-bold ${badge.bg} ${badge.text}`}>{badge.icon} {badge.label}</span>
        {(status === 'APPROVED' || status === 'REFUNDED') && (
          <div className="font-bold text-emerald-700">رُدّ {money(row.refunded_amount ?? row.amount, row.currency)}</div>
        )}
        {row.decision_note && status !== 'APPROVED' && status !== 'REFUNDED' && <div className="line-clamp-2 text-gray-600" title={row.decision_note}>{row.decision_note}</div>}
        {row.refunded_at && <div className="text-[10px] text-teal-600">وصل العميل {day(row.refunded_at)}</div>}
        {row.escalated_at && <div className="text-[10px] font-bold text-purple-600">⚠ مرفوع للإدارة</div>}
        {row.blamed_staff_name && <div className="text-[10px] font-bold text-rose-600">خطأ: {row.blamed_staff_name}</div>}
      </div>
    );
  };

  const reasonBlock = (row: RefundRow) => (
    <div className="space-y-1">
      <div className="line-clamp-3 text-gray-700" title={row.reason}>{row.reason || '—'}</div>
      {row.has_ticket_history && (
        <button type="button" onClick={() => void openHistory(row)}
          className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[10px] font-bold text-rose-700 hover:bg-rose-100">
          <MessageSquareText size={11} /> من مشكلة{row.ticket_code ? ` #${row.ticket_code}` : ''} — التفاصيل
        </button>
      )}
    </div>
  );

  const contactBlock = (row: RefundRow) => row.last_contact ? (
    <div>
      {row.last_contact.outcome && <div className="font-bold text-emerald-700">{row.last_contact.outcome}</div>}
      {row.last_contact.notes && <div className="line-clamp-2 text-gray-600" title={row.last_contact.notes}>{row.last_contact.notes}</div>}
      <div className="text-[10px] text-gray-400">
        {row.last_contact.by || '—'} · {cairoDateTime(row.last_contact.at)}
        {(row.contacts_count || 0) > 1 && <> · {row.contacts_count} تواصل</>}
      </div>
    </div>
  ) : <span className="text-gray-300">لسه متواصلش</span>;

  const menuRow = menuAt ? rows.find(row => row.id === menuAt.id) : null;
  const menuStatus = normalizeStatus(menuRow?.status);

  return (
    <div className="space-y-3" dir="rtl">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input value={search} onChange={e => setSearch(e.target.value)}
            placeholder="ابحث بالاسم أو الكود أو الكورس"
            className="w-full rounded-xl border border-gray-200 py-2 pr-9 pl-3 text-sm" />
        </div>
        <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)} className={selectCls} aria-label="الحالة">
          {STATUS_FILTERS.map(([key, label]) => <option key={key} value={key}>{label} ({counts[key] || 0})</option>)}
        </select>
        <select value={courseFilter} onChange={e => setCourseFilter(e.target.value)} className={selectCls} aria-label="الكورس">
          <option value="">كل الكورسات</option>
          {options.course.map(item => <option key={item} value={item}>{item}</option>)}
        </select>
        <select value={branchFilter} onChange={e => setBranchFilter(e.target.value)} className={selectCls} aria-label="الفرع">
          <option value="">كل الفروع</option>
          {options.branch.map(item => <option key={item} value={item}>{branchName(item)}</option>)}
        </select>
        <select value={ownerFilter} onChange={e => setOwnerFilter(e.target.value)} className={selectCls} aria-label="المسئول">
          <option value="">كل المسئولين</option>
          {options.owner.map(item => <option key={item} value={item}>{item}</option>)}
        </select>
        <select value={salesFilter} onChange={e => setSalesFilter(e.target.value)} className={selectCls} aria-label="السيلز">
          <option value="">كل السيلز</option>
          {options.sales.map(item => <option key={item} value={item}>{item}</option>)}
        </select>
        {hasFilters && (
          <button onClick={() => { setStatusFilter('ALL'); setCourseFilter(''); setBranchFilter(''); setOwnerFilter(''); setSalesFilter(''); setSearch(''); }}
            className="flex items-center gap-1 rounded-xl bg-gray-100 px-3 py-2 text-xs font-bold text-gray-600"><X size={12} /> مسح</button>
        )}
        <button onClick={() => void load()} className="flex items-center gap-1 rounded-xl border border-gray-200 px-3 py-1.5 text-xs font-bold text-gray-600 hover:bg-gray-50">
          <RefreshCw size={12} /> تحديث
        </button>
        {canOpen && <button onClick={() => setAddOpen(true)} className="flex items-center gap-1 rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-bold text-white transition hover:bg-rose-700">
          <Plus size={12} /> طلب استرداد جديد
        </button>}
      </div>

      {loading ? (
        <div className="py-16 text-center text-gray-400">
          <span className="inline-block h-6 w-6 animate-spin rounded-full border-2 border-gray-300 border-t-slate-600" />
        </div>
      ) : shown.length === 0 ? (
        <div className="rounded-xl border border-emerald-100 bg-emerald-50 p-4 text-sm text-emerald-700">
          لا توجد طلبات استرداد{statusFilter !== 'ALL' ? ' بهذه الحالة' : ''}.
        </div>
      ) : (
        <>
          {/* Phone: one card per request. */}
          <div className="space-y-2 md:hidden">
            {shown.map(row => (
              <div key={row.id} className="space-y-2 rounded-2xl border border-gray-200 bg-white p-3 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-extrabold text-gray-900">{row.subscriber_name || '—'}</div>
                    {row.subscriber_phone && <div className="text-[11px] text-gray-500" dir="ltr">{row.subscriber_phone}</div>}
                    <div className="text-[10px] text-gray-400">{[row.client_code, branchName(row.subscriber_branch)].filter(Boolean).join(' · ')}</div>
                  </div>
                  {statusBlock(row)}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-gray-50 px-2.5 py-1.5">
                  <span className="font-bold text-indigo-700">{row.course_title || 'مش مربوط بكورس'}</span>
                  <span className="font-extrabold text-amber-700">{money(row.amount, row.currency)}</span>
                </div>
                <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-gray-500">
                  <span>دفع {num(row.paid_total).toLocaleString('ar-EG-u-nu-latn')}{num(row.course_total) > 0 ? ` من ${num(row.course_total).toLocaleString('ar-EG-u-nu-latn')}` : ''}</span>
                  <span>حضر {num(row.attended_count)} محاضرة</span>
                  <span>طُلب {day(row.created_at)}</span>
                  {ownerOf(row) && <span>المتابعة: {ownerOf(row)}</span>}
                  {row.assigned_sales_name && <span>السيلز: {row.assigned_sales_name}</span>}
                </div>
                {reasonBlock(row)}
                {row.last_contact && contactBlock(row)}
                {actions(row)}
              </div>
            ))}
          </div>

          {/* Desktop: seven columns carry the fourteen facts, so the actions are always in view. */}
          <div className="hidden overflow-x-auto rounded-2xl border border-gray-200 bg-white md:block">
            <table className="w-full text-xs">
              <thead className="bg-gray-50 text-gray-500">
                <tr>
                  <th className={th}>العميل</th>
                  <th className={th}>الكورس والدفع</th>
                  <th className={th}>المطلوب</th>
                  <th className={th}>السبب</th>
                  <th className={th}>الحالة والنتيجة</th>
                  <th className={th}>المتابعة وآخر تواصل</th>
                  <th className={`${th} sticky left-0 bg-gray-50`}>إجراءات</th>
                </tr>
              </thead>
              <tbody>
                {shown.map(row => (
                  <tr key={row.id} className="group border-t border-gray-100 hover:bg-gray-50/60">
                    <td className={td}>
                      {/* «لازم يكون في عمود اسم الكورس ويكون رقم الهاتف تحت اسم العميل». */}
                      <div className="whitespace-nowrap font-bold text-gray-800">{row.subscriber_name || '—'}</div>
                      {row.subscriber_phone && <div className="text-right text-[11px] text-gray-500" dir="ltr">{row.subscriber_phone}</div>}
                      <div className="text-[10px] text-gray-400">{[row.client_code, branchName(row.subscriber_branch)].filter(s => s && s !== '—').join(' · ')}</div>
                    </td>
                    <td className={`${td} min-w-[150px]`}>
                      <div className="font-bold text-indigo-700">{row.course_title || 'مش مربوط بكورس'}</div>
                      <div className="text-gray-600">
                        دفع <b className="text-gray-800">{num(row.paid_total).toLocaleString('ar-EG-u-nu-latn')}</b>
                        {num(row.course_total) > 0 && <span className="text-gray-400"> من {num(row.course_total).toLocaleString('ar-EG-u-nu-latn')}</span>}
                      </div>
                      <div className="text-[11px] text-gray-500">حضر {num(row.attended_count)} محاضرة</div>
                    </td>
                    <td className={`${td} whitespace-nowrap`}>
                      <div className="font-extrabold text-amber-700">{money(row.amount, row.currency)}</div>
                      <div className="text-[11px] text-gray-500">حجز {day(row.booking_date)}</div>
                      <div className="text-[11px] text-gray-500">طُلب {day(row.created_at)}</div>
                    </td>
                    <td className={`${td} min-w-[170px] max-w-[240px]`}>{reasonBlock(row)}</td>
                    <td className={`${td} min-w-[130px]`}>{statusBlock(row)}</td>
                    <td className={`${td} min-w-[170px]`}>
                      <div className="mb-1 text-[11px] text-gray-600">
                        {ownerOf(row) ? <>المتابعة: <b>{ownerOf(row)}</b></> : <span className="text-gray-300">من غير متابع</span>}
                        {row.assigned_sales_name && <> · السيلز: <b>{row.assigned_sales_name}</b></>}
                      </div>
                      {contactBlock(row)}
                    </td>
                    <td className={`${td} sticky left-0 bg-white group-hover:bg-gray-50`}>{actions(row)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length < total && (
            <div className="flex justify-center">
              <button type="button" onClick={() => void loadMore()} className="rounded-xl border border-gray-200 bg-white px-4 py-2 text-xs font-bold text-gray-700 hover:bg-gray-50">
                عرض {Math.min(50, total - rows.length).toLocaleString('ar-EG-u-nu-latn')} تانيين — معروض {rows.length.toLocaleString('ar-EG-u-nu-latn')} من {total.toLocaleString('ar-EG-u-nu-latn')}
              </button>
            </div>
          )}
        </>
      )}

      {menuAt && menuRow && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setMenuAt(null)} />
          <div role="menu" style={{ top: menuAt.top, left: menuAt.left }}
            className="fixed z-50 w-44 overflow-hidden rounded-xl border border-gray-200 bg-white py-1 text-xs shadow-lg">
            {menuStatus === 'PENDING' && canDecide && (
              <>
                <button role="menuitem" onClick={() => { setMenuAt(null); void decide(menuRow, 'APPROVED'); }} className="flex w-full items-center gap-2 px-3 py-1.5 text-right font-bold text-emerald-700 hover:bg-emerald-50"><CheckCircle2 size={12} /> مقبول</button>
                <button role="menuitem" onClick={() => { setMenuAt(null); void decide(menuRow, 'REJECTED'); }} className="flex w-full items-center gap-2 px-3 py-1.5 text-right font-bold text-red-700 hover:bg-red-50"><XCircle size={12} /> مرفوض</button>
                <button role="menuitem" onClick={() => { setMenuAt(null); void decide(menuRow, 'HANDLING'); }} className="flex w-full items-center gap-2 px-3 py-1.5 text-right font-bold text-blue-700 hover:bg-blue-50"><Wrench size={12} /> هنعالجه</button>
              </>
            )}
            {menuStatus === 'APPROVED' && canDecide && (
              <button role="menuitem" onClick={() => { setMenuAt(null); void markRefunded(menuRow); }} className="flex w-full items-center gap-2 px-3 py-1.5 text-right font-bold text-teal-700 hover:bg-teal-50"><BadgeCheck size={12} /> تم رد المبلغ</button>
            )}
            {isAdmin && (
              <button role="menuitem" onClick={() => { setMenuAt(null); void blame(menuRow); }} className="flex w-full items-center gap-2 px-3 py-1.5 text-right font-bold text-rose-700 hover:bg-rose-50"><UserX size={12} /> خطأ موظف</button>
            )}
            {menuStatus !== 'PENDING' && menuStatus !== 'APPROVED' && !isAdmin && (
              <p className="px-3 py-1.5 text-gray-400">اتاخد فيه قرار</p>
            )}
          </div>
        </>
      )}

      {/* The history of the customer-service problem this request came from. */}
      {history && (
        <Modal open onClose={() => setHistory(null)} title={`تفاصيل المشكلة${history.code ? ` #${history.code}` : ''}`} subtitle="اللي حصل في المشكلة قبل ما تتحول لاسترداد" size="md" layer="over">
          <div dir="rtl">
            {history.loading ? <p className="py-8 text-center text-sm text-gray-400">جاري التحميل…</p>
              : <pre className="max-h-[60vh] overflow-y-auto whitespace-pre-wrap rounded-xl border border-gray-200 bg-gray-50 p-3 font-sans text-xs leading-relaxed text-gray-800">{history.text || 'مفيش تفاصيل محفوظة.'}</pre>}
          </div>
        </Modal>
      )}

      {/* This panel's notify takes (message, tone); the modal uses the
          (type, text) shape the rest of the admin does. Adapted at the call
          site rather than changing either signature. */}
      {contactRow && (
        <ClientContactDialog
          subscriber={{ id: contactRow.subscriber_id, name: contactRow.subscriber_name || 'العميل' }}
          notify={contactNotify}
          onClose={() => { setContactRow(null); void load(); }}
        />
      )}

      {addOpen && (
        <AddRefundModal
          lookup={lookupClients}
          fill={readsClients ? undefined : fillPickedClient}
          notify={(type, text) => notify(text, type === 'error' ? 'error' : 'success')}
          onClose={() => setAddOpen(false)}
          onCreated={() => void load()}
        />
      )}
    </div>
  );
}
