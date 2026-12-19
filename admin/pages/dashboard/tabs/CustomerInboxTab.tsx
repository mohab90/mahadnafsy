import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useVisibleInterval } from '../../../../shared/useVisibleInterval';
import { Modal } from '../../../../shared/ui/Modal';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useRememberedPage } from '../../../lib/rememberedState';
import {
  AlertCircle, Archive, ArrowUpCircle, Banknote, CheckCircle2, Clock, ExternalLink, Inbox, Mail, MessageSquare,
  Plus, RefreshCw, RotateCcw, Search, Send, Star, Ticket, UserCheck, X,
} from 'lucide-react';

import { useSiteData } from '../../../context/SiteDataContext';
import { mysqlAdmin } from '../../../lib/mysqlapi';
import { confirmDialog } from '../../../../shared/ui/confirmDialog';
import { promptDialog } from '../../../../shared/ui/promptDialog';
import { TicketContactButtons } from './TicketContact';
import { TicketEscalateDialog } from './TicketEscalateDialog';
import { TicketToRefundModal } from './TicketToRefundModal';
import { SupportBranchTabs, type SupportBranchQueue } from './SupportBranchTabs';
import { phoneShown } from '../../../../shared/phoneDisplay';
import { STATUS_META, CATEGORY_LABEL, BRANCH_LABEL, PRIORITY_META, fmtDate, isWaiting, isOverdue, waitedFor, EVENT_LABEL, replyOf, type InboxOrigin, type InboxSource, type InboxItem, type TicketReply, type TimelineRow } from './inbox/inboxModel';
import { useCannedResponses } from './inbox/useCannedResponses';
import { inboxItemsOf } from './inbox/inboxItems';
import { INBOX_PAGE, assignOk, closeReasonError, inboxQuery, pageRange, readInbox, resolveBody, resolveDialog, resolveOk, rowButtons, type InboxTotals, type InboxView } from './inbox/inboxActions';
import { NewTicketModal } from './inbox/NewTicketModal';
import { InboxKindSwitch, OriginBadge, type OriginCounts } from './inbox/InboxKindSwitch';
import { InternalCasePanel } from './inbox/InternalCasePanel';
import { ConversationsSection } from './inbox/ConversationsSection';
import { useAccess } from '../../../hooks/useAccess';

// «محتاجين نطور صفحه تذاكر الدعم … تكون بخلاص صفحه الانبوكس اللى بتيجي المشاكل
// من الموقع لان نفس المشاكل كدا بتتعرض مرتين … ازرار اجراءات لكل مشكله وللادارة
// تقدر تحذف المشكله» (8 Oct 2026). One page now: every support ticket — the
// website's, a phone call's, one opened from a client's row in Dokki or online —
// and the website's «مشكلة تقنية» messages not yet made a ticket. The old
// «تذاكر الدعم» screen read the same tickets a second time; it is gone, and its
// links open this page.
type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;
// A ticket closed into a refund says whether the money went back yet — closed is not solved while the refund waits.
const refundBadge = (status?: string) => {
  const s = String(status || '').toUpperCase();
  if (s === 'APPROVED' || s === 'REFUNDED') return 'اتحوّلت لاسترداد — الفلوس رجعت';
  if (s === 'REJECTED') return 'اتحوّلت لاسترداد — اترفض';
  return 'اتحوّلت لاسترداد — لسه معلّق';
};
const btn = 'inline-flex items-center gap-0.5 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[10px] font-bold disabled:opacity-50';

export default function CustomerInboxTab({ notify }: { notify: NotifyFn }) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { isAdmin, staffMembers, currentStaff } = useSiteData();
  const [tickets, setTickets] = useState<any[]>([]);
  const [contacts, setContacts] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState('');
  const [query, setQuery] = useState('');
  const [view, setView] = useState<InboxView>('waiting');
  // «محادثات»: the WhatsApp, Messenger and Instagram conversations alone (16 Dec 2026).
  const [sourceFilter, setSourceFilter] = useState<'all' | InboxSource | 'conversation'>('all');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [ownerFilter, setOwnerFilter] = useState('');
  // '' the customer service and the administration's queue, 'all' every department, else one department (lib/ticketRouting.js DEPARTMENT_LABEL).
  const [department, setDepartment] = useState('');
  const [departmentLabels, setDepartmentLabels] = useState<Record<string, string>>({});
  // The conversations are the inbox's: shown to whoever holds «صندوق الرسائل».
  const seesConversations = useAccess().can('use_team_inbox');
  const conversationsOnly = sourceFilter === 'conversation';
  const [branchQueue, setBranchQueue] = useState<SupportBranchQueue>('');
  const [creating, setCreating] = useState(false);
  // The clients' own problems, or the internal cases an employee raised (19 Nov 2026), each counted by the server.
  const [kind, setKind] = useState<'' | InboxOrigin>('');
  const [originCounts, setOriginCounts] = useState<OriginCounts>({ client: { active: 0, archived: 0 }, staff: { active: 0, archived: 0 } });

  // The drawer: the conversation, its record and every action on one problem.
  const [detailItem, setDetailItem] = useState<InboxItem | null>(null);
  const [ticketReplies, setTicketReplies] = useState<TicketReply[]>([]);
  // The pictures a client attached from «حسابي ← الدعم» (16 Nov 2026 report, suggestion 16): ids here, the picture asked for on click.
  const [ticketAttachments, setTicketAttachments] = useState<string[]>([]);
  const [shownAttachment, setShownAttachment] = useState('');
  const [timeline, setTimeline] = useState<TimelineRow[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  // Whether the client has the chat open right now (GET /admin/tickets/:id → chat).
  const [chatOpen, setChatOpen] = useState(false);
  const [chatReason, setChatReason] = useState<string | null>(null);
  const [chatLastSeen, setChatLastSeen] = useState<number | null>(null);
  const [replyText, setReplyText] = useState('');

  const { canned, showCanned, setShowCanned, cannedManageOpen, setCannedManageOpen, cannedDraft, setCannedDraft, saveCanned, deleteCanned } = useCannedResponses(notify);

  // «اي مشكله قديمه بتتحل المفروض بتتمسح من الشاشه الرئيسية لكن لازم يكون في تاب داخلي لكل المشاكل القديمه ومتتمسحش»:
  // the screen is the work in hand; every solved or closed problem is in the archive tab, paged and searchable.
  const [mode, setMode] = useState<'active' | 'archive'>('active');
  // The server pages both lists (fifty at a time) and does all the filtering and counting: what a page holds is never counted or filtered here.
  const [total, setTotal] = useState(0);
  const [archiveCount, setArchiveCount] = useState(0);
  const [counts, setCounts] = useState<InboxTotals>({ waiting: 0, pending: 0, overdue: 0, oldestHours: 0 });
  const [websiteMessages, setWebsiteMessages] = useState({ active: 0, archived: 0 });
  const [contactsTotal, setContactsTotal] = useState(0);
  const [owners, setOwners] = useState<[string, string][]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(query.trim()), 400);
    return () => window.clearTimeout(timer);
  }, [query]);
  // The page is remembered with the filters it was turned under (lib/rememberedState.ts): a save, opening a client and coming back keep it; a new filter or search
  // starts from the first page (2 Dec 2026, the owner: «اي تعديل اعمله افضل مكاني»).
  const [pageNo, setPageNo] = useRememberedPage('inbox.page', JSON.stringify([department, branchQueue, kind, mode, view, sourceFilter, categoryFilter, priorityFilter, ownerFilter, search]));
  const archived = mode === 'archive';
  // A filter changed: the list starts again from its first page.
  const narrow = (apply: () => void) => { apply(); setPageNo(0); };

  const loadRemote = useCallback(async () => {
    setLoading(true);
    try {
      const text = inboxQuery({ department, branchQueue, kind, archived, pageNo, view, source: sourceFilter === 'conversation' ? 'all' : sourceFilter, category: categoryFilter, priority: priorityFilter, owner: ownerFilter, search });
      const read = readInbox(await mysqlAdmin.adminGet(`/admin/cs/inbox?${text}`));
      // A page that emptied (its last problem was solved) steps back to the one before.
      if (!read.tickets.length && pageNo > 0 && read.total > 0) { setPageNo(Math.max(0, pageNo - 1)); return; }
      setTickets(read.tickets as any[]);
      setContacts(read.contacts as any[]);
      setContactsTotal(read.contactsTotal);
      setTotal(read.total);
      setArchiveCount(read.archiveCount);
      setCounts(read.counts);
      setWebsiteMessages(read.websiteMessages);
      setOwners(read.owners);
      setCategories(read.categories);
      if (read.originCounts) setOriginCounts(read.originCounts);
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر تحميل المشاكل');
    } finally {
      setLoading(false);
    }
  }, [notify, department, branchQueue, kind, archived, pageNo, setPageNo, view, sourceFilter, categoryFilter, priorityFilter, ownerFilter, search]);
  useEffect(() => { loadRemote(); }, [loadRemote]);

  const items = useMemo(() => inboxItemsOf(tickets, contacts), [contacts, tickets]);
  const range = pageRange(pageNo, total);

  const run = useCallback(async (id: string, action: () => Promise<unknown>, ok: string) => {
    setBusy(id);
    try {
      await action();
      notify('success', ok);
      await loadRemote();
      return true;
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر تنفيذ الإجراء');
      return false;
    } finally { setBusy(''); }
  }, [loadRemote, notify]);

  const openDetail = useCallback(async (item: InboxItem) => {
    setDetailItem(item);
    setReplyText('');
    setTicketReplies([]);
    setTicketAttachments([]);
    setTimeline([]);
    if (item.source !== 'ticket') return;
    setDetailLoading(true);
    try {
      const row = await mysqlAdmin.adminGet<any>(`/admin/tickets/${encodeURIComponent(item.id)}`);
      setTicketReplies((Array.isArray(row?.replies) ? row.replies : []).map(replyOf));
      setTimeline(Array.isArray(row?.timeline) ? row.timeline : []);
      setTicketAttachments(Array.isArray(row?.attachments) ? row.attachments.map((a: { id: string }) => String(a.id)) : []);
      setChatOpen(Boolean(row?.chat?.open));
      setChatReason(row?.chat?.reason || null);
      setChatLastSeen(row?.chat?.lastSeen ? Number(row.chat.lastSeen) : null);
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر تحميل المحادثة');
    } finally { setDetailLoading(false); }
  }, [notify]);
  const closeDetail = () => { setDetailItem(null); setTicketReplies([]); setTicketAttachments([]); setShownAttachment(''); setTimeline([]); setReplyText(''); setChatOpen(false); };

  // «تواصل» / «واتس» / «إيميل»: the same three from the drawer and from the closed chat (TicketContact.tsx).
  const contactButtons = (item: InboxItem) => (
    <TicketContactButtons ticketId={item.id} subscriberId={item.subscriberId} personName={item.person} phone={item.phone} email={item.email}
      onLogged={summary => { notify('success', summary); void openDetail(item); void loadRemote(); }} onError={text => notify('error', text)} />
  );

  // The chat opens and closes with the client: look again every 10 seconds while the drawer is open —
  // the state (and when the client was last here) and the conversation itself, so what the client writes
  // appears without reopening. The reply being typed is never touched.
  const openTicketId = detailItem?.source === 'ticket' ? detailItem.id : '';
  const refreshChat = useCallback(() => {
    if (!openTicketId) return;
    mysqlAdmin.adminGet<any>(`/admin/tickets/${encodeURIComponent(openTicketId)}`)
      .then(row => {
        setChatOpen(Boolean(row?.chat?.open));
        setChatReason(row?.chat?.reason || null);
        setChatLastSeen(row?.chat?.lastSeen ? Number(row.chat.lastSeen) : null);
        if (Array.isArray(row?.replies)) {
          setTicketReplies(current => (current.length === row.replies.length ? current : row.replies.map(replyOf)));
        }
      }).catch(() => {});
  }, [openTicketId]);
  useVisibleInterval(refreshChat, 10000, Boolean(openTicketId));

  // A link from a notification, the old tickets page or the header's search
  // (?focus=<ticket>) opens that one, once, then drops the parameter. Keyed on
  // the ticket rather than a flag: the search can send a second one while this
  // screen is still open.
  const focusHandled = useRef<string | null>(null);
  useEffect(() => {
    const focusId = searchParams.get('focus');
    if (!focusId) { focusHandled.current = null; return; }
    if (focusHandled.current === focusId || !items.length) return;
    const target = items.find(item => item.id === focusId);
    if (!target) return;
    focusHandled.current = focusId;
    void openDetail(target);
    const next = new URLSearchParams(searchParams);
    next.delete('focus');
    setSearchParams(next, { replace: true });
  }, [items, searchParams, setSearchParams, openDetail]);

  // ── The actions, the same from the row and from the drawer ──
  const take = (item: InboxItem) => currentStaff && run(item.id,
    () => mysqlAdmin.adminPut(`/admin/tickets/${encodeURIComponent(item.id)}/assign`, { staff_id: currentStaff.id }), 'استلمتها');
  const assign = (item: InboxItem, staffId: string) => {
    const picked = staffMembers.find(member => member.id === staffId);
    return run(item.id, () => mysqlAdmin.adminPut(`/admin/tickets/${encodeURIComponent(item.id)}/assign`, { staff_id: staffId || null }),
      assignOk(staffId, picked?.name));
  };
  const follow = (item: InboxItem) => run(item.id,
    () => mysqlAdmin.adminPut(`/admin/tickets/${encodeURIComponent(item.id)}/status`, { status: 'in_progress' }), 'بقت تحت المتابعة');
  // «تتسجل في حسابه ان كان عنده مشكله كذا ومسئول خدمه العملاء حلها بكذا»: the
  // fix is asked for, and written on the ticket and on the client's file.
  const resolve = async (item: InboxItem, status: 'resolved' | 'closed') => {
    const answer = await promptDialog(resolveDialog(status));
    if (answer === null) return;
    const reason = answer.trim();
    const refused = closeReasonError(status, reason);
    if (refused) { notify('error', refused); return; }
    const done = await run(item.id, () => mysqlAdmin.adminPut(`/admin/tickets/${encodeURIComponent(item.id)}/status`, resolveBody(status, reason)), resolveOk(status));
    if (done) closeDetail();
  };
  // A website enquiry whose phone or email matches a client is not tied to the file on its own (anyone can type a number): the employee
  // who spoke to the caller links it, or says it is someone else.
  const linkSuggested = async (item: InboxItem, action: 'link' | 'dismiss') => {
    if (action === 'link' && !await confirmDialog(`ربط التذكرة بملف «${item.suggestedClient || 'العميل'}»؟ اتأكد الأول إن اللي كاتب هو العميل نفسه.`)) return;
    await run(item.id, () => mysqlAdmin.adminPut(`/admin/tickets/${encodeURIComponent(item.id)}/link-client`, { action }),
      action === 'link' ? 'اتربطت بملف العميل' : 'اتشال الاقتراح');
  };
  const reopen = (item: InboxItem) => run(item.id,
    () => mysqlAdmin.adminPut(`/admin/tickets/${encodeURIComponent(item.id)}/status`, { status: 'open' }), 'اتفتحت تاني');
  const [escalating, setEscalating] = useState<InboxItem | null>(null);
  const escalate = (item: InboxItem) => setEscalating(item);
  const setPriority = (item: InboxItem, priority: string) => run(item.id,
    () => mysqlAdmin.adminPut(`/admin/tickets/${encodeURIComponent(item.id)}/priority`, { priority }), 'الأولوية اتغيرت');
  const reroute = (item: InboxItem, category: string) => run(item.id,
    () => mysqlAdmin.adminPut(`/admin/tickets/${encodeURIComponent(item.id)}/route`, { category }), 'اتحولت للقسم المسئول');
  // «ولا حذف ولا ارشفه عند خدمه العملاء» (the owner, 15 Dec 2026): customer service deletes nothing here. A solved or closed problem moves to the archive tab by itself.
  const convert = (item: InboxItem) => run(item.id,
    () => mysqlAdmin.adminPost(`/admin/cs/contact/${encodeURIComponent(item.id)}/convert`, { category: 'technical' }), 'اتحولت لتذكرة');
  const markContact = (item: InboxItem, status: 'read' | 'replied') => run(item.id,
    () => mysqlAdmin.adminPut(`/admin/cs/contact/${encodeURIComponent(item.id)}/status`, { status }), status === 'replied' ? 'اتسجل إنه اترد عليها' : 'اتقرت');

  // A reply to the client, or (an internal case) a note only the staff read.
  const sendReply = async (item: InboxItem, text: string, internal = false) => {
    if (!text) return false;
    setBusy(item.id);
    try {
      const result = await mysqlAdmin.adminPost<{ reply: { id: string; body: string; author_name: string; created_at: string } }>(
        `/admin/tickets/${encodeURIComponent(item.id)}/reply`, { body: text, ...(internal ? { internal: true } : {}) });
      setTicketReplies(prev => [...prev, { id: result.reply.id, text: result.reply.body, author: result.reply.author_name, isStaff: true, at: result.reply.created_at, internal }]);
      if (!internal) setReplyText('');
      notify('success', internal ? 'الملاحظة اتحفظت' : 'الرد اتبعت');
      void loadRemote();
      return true;
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر إرسال الرد');
      return false;
    } finally { setBusy(''); }
  };

  const rowActions = (item: InboxItem) => {
    const working = busy === item.id;
    const show = rowButtons(item, { staffId: currentStaff ? String(currentStaff.id) : null });
    return (
      <div className="flex flex-wrap md:flex-nowrap items-center gap-1" onClick={event => event.stopPropagation()}>
        <button onClick={() => void openDetail(item)} className={`${btn} bg-slate-800 text-white hover:bg-slate-900`}>
          <MessageSquare size={10} /> {show.openLabel}
        </button>
        {item.source === 'ticket' ? (
          <>
            {show.take && (
              <button disabled={working} onClick={() => void take(item)} className={`${btn} border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100`}><UserCheck size={10} /> استلام</button>
            )}
            {show.resolve && (
              <button disabled={working} onClick={() => void resolve(item, 'resolved')} className={`${btn} bg-emerald-600 text-white hover:bg-emerald-700`}><CheckCircle2 size={10} /> اتحلت</button>
            )}
            {show.escalate && (
              <button disabled={working} onClick={() => void escalate(item)} className={`${btn} border border-purple-200 bg-purple-50 text-purple-700 hover:bg-purple-100`}><ArrowUpCircle size={10} /> تصعيد</button>
            )}
            {show.refund && (
              <button disabled={working} onClick={() => setRefunding(item)} title="تحويل المشكلة لطلب استرداد" className={`${btn} border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100`}><Banknote size={10} /> استرداد</button>
            )}
            {show.reopen && (
              <button disabled={working} onClick={() => void reopen(item)} className={`${btn} border border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100`}><RotateCcw size={10} /> فتح تاني</button>
            )}
            {show.profile && (
              <button onClick={() => navigate(`/client/${item.clientCode}`)} className={`${btn} border border-gray-200 bg-white text-gray-600 hover:bg-gray-100`}><ExternalLink size={10} /> الملف</button>
            )}
          </>
        ) : (
          <>
            <button disabled={working} onClick={() => void convert(item)} className={`${btn} bg-indigo-600 text-white hover:bg-indigo-700`}><Ticket size={10} /> تحويل لتذكرة</button>
            {show.markReplied && (
              <button disabled={working} onClick={() => void markContact(item, 'replied')} className={`${btn} border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100`}><CheckCircle2 size={10} /> اترد عليها</button>
            )}
          </>
        )}
      </div>
    );
  };

  const selectCls = 'rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-bold text-slate-700';
  // What is still to be done. The solved ones are not a tile here any more: they are the archive tab.
  const views: Array<[typeof view, string, number, string]> = [
    ['waiting', 'مستنية رد', counts.waiting, 'border-amber-200 bg-amber-50 text-amber-800'],
    ['overdue', 'عدّت الوقت', counts.overdue, 'border-rose-200 bg-rose-50 text-rose-800'],
    ['pending', 'تحت المتابعة', counts.pending, 'border-blue-200 bg-blue-50 text-blue-800'],
  ];
  const switchMode = (next: 'active' | 'archive') => {
    if (next === mode) return;
    setTickets([]); setContacts([]); setPageNo(0); setMode(next);
  };
  const switchKind = (next: '' | InboxOrigin) => {
    if (next === kind) return;
    setTickets([]); setContacts([]); setPageNo(0); setKind(next);
  };
  const [refunding, setRefunding] = useState<InboxItem | null>(null);

  return (
    <div className="space-y-4" dir="rtl">
      <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-extrabold text-slate-900">
              <Inbox size={20} className="text-indigo-600" /> مشاكل العملاء والتذاكر
            </h2>
            <p className="mt-0.5 hidden text-xs text-slate-500 md:block">كل مشكلة مرة واحدة، والحل بيتسجل في ملف العميل.</p>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={() => setCreating(true)} className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-bold text-white hover:bg-indigo-700">
              <Plus size={14} /> تذكرة جديدة
            </button>
            <button onClick={() => void loadRemote()} disabled={loading} className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-600 hover:bg-white disabled:opacity-50">
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> تحديث
            </button>
          </div>
        </div>

        {/* Two tabs: the work in hand, and every old problem (solved or closed) — never deleted, only out of the way. */}
        <div className="mt-2 flex gap-1 border-b border-slate-200" role="tablist">
          <button type="button" role="tab" aria-selected={!archived} onClick={() => switchMode('active')}
            className={`-mb-px inline-flex items-center gap-1.5 border-b-2 px-3 py-1.5 text-xs font-extrabold ${!archived ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>
            <Inbox size={13} /> الشغل الحالي
            <span className="rounded-full bg-amber-100 px-1.5 text-[10px] text-amber-800">{counts.waiting}</span>
          </button>
          <button type="button" role="tab" aria-selected={archived} onClick={() => switchMode('archive')}
            className={`-mb-px inline-flex items-center gap-1.5 border-b-2 px-3 py-1.5 text-xs font-extrabold ${archived ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>
            <Archive size={13} /> أرشيف المشاكل
            <span className="rounded-full bg-slate-100 px-1.5 text-[10px] text-slate-600">{archiveCount}</span>
          </button>
        </div>

        <InboxKindSwitch value={kind} onChange={switchKind} counts={originCounts} archived={archived} websiteMessages={kind === 'staff' ? 0 : archived ? websiteMessages.archived : websiteMessages.active} />

        {archived ? (
          <p className="mt-2 flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-600">
            <Archive size={15} /> كل المشاكل القديمة (اتحلت أو اتقفلت) — محفوظة بالكامل، وتقدر تفتح أي واحدة تاني.
          </p>
        ) : (
          <>
            {counts.overdue > 0 ? (
              <div className="mt-2 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800">
                <AlertCircle size={15} /> {counts.overdue} مشكلة عدّت وقت الرد — أقدم واحدة مستنية {counts.oldestHours} ساعة.
              </div>
            ) : counts.waiting > 0 ? (
              <div className="mt-2 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800">
                <Clock size={15} /> {counts.waiting} مشكلة مستنية رد — كلها في وقتها.
              </div>
            ) : (
              <div className="mt-2 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">
                <CheckCircle2 size={15} /> مفيش مشكلة مستنية رد.
              </div>
            )}

            <div className="mt-2 grid grid-cols-3 gap-2">
              {views.map(([key, label, count, cls]) => (
                <button key={key} type="button" onClick={() => narrow(() => setView(key))}
                  className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-right transition ${cls} ${view === key ? 'ring-2 ring-indigo-300' : 'opacity-80 hover:opacity-100'}`}>
                  <p className="text-[11px] font-bold">{label}</p>
                  <p className="text-lg font-black leading-none">{count}</p>
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      {/* Every filter, small, on one row. */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input autoComplete="off" value={query} onChange={event => setQuery(event.target.value)} placeholder="ابحث بالاسم أو التليفون أو الكود أو النص"
            className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pr-9 pl-3 text-xs outline-none focus:ring-2 focus:ring-indigo-200" />
        </div>
        {/* On a phone the filters fold under one button, so the problems come first (2 Dec 2026). */}
        <button type="button" onClick={() => setFiltersOpen(open => !open)} className="md:hidden rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-600">
          الفلاتر {filtersOpen ? '▲' : '▼'}
        </button>
        <div className={`${filtersOpen ? 'flex' : 'hidden'} w-full flex-wrap items-center gap-2 md:contents`}>
        <select value={sourceFilter} onChange={event => narrow(() => setSourceFilter(event.target.value as typeof sourceFilter))} className={selectCls} aria-label="المصدر">
          <option value="all">كل المصادر</option>
          <option value="ticket">تذاكر</option>
          <option value="contact">رسائل الموقع</option>
          {seesConversations && <option value="conversation">محادثات (واتساب وماسنجر وانستجرام)</option>}
        </select>
        <select value={categoryFilter} onChange={event => narrow(() => setCategoryFilter(event.target.value))} className={selectCls} aria-label="النوع">
          <option value="">كل الأنواع</option>
          {categories.map(key => <option key={key} value={key}>{CATEGORY_LABEL[key] || key}</option>)}
        </select>
        <select value={priorityFilter} onChange={event => narrow(() => setPriorityFilter(event.target.value))} className={selectCls} aria-label="الأولوية">
          <option value="">كل الأولويات</option>
          {Object.entries(PRIORITY_META).map(([key, meta]) => <option key={key} value={key}>{meta.label}</option>)}
        </select>
        <select value={ownerFilter} onChange={event => narrow(() => setOwnerFilter(event.target.value))} className={selectCls} aria-label="المسئول">
          <option value="">كل المسئولين</option>
          <option value="mine">بتاعتي</option>
          <option value="none">من غير مسئول</option>
          {owners.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        {isAdmin && <SupportBranchTabs value={branchQueue} onChange={next => narrow(() => setBranchQueue(next))} />}
        {isAdmin && (
          <select value={department} onChange={event => narrow(() => setDepartment(event.target.value as typeof department))} className={selectCls} aria-label="القسم">
            <option value="">خدمة العملاء والإدارة</option>
            <option value="all">كل الأقسام</option>
            {Object.entries(departmentLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        )}
        </div>
      </div>

      {conversationsOnly ? null : items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-white py-14 text-center text-sm text-slate-400">
          <MessageSquare size={30} className="mx-auto mb-2" />
          {loading ? 'جاري التحميل…' : 'مفيش مشاكل بالفلاتر دي.'}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full text-xs" data-no-stack data-cards="tickets">
            <thead className="bg-slate-50 text-slate-500">
              <tr>
                <th className="px-3 py-2 text-right font-bold">المشكلة</th>
                <th className="px-3 py-2 text-right font-bold">العميل</th>
                <th className="px-3 py-2 text-right font-bold">المسئول</th>
                <th className="px-3 py-2 text-right font-bold">الحالة</th>
                <th className="px-3 py-2 text-right font-bold">من امتى</th>
                <th className="px-3 py-2 text-right font-bold">الإجراءات</th>
              </tr>
            </thead>
            <tbody>
              {items.map(item => (
                <tr data-card-row key={`${item.source}-${item.id}`} onClick={() => void openDetail(item)}
                  className={`cursor-pointer border-t border-slate-100 align-top hover:bg-indigo-50/40 ${isOverdue(item) ? 'bg-rose-50/40' : item.origin === 'staff' ? 'bg-amber-50/30' : ''}`}>
                  <td data-cell="issue" data-cap="المشكلة" className={`max-w-[320px] border-r-4 px-3 py-2 ${item.origin === 'staff' ? 'border-r-amber-400' : 'border-r-sky-400'}`}>
                    <div className="flex flex-wrap items-center gap-1">
                      <OriginBadge origin={item.origin} raisedBy={item.raisedBy} />
                      {item.source === 'contact' ? <Mail size={12} className="text-indigo-500" /> : <Ticket size={12} className="text-slate-400" />}
                      <span className="font-bold text-slate-900">{item.title}</span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap gap-1">
                      {item.category && <span className="rounded bg-slate-100 px-1.5 text-[10px] font-bold text-slate-600">{CATEGORY_LABEL[item.category] || item.category}</span>}
                      <span className={`text-[10px] font-bold ${PRIORITY_META[item.priority]?.cls || ''}`}>{PRIORITY_META[item.priority]?.label || item.priority}</span>
                      {item.escalated && <span className={`text-[10px] font-bold ${item.escalationKind === 'repeated' ? 'text-violet-700' : item.escalationKind === 'critical' ? 'text-red-700' : 'text-purple-600'}`}>{item.escalationKind === 'repeated' ? '🔁 مصعّدة — متكررة' : item.escalationKind === 'critical' ? '🚨 مصعّدة — مهم جدا' : '⚠ مصعّدة'}</span>}
                      {item.replies > 0 && <span className="text-[10px] text-slate-400">{item.replies} رد</span>}
                      {item.refundRequestId && <span className="rounded bg-rose-50 px-1.5 text-[10px] font-bold text-rose-700">{refundBadge(item.refundStatus)}</span>}
                    </div>
                    {item.detail && <p className="mt-0.5 line-clamp-2 text-[11px] text-slate-500">{item.detail}</p>}
                    {item.resolution && <p className="mt-0.5 line-clamp-2 text-[11px] font-bold text-emerald-700">الحل: {item.resolution}</p>}
                  </td>
                  <td data-cell="client" data-cap="العميل" className="px-3 py-2">
                    <div className="whitespace-nowrap font-bold text-slate-800">{item.person}</div>
                    {item.phone && <div className="text-right text-[11px] font-bold text-slate-600" dir="ltr">{phoneShown(item.phone)}</div>}
                    {item.clientCode && <div className="text-[10px] text-slate-400">{item.clientCode}</div>}
                    {/* «تبع فرع ايه، وكمان مين المسئول في الفرع اللى رفعتها» (10 Oct 2026). */}
                    <div className="mt-0.5 flex flex-wrap gap-1">
                      {item.branch && <span className="whitespace-nowrap rounded bg-teal-50 px-1.5 text-[10px] font-bold text-teal-700">{BRANCH_LABEL[item.branch.toUpperCase()] || item.branch}</span>}
                      {item.fromWebsite && <span className="whitespace-nowrap rounded bg-indigo-50 px-1.5 text-[10px] font-bold text-indigo-700">من الموقع</span>}
                    </div>
                    {item.raisedBy && item.origin !== 'staff' && <div className="whitespace-nowrap text-[10px] text-slate-500">رفعها: <b>{item.raisedBy}</b></div>}
                  </td>
                  <td data-cell="owner" data-cap="المسئول" className="whitespace-nowrap px-3 py-2 text-slate-600">{item.assigneeName || <span className="text-slate-300">—</span>}</td>
                  <td data-cell="status" data-cap="الحالة" className="px-3 py-2">
                    <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-bold ${STATUS_META[item.status].cls}`}>{STATUS_META[item.status].label}</span>
                  </td>
                  <td data-cell="since" data-cap="من امتى" className="whitespace-nowrap px-3 py-2">
                    <div className="text-[11px] text-slate-500">{fmtDate(item.createdAt)}</div>
                    {isWaiting(item) && <div className={`text-[10px] font-bold ${isOverdue(item) ? 'text-rose-600' : 'text-amber-600'}`}>{waitedFor(item)}</div>}
                  </td>
                  <td data-cell="actions" data-cap="" className="px-3 py-2">{rowActions(item)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {!conversationsOnly && contactsTotal > contacts.length && (
        <p className="text-center text-xs font-bold text-slate-500">ظاهر أحدث {contacts.length} رسالة من الموقع من {contactsTotal} — ابحث لتوصل لباقيهم.</p>
      )}

      {!conversationsOnly && total > INBOX_PAGE && (
        <div className="flex items-center justify-between gap-2 text-xs font-bold text-slate-600">
          <span>{range.from}–{range.to} من {total}</span>
          <span className="flex gap-1">
            <button type="button" disabled={loading || pageNo === 0} onClick={() => setPageNo(Math.max(0, pageNo - 1))}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1 hover:bg-slate-50 disabled:opacity-40">السابق</button>
            <button type="button" disabled={loading || !range.hasNext} onClick={() => setPageNo(pageNo + 1)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1 hover:bg-slate-50 disabled:opacity-40">التالي</button>
          </span>
        </div>
      )}

      {seesConversations && kind !== 'staff' && (sourceFilter === 'all' || conversationsOnly) && (
        <ConversationsSection notify={notify} archived={archived} department={department} owner={ownerFilter} search={search} onDepartments={setDepartmentLabels} />
      )}

      {detailItem && (() => {
        const item = items.find(row => row.source === detailItem.source && row.id === detailItem.id) || detailItem;
        const working = busy === item.id;
        const closed = item.status === 'done' || item.status === 'closed';
        return (
          <Modal open onClose={closeDetail} title={item.title} subtitle={item.origin === 'staff' ? `حالة داخلية عن ${item.person}` : `${item.person}${item.phone ? ` · ${phoneShown(item.phone)}` : ''}`} align="drawer" size="lg" bodyClassName="p-0">
            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${STATUS_META[item.status].cls}`}>{STATUS_META[item.status].label}</span>
                {item.category && <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-600">{CATEGORY_LABEL[item.category] || item.category}</span>}
                {item.assigneeName && <span className="rounded-full bg-indigo-50 px-2.5 py-1 text-xs font-bold text-indigo-700">المسئول: {item.assigneeName}</span>}
                {isWaiting(item) && <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${isOverdue(item) ? 'bg-rose-50 text-rose-700' : 'bg-amber-50 text-amber-700'}`}>{waitedFor(item)}</span>}
                {item.clientCode && (
                  <button onClick={() => navigate(`/client/${item.clientCode}`)} className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-700 hover:bg-emerald-100">
                    <ExternalLink size={12} /> ملف العميل
                  </button>
                )}
              </div>

              {item.detail && <div className="whitespace-pre-wrap rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm leading-relaxed text-slate-700">{item.detail}</div>}
              {ticketAttachments.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {ticketAttachments.map((attachmentId, index) => (
                    <button key={attachmentId} type="button" className="rounded-full border border-sky-200 bg-sky-50 px-3 py-1 text-xs font-bold text-sky-700 hover:bg-sky-100"
                      onClick={() => { mysqlAdmin.adminGet<{ image: string }>(`/admin/tickets/${encodeURIComponent(item.id)}/attachments/${encodeURIComponent(attachmentId)}`).then(result => setShownAttachment(result.image || '')).catch(() => notify('error', 'تعذّر فتح الصورة')); }}>
                      📎 صورة من العميل{ticketAttachments.length > 1 ? ` ${index + 1}` : ''}
                    </button>
                  ))}
                </div>
              )}
              {shownAttachment && (
                <button type="button" aria-label="إغلاق الصورة" onClick={() => setShownAttachment('')} className="block w-full">
                  <img src={shownAttachment} alt="صورة من العميل" className="max-h-96 w-full rounded-xl border border-slate-200 object-contain" />
                </button>
              )}
              {item.rootCause && <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><b>السبب الحقيقي:</b> {item.rootCause}</div>}
              {item.nextContactAt && <div className="rounded-xl border border-sky-200 bg-sky-50 p-3 text-sm font-bold text-sky-800">📞 تواصل تاني: {item.nextContactAt}</div>}
              {item.resolution && <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800"><b>الحل:</b> {item.resolution}</div>}

              {item.source === 'ticket' && item.origin === 'staff' && (
                <InternalCasePanel item={item} notes={ticketReplies} loading={detailLoading} closed={closed} busy={working} contact={contactButtons(item)}
                  onOpenClient={item.clientCode ? () => navigate(`/client/${item.clientCode}`) : null}
                  onSaveNote={text => sendReply(item, text, true)} />
              )}
              {item.source === 'ticket' && item.origin !== 'staff' && (
                <div className="space-y-2">
                  <p className="flex items-center gap-1 text-xs font-bold text-sky-700"><MessageSquare size={13} /> المحادثة مع العميل</p>
                  {detailLoading ? (
                    <p className="py-4 text-center text-sm text-slate-400">جاري التحميل…</p>
                  ) : ticketReplies.length === 0 ? (
                    <p className="text-xs text-slate-400">مفيش ردود لسه.</p>
                  ) : ticketReplies.map(reply => (
                    <div key={reply.id} className={`max-w-[85%] rounded-2xl p-3 text-sm ${reply.internal ? 'mx-auto border border-dashed border-amber-300 bg-amber-50 text-amber-900' : reply.isStaff ? 'mr-auto rounded-bl-sm bg-indigo-50 text-indigo-900' : 'ml-auto rounded-br-sm bg-slate-100 text-slate-800'}`}>
                      <p className="mb-1 text-[10px] font-bold text-slate-400">{reply.internal ? 'ملاحظة داخلية · ' : ''}{reply.author} · {fmtDate(reply.at)}</p>
                      <p className="whitespace-pre-wrap">{reply.text}</p>
                    </div>
                  ))}
                  {showCanned && (
                    <div className="max-h-36 space-y-1 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50 p-2">
                      <div className="flex items-center justify-between px-1">
                        <span className="text-[11px] text-slate-400">ردود جاهزة</span>
                        <button onClick={() => { setCannedManageOpen(true); setShowCanned(false); }} className="text-[11px] font-semibold text-indigo-600 hover:text-indigo-700">إدارة ⚙</button>
                      </div>
                      {canned.length === 0 ? <p className="py-2 text-center text-[11px] text-slate-400">مفيش ردود جاهزة</p> : canned.map(c => (
                        <button key={c.id} onClick={() => { setReplyText(c.body); setShowCanned(false); }}
                          className="w-full rounded-lg bg-white px-3 py-1.5 text-right text-xs text-slate-700 transition-colors hover:bg-indigo-50 hover:text-indigo-700">
                          <span className="font-bold">{c.title}</span> — <span className="opacity-70">{c.body.slice(0, 50)}…</span>
                        </button>
                      ))}
                    </div>
                  )}
                  {/* The reply is always kept, and the client is told by a notice on the site, e-mail and WhatsApp — whether or not they have the page open (16 Nov 2026 full test). */}
                  {(chatOpen || !closed) && (
                    <div className="flex items-end gap-2 pt-1">
                      <button onClick={() => setShowCanned(v => !v)} title="ردود جاهزة"
                        className={`rounded-xl border px-2.5 py-2 text-xs ${showCanned ? 'border-indigo-300 bg-indigo-50 text-indigo-600' : 'border-slate-200 text-slate-500 hover:bg-slate-50'}`}>
                        <Star size={14} />
                      </button>
                      <textarea value={replyText} onChange={event => setReplyText(event.target.value)} rows={2} placeholder="اكتب ردك للعميل…"
                        className="flex-1 resize-none rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-200" />
                      <button onClick={() => void sendReply(item, replyText.trim())} disabled={working || !replyText.trim()}
                        className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 px-3 py-2 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-50">
                        <Send size={14} /> إرسال
                      </button>
                    </div>
                  )}
                  {!chatOpen && !closed && (
                    <div className="space-y-1 rounded-xl border border-amber-200 bg-amber-50 p-3">
                      <p className="text-[11px] font-bold text-amber-800">
                        {chatReason === 'no_account'
                          ? 'العميل ده مالوش حساب على الموقع — ردك هيتحفظ وهيوصله على الإيميل أو الواتساب لو متسجلين.'
                          : 'العميل مش فاتح المحادثة دلوقتي — ردك هيتحفظ وهيوصله إشعار على الموقع وواتساب/إيميل لو متسجلين، وهيلاقيه أول ما يفتح تذكرته.'}
                      </p>
                      {chatLastSeen && <p className="text-[11px] text-amber-700">آخر مرة كان فاتحها: {fmtDate(new Date(chatLastSeen).toISOString())}</p>}
                      <div className="flex flex-wrap gap-2">{contactButtons(item)}</div>
                    </div>
                  )}
                </div>
              )}
              {item.source === 'ticket' && timeline.length > 0 && (
                <details className="rounded-xl border border-slate-100 bg-white p-3">
                  <summary className="cursor-pointer text-xs font-bold text-slate-500">سجل التذكرة ({timeline.length})</summary>
                  <ol className="mt-2 space-y-1">
                    {timeline.map((event, index) => (
                      <li key={index} className="text-[11px] text-slate-600">
                        <span className="text-slate-400">{fmtDate(event.created_at)}</span> · <b>{EVENT_LABEL[event.event_type] || event.event_type}</b>
                        {event.to_value ? ` → ${event.to_value}` : ''}{event.actor_name ? ` · ${event.actor_name}` : ''}{event.detail ? ` — ${event.detail}` : ''}
                      </li>
                    ))}
                  </ol>
                </details>
              )}
            </div>

            <div className="border-t border-slate-100 bg-slate-50 p-4">
              <p className="mb-2 text-[11px] font-bold text-slate-400">الإجراءات</p>
              <div className="flex flex-wrap items-center gap-2">
                {item.source === 'ticket' ? (
                  <>
                    {item.status === 'open' && <button disabled={working} onClick={() => void follow(item)} className="inline-flex items-center gap-1 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50"><Clock size={13} /> تحت المتابعة</button>}
                    {!closed && contactButtons(item)}
                    {!closed && <button disabled={working} onClick={() => void resolve(item, 'resolved')} className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"><CheckCircle2 size={13} /> اتحلت</button>}
                    {!closed && <button disabled={working} onClick={() => void resolve(item, 'closed')} className="inline-flex items-center gap-1 rounded-xl bg-slate-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-slate-700 disabled:opacity-50"><X size={13} /> قفل</button>}
                    {closed && <button disabled={working} onClick={() => void reopen(item)} className="inline-flex items-center gap-1 rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-700 disabled:opacity-50"><RotateCcw size={13} /> فتح تاني</button>}
                    {!closed && !item.escalated && <button disabled={working} onClick={() => void escalate(item)} className="inline-flex items-center gap-1 rounded-xl border border-purple-300 bg-purple-50 px-3 py-1.5 text-xs font-bold text-purple-700 disabled:opacity-50"><ArrowUpCircle size={13} /> تصعيد للإدارة</button>}
                    {!item.subscriberId && item.suggestedSubscriberId && (
                      <span className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-sky-200 bg-sky-50 px-2 py-1 text-xs text-sky-800">
                        ممكن يكون العميل: <b>{item.suggestedClient || 'عميل مسجل'}</b>
                        <button disabled={working} onClick={() => void linkSuggested(item, 'link')} className="rounded-lg bg-sky-600 px-2 py-0.5 font-bold text-white disabled:opacity-50">ربط بالملف</button>
                        <button disabled={working} onClick={() => void linkSuggested(item, 'dismiss')} className="rounded-lg border border-sky-300 px-2 py-0.5 font-bold disabled:opacity-50">مش هو</button>
                      </span>
                    )}
                    {!closed && item.subscriberId && <button disabled={working} onClick={() => setRefunding(item)} className="inline-flex items-center gap-1 rounded-xl border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-700 disabled:opacity-50"><Banknote size={13} /> تحويل لاسترداد</button>}
                    <select disabled={working} value={item.assignedTo || ''} onChange={event => void assign(item, event.target.value)} className={selectCls} aria-label="تحويل لزميل">
                      <option value="">— تحويل لزميل —</option>
                      {staffMembers.filter(member => member.status === 'active').map(member => <option key={member.id} value={member.id}>{member.name}</option>)}
                    </select>
                    <select disabled={working} value={item.category || 'general'} onChange={event => void reroute(item, event.target.value)} className={selectCls} aria-label="النوع">
                      {Object.entries(CATEGORY_LABEL).map(([key, label]) => <option key={key} value={key}>النوع: {label}</option>)}
                    </select>
                    <select disabled={working} value={item.priority} onChange={event => void setPriority(item, event.target.value)} className={selectCls} aria-label="الأولوية">
                      {Object.entries(PRIORITY_META).map(([key, meta]) => <option key={key} value={key}>أولوية: {meta.label}</option>)}
                    </select>
                  </>
                ) : (
                  <>
                    <button disabled={working} onClick={() => void convert(item)} className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"><Ticket size={13} /> تحويل لتذكرة</button>
                    {item.status === 'open' && <button disabled={working} onClick={() => void markContact(item, 'read')} className="inline-flex items-center gap-1 rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"><RefreshCw size={13} /> اتقرت</button>}
                    {item.status !== 'done' && <button disabled={working} onClick={() => void markContact(item, 'replied')} className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"><CheckCircle2 size={13} /> اترد عليها</button>}
                  </>
                )}
              </div>
            </div>
          </Modal>
        );
      })()}

      {escalating && (
        <TicketEscalateDialog ticketId={escalating.id} title={escalating.title}
          onClose={() => setEscalating(null)}
          onError={text => notify('error', text)}
          onDone={(kind, repeats) => {
            setEscalating(null);
            notify('success', kind === 'repeated' ? `اتصعدت للإدارة كمشكلة متكررة${repeats ? ` (رجعت ${repeats} مرة)` : ''}` : 'اتصعدت للإدارة — مهم جدا');
            closeDetail();
            void loadRemote();
          }} />
      )}

      {refunding && (
        <TicketToRefundModal ticketId={refunding.id} title={refunding.title} subject={refunding.title}
          onClose={() => setRefunding(null)}
          onError={text => notify('error', text)}
          onDone={() => {
            setRefunding(null);
            notify('success', 'اتحوّلت لقسم الاسترداد ومعاها كل تفاصيلها');
            closeDetail();
            void loadRemote();
          }} />
      )}

      {creating && <NewTicketModal notify={notify} onClose={() => setCreating(false)} onCreated={() => { setCreating(false); void loadRemote(); }} />}

      {cannedManageOpen && (
        <Modal open onClose={() => setCannedManageOpen(false)} title="الردود الجاهزة" layer="over">
          <div className="space-y-3 overflow-y-auto p-5">
            <div className="space-y-2 rounded-xl border border-slate-100 bg-slate-50 p-3">
              <p className="text-xs font-semibold text-slate-500">{cannedDraft.id ? 'تعديل رد' : 'رد جديد'}</p>
              <input value={cannedDraft.title} onChange={event => setCannedDraft(d => ({ ...d, title: event.target.value }))} placeholder="العنوان"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400" />
              <textarea value={cannedDraft.body} onChange={event => setCannedDraft(d => ({ ...d, body: event.target.value }))} placeholder="نص الرد" rows={3}
                className="w-full resize-none rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400" />
              <div className="flex gap-2">
                <button onClick={() => void saveCanned()} className="rounded-lg bg-indigo-600 px-4 py-1.5 text-sm text-white hover:bg-indigo-700">{cannedDraft.id ? 'حفظ' : 'إضافة'}</button>
                {cannedDraft.id && <button onClick={() => setCannedDraft({ title: '', body: '' })} className="rounded-lg border border-slate-200 px-4 py-1.5 text-sm text-slate-600 hover:bg-slate-50">إلغاء</button>}
              </div>
            </div>
            {canned.map(c => (
              <div key={c.id} className="flex items-start gap-2 rounded-lg border border-slate-100 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-bold text-slate-800">{c.title}</div>
                  <div className="truncate text-xs text-slate-500">{c.body}</div>
                </div>
                <button onClick={() => setCannedDraft({ id: c.id, title: c.title, body: c.body })} className="text-xs text-indigo-600">تعديل</button>
                <button onClick={() => { void confirmDialog('حذف الرد الجاهز ده؟').then(yes => { if (yes) void deleteCanned(c.id); }); }} className="text-xs text-red-500">حذف</button>
              </div>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}
