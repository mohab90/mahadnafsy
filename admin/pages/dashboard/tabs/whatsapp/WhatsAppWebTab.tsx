import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { BarChart3, BookmarkPlus, Clock, ExternalLink, FileText, Flame, Loader2, LogOut, Megaphone, MessageCircle, Paperclip, Plus, Search, Send, Smartphone, Smile, UserCheck, UserPlus, UserRound, X } from 'lucide-react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import type { NotifyFn } from '../../../../types';
import { useVisibleInterval } from '../../../../../shared/useVisibleInterval';
import { CAIRO_TIME_ZONE } from '../../../../../shared/cairoDate';
import { confirmDialog } from '../../../../../shared/ui/confirmDialog';
import { promptDialog } from '../../../../../shared/ui/promptDialog';
import { useBranches } from '../../../../hooks/useBranches';
import { useSiteData } from '../../../../context/SiteDataContext';
import { hasPermission, type PermissionKey, type RoleKey } from '../../../../constants/permissions';
import { WhatsAppContextCard, type WaContext } from '../../../../components/WhatsAppContextCard';
import { toDialable } from '../../../../lib/whatsappLink';
import type { WhatsAppOpenRequest } from '../../../../lib/whatsappBubbleBus';
import {
  CampaignDialog, HandOverDialog, LeadStatusControl, ScheduleDialog, ScheduledList, SuggestReplyButton,
} from '../../../../components/WhatsAppChatTools';

/**
 * «واتساب»: the rep's own WhatsApp inside the system (api/lib/whatsappWeb.js).
 * Linked once by scanning a QR code from the phone, like WhatsApp Web; then the
 * chats, sending and the message count all live here.
 */

type WaState = {
  status: 'disconnected' | 'connecting' | 'linking' | 'connected' | 'reconnecting' | 'logged_out';
  qr: string | null; phone: string | null; name: string | null;
  sentToday?: number; dailyLimit?: number;
};
type Interest = { score: number; level: 'hot' | 'warm' | 'cold' | 'lost'; label: string; reasons: string[] };
type Chat = {
  jid: string; phone: string | null; name: string | null; lastMessage: string | null; lastAt: string | null; unread: number;
  leadId: string | null; subscriberId: string | null; crmName: string | null; clientCode: string | null;
  /** Who wrote last, and how far the rep's last message got (api/routes/whatsapp-web.js). */
  lastFromMe?: boolean | null; lastStatus?: string | null;
  interestLevel?: Interest['level'] | null; interestScore?: number | null;
  /** The course the person is about: a lead's first interest, or a client's course (api/lib/whatsappContext.js). */
  courseLabel?: string | null;
};
type Message = { id: number; waId: string; fromMe: boolean; sentBySystem: boolean; body: string; kind: string; status?: string | null; sentAt: string };
type Template = { id: string; title: string; body: string };

// The list's questions, in the order a rep asks them.
const FILTERS = [
  { key: '', label: 'الكل' },
  { key: 'awaiting', label: 'مستني ردك' },
  { key: 'unread', label: 'مش مقرية' },
  { key: 'noreply', label: 'مردوش عليك' },
  { key: 'hot', label: 'مهتمين' },
  { key: 'unknown', label: 'مش في الداتا' },
] as const;
const INTEREST_STYLE: Record<Interest['level'], string> = {
  hot: 'bg-red-100 text-red-700', warm: 'bg-amber-100 text-amber-700', cold: 'bg-gray-100 text-gray-600', lost: 'bg-gray-200 text-gray-500',
};
const INTEREST_LABEL: Record<Interest['level'], string> = { hot: 'مهتم جداً', warm: 'مهتم', cold: 'بيسأل بس', lost: 'مش مهتم' };
/** ✓ reached WhatsApp, ✓✓ reached the phone, blue ✓✓ read. */
function Ticks({ status }: { status?: string | null }) {
  if (status === 'read') return <span className="text-sky-500" title="اتقرت">✓✓</span>;
  if (status === 'delivered') return <span className="text-gray-400" title="وصلت">✓✓</span>;
  return <span className="text-gray-400" title="اتبعتت">✓</span>;
}
type StatRow = { staffId: string; staffName: string | null; day: string; sentBySystem: number; sentFromPhone: number; received: number };

const API = '/staff/whatsapp-web';
const errorText = (error: unknown) => (error instanceof Error ? error.message : 'حصل خطأ');
const timeOf = (iso: string | null) => {
  if (!iso) return '';
  const date = new Date(iso);
  const sameDay = date.toDateString() === new Date().toDateString();
  return date.toLocaleString('ar-EG', sameDay
    ? { hour: 'numeric', minute: '2-digit', timeZone: CAIRO_TIME_ZONE }
    : { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: CAIRO_TIME_ZONE });
};
const COMPOSER_ICON = 'flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition';
const ATTACH_ACCEPT = 'image/jpeg,image/png,image/webp,application/pdf,text/plain,.doc,.docx,.xls,.xlsx,.ppt,.pptx';
const ATTACH_MAX_BYTES = 5 * 1024 * 1024;
const EMOJIS = ['😀', '😊', '😂', '🙏', '👍', '👋', '🌿', '❤️', '🎉', '✅', '⭐', '📚', '📞', '💬', '🕐', '💳', '🤝', '😍', '🙌', '👏', '🔔', '📌', '✨', '💡'];
const HEADER_ICON = 'flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-gray-500 hover:bg-gray-100';
const chatTitle = (chat: Chat) => chat.crmName || chat.name || (chat.phone ? `+${chat.phone}` : 'محادثة');

/**
 * `embedded`: inside the floating «واتسابي» drawer (pages/dashboard/WhatsAppBubble.tsx) —
 * it fills the drawer instead of the page and shows the list OR the chat, never both side by side.
 */
export default function WhatsAppWebTab({ notify, embedded = false, openTarget = null }: { notify: NotifyFn; embedded?: boolean; openTarget?: WhatsAppOpenRequest | null }) {
  const [state, setState] = useState<WaState | null>(null);
  const [busy, setBusy] = useState(false);
  const [showStats, setShowStats] = useState(false);

  const loadState = useCallback(async () => {
    try { setState(await mysqlAdmin.adminGet<WaState>(`${API}/state`)); } catch (error) { notify('error', errorText(error)); }
  }, [notify]);

  // Fast while a QR is on screen or the link is coming up; slow once settled.
  const waiting = !state || ['connecting', 'linking', 'reconnecting'].includes(state.status);
  useVisibleInterval(loadState, waiting ? 2000 : 15000);

  const connect = async () => {
    setBusy(true);
    try {
      setState(s => (s ? { ...s, status: 'connecting', qr: null } : s));
      await mysqlAdmin.adminPost(`${API}/connect`, {});
      await loadState();
    }
    catch (error) { notify('error', errorText(error)); }
    finally { setBusy(false); }
  };
  const logout = async () => {
    if (!await confirmDialog('فصل الواتساب عن السيستم؟ هتحتاج تمسح الكود تاني عشان ترجّعه.')) return;
    setBusy(true);
    try { await mysqlAdmin.adminPost(`${API}/logout`, {}); await loadState(); notify('success', 'اتفصل الربط'); }
    catch (error) { notify('error', errorText(error)); }
    finally { setBusy(false); }
  };

  if (!state) {
    return <div className="flex justify-center py-20"><Loader2 className="animate-spin text-green-600" size={28} /></div>;
  }

  return (
    <div className={embedded ? 'flex h-full min-h-0 flex-col gap-3 p-3' : 'space-y-4'} dir="rtl">
      {embedded && (
        <div className="flex items-center gap-2 rounded-xl border border-gray-100 bg-white px-3 py-2 text-xs shadow-sm">
          <span className={`h-2 w-2 shrink-0 rounded-full ${state.status === 'connected' ? 'bg-green-500' : 'bg-amber-400'}`} />
          <span className="min-w-0 flex-1 truncate text-gray-600">
            {state.status === 'connected' ? <>مربوط على <span dir="ltr" className="font-semibold">+{state.phone}</span></> : state.status === 'reconnecting' ? 'بيرجع يتصل…' : 'مش مربوط'}
          </span>
          {state.status === 'connected' && <span className="shrink-0 text-green-700">النهارده <b>{state.sentToday ?? 0}</b>/{state.dailyLimit}</span>}
          <button type="button" onClick={() => setShowStats(v => !v)} title="عدّاد الرسايل" aria-label="عدّاد الرسايل" className="rounded-lg p-1.5 text-gray-500 hover:bg-gray-100"><BarChart3 size={16} /></button>
          {state.status === 'connected' && <button type="button" onClick={logout} disabled={busy} title="فصل الربط" aria-label="فصل الربط" className="rounded-lg p-1.5 text-red-500 hover:bg-red-50 disabled:opacity-50"><LogOut size={16} /></button>}
        </div>
      )}
      {!embedded && <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-green-50 text-green-600"><MessageCircle size={22} /></div>
        <div className="min-w-0 flex-1">
          <div className="font-bold text-gray-800">واتساب</div>
          <div className="text-xs text-gray-500">
            {state.status === 'connected'
              ? <>مربوط على <span dir="ltr" className="font-semibold">+{state.phone}</span>{state.name ? ` · ${state.name}` : ''}</>
              : state.status === 'reconnecting' ? 'بيرجع يتصل…' : 'مش مربوط'}
          </div>
        </div>
        {state.status === 'connected' && (
          <div className="rounded-xl bg-green-50 px-3 py-1.5 text-sm text-green-700">
            رسايل النهارده: <span className="font-bold">{state.sentToday ?? 0}</span>
            <span className="text-xs text-green-600/70"> / {state.dailyLimit}</span>
          </div>
        )}
        <button type="button" onClick={() => setShowStats(v => !v)}
          className="flex items-center gap-1.5 rounded-xl border border-gray-200 px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-50">
          <BarChart3 size={15} /> عدّاد الرسايل
        </button>
        {state.status === 'connected' && (
          <button type="button" onClick={logout} disabled={busy}
            className="flex items-center gap-1.5 rounded-xl border border-red-100 px-3 py-1.5 text-sm text-red-600 hover:bg-red-50 disabled:opacity-50">
            <LogOut size={15} /> فصل الربط
          </button>
        )}
      </div>}

      {showStats && <StatsPanel notify={notify} />}

      {state.status === 'connected' || state.status === 'reconnecting'
        ? <ChatsView notify={notify} onSent={loadState} disabled={state.status !== 'connected'} embedded={embedded} openTarget={openTarget} />
        : <LinkPanel state={state} busy={busy} onConnect={connect} />}
    </div>
  );
}

function LinkPanel({ state, busy, onConnect }: { state: WaState; busy: boolean; onConnect: () => void }) {
  const waiting = state.status === 'connecting' || (state.status === 'linking' && !state.qr);
  return (
    <div className="grid gap-6 rounded-2xl border border-gray-100 bg-white p-6 shadow-sm md:grid-cols-2">
      <div className="space-y-3 text-sm text-gray-700">
        <h3 className="text-lg font-bold text-gray-800">اربط الواتساب بتاعك بالسيستم</h3>
        <ol className="list-decimal space-y-2 pr-5">
          <li>اضغط «اعرض كود الربط».</li>
          <li>افتح واتساب على موبايلك.</li>
          <li>ادخل على <b>الإعدادات</b> ← <b>الأجهزة المرتبطة</b> ← <b>ربط جهاز</b>.</li>
          <li>وجّه الكاميرا على الكود اللي هيظهر هنا.</li>
        </ol>
        <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-800">
          الموبايل مش لازم يفضل فاتح بعد الربط. السيستم بيبعت بهدوء وبحد يومي، لأن الإرسال الجماعي السريع ممكن يخلّي واتساب يقفل الرقم.
        </p>
        {state.status === 'logged_out' && <p className="text-xs text-red-600">الربط اتشال من الموبايل — اربط تاني.</p>}
      </div>
      <div className="flex min-h-[300px] flex-col items-center justify-center gap-3 rounded-2xl bg-gray-50 p-4">
        {state.status === 'linking' && state.qr ? (
          <>
            <img src={state.qr} alt="كود ربط واتساب" className="h-[280px] w-[280px] rounded-xl bg-white p-2" />
            <span className="text-xs text-gray-500">الكود بيتغيّر لوحده كل شوية — امسحه وهو ظاهر</span>
          </>
        ) : waiting ? (
          <><Loader2 className="animate-spin text-green-600" size={28} /><span className="text-sm text-gray-500">بيجهّز الكود…</span></>
        ) : (
          <button type="button" onClick={onConnect} disabled={busy}
            className="flex items-center gap-2 rounded-xl bg-green-600 px-5 py-3 font-bold text-white hover:bg-green-700 disabled:opacity-50">
            <Smartphone size={18} /> اعرض كود الربط
          </button>
        )}
      </div>
    </div>
  );
}

function ChatsView({ notify, onSent, disabled, embedded, openTarget }: { notify: NotifyFn; onSent: () => void; disabled: boolean; embedded: boolean; openTarget: WhatsAppOpenRequest | null }) {
  const navigate = useNavigate();
  const [chats, setChats] = useState<Chat[]>([]);
  const [search, setSearch] = useState('');
  const [active, setActive] = useState<Chat | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [newPhone, setNewPhone] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>('');
  const [interest, setInterest] = useState<Interest | null>(null);
  const [showTemplates, setShowTemplates] = useState(false);
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [me, setMe] = useState('');
  const [registering, setRegistering] = useState<{ name: string; branch: string } | null>(null);
  // The chat is open to anyone with the inbox; turning a number into a lead needs manage_leads, so the button is offered only to who holds it
  // (customer support and the accountant saw it and got «Permission denied» when they pressed it).
  const { isAdmin, currentStaff } = useSiteData();
  const canRegisterLead = isAdmin || (currentStaff ? hasPermission(currentStaff as unknown as { role: RoleKey; permissions?: PermissionKey[] }, 'manage_leads') : false);
  const branches = useBranches();
  // What the system knows about the number on screen: who, which course, what they paid.
  const [context, setContext] = useState<WaContext | null>(null);
  const [params, setParams] = useSearchParams();
  // The CRM tools: schedule, hand the chat over, a campaign to the chats ticked in the list.
  const [showSchedule, setShowSchedule] = useState(false);
  const [showHandOver, setShowHandOver] = useState(false);
  const [showCampaign, setShowCampaign] = useState(false);
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [scheduledVersion, setScheduledVersion] = useState(0);
  const [showEmoji, setShowEmoji] = useState(false);
  const [attachment, setAttachment] = useState<{ fileName: string; mimeType: string; base64: string; size: number } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const lastCount = useRef(0);

  const loadChats = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('q', search.trim());
      if (filter) params.set('filter', filter);
      const query = params.toString() ? `?${params}` : '';
      const { chats: rows } = await mysqlAdmin.adminGet<{ chats: Chat[] }>(`${API}/chats${query}`);
      setChats(rows);
      setActive(current => (current ? rows.find(row => row.jid === current.jid) || current : current));
    } catch (error) { notify('error', errorText(error)); }
  }, [search, filter, notify]);

  const loadMessages = useCallback(async (jid: string, rematch = false) => {
    try {
      const result = await mysqlAdmin.adminGet<{ messages: Message[]; interest?: Interest | null; leadId?: string | null; subscriberId?: string | null }>(
        `${API}/messages?jid=${encodeURIComponent(jid)}${rematch ? '&rematch=1' : ''}`);
      setMessages(result.messages);
      if (result.interest !== undefined) setInterest(result.interest);
      // The number matched just now (or since): the header follows at once.
      if (result.leadId || result.subscriberId) {
        setActive(current => (current && current.jid === jid && !current.leadId && !current.subscriberId
          ? { ...current, leadId: result.leadId || null, subscriberId: result.subscriberId || null } : current));
      }
    } catch (error) { notify('error', errorText(error)); }
  }, [notify]);

  // Ready replies, once: the team's saved answers, or a starting set.
  useEffect(() => {
    if (!showTemplates || templates) return;
    mysqlAdmin.adminGet<{ templates: Template[]; me: string }>(`${API}/templates`)
      .then(result => { setTemplates(result.templates); setMe(result.me); }, error => notify('error', errorText(error)));
  }, [showTemplates, templates, notify]);
  const fill = (body: string) => body
    .replace(/\{name\}/g, active ? (active.crmName || active.name || '').split(' ')[0] : '')
    .replace(/\{me\}/g, me);
  const insertTemplate = (template: Template) => setDraft(current => (current ? `${current}\n` : '') + fill(template.body));
  const saveAsTemplate = async () => {
    const body = draft.trim();
    if (!body) return;
    const title = await promptDialog({ title: 'احفظ كقالب', message: 'اسم القالب', placeholder: 'مثلاً: تفاصيل الكورس', confirmLabel: 'احفظ' });
    if (!title?.trim()) return;
    try {
      await mysqlAdmin.adminPost(`${API}/templates`, { title: title.trim(), body });
      setTemplates(null);
      notify('success', 'اتحفظ القالب');
    } catch (error) { notify('error', errorText(error)); }
  };

  // «لو العميل مش موجود في الداتا يقترح انه يسجله كليد».
  const registerLead = async () => {
    if (!active || !registering || !registering.name.trim()) return;
    try {
      await mysqlAdmin.saveLead({
        name: registering.name.trim(), phone: active.phone ? `+${active.phone}` : '', source: 'واتساب',
        status: 'new', hidden: false, ...(registering.branch ? { branch: registering.branch } : {}),
      });
      setRegistering(null);
      notify('success', 'اتسجل عميل محتمل');
      await loadMessages(active.jid, true);
      await loadChats();
    } catch (error) { notify('error', errorText(error)); }
  };

  // «واتساب» buttons elsewhere in the system open this page with the number (and a message to start from):
  // /dashboard/whatsapp_web?phone=…&name=…&text=… — the chat with them if there is one, a new one if there is not.
  // From the drawer: the same, asked by a «واتساب» button on the page behind it (lib/whatsappBubbleBus.ts).
  const wantedPhone = openTarget ? openTarget.phone : params.get('phone');
  const requestKey = openTarget?.nonce ?? 0;
  useEffect(() => {
    if (!wantedPhone) return undefined;
    let alive = true;
    const text = (openTarget ? openTarget.text : params.get('text')) || '';
    const dialable = toDialable(wantedPhone) || wantedPhone.replace(/\D/g, '');
    (async () => {
      try {
        const { chats: found } = await mysqlAdmin.adminGet<{ chats: Chat[] }>(`${API}/chats?q=${encodeURIComponent(dialable.slice(-9))}&limit=5`);
        if (!alive) return;
        const chat = found.find(row => row.phone && row.phone.replace(/\D/g, '').endsWith(dialable.slice(-9))) || null;
        if (chat) { setNewPhone(null); setActive(chat); }
        else { setActive(null); setMessages([]); setNewPhone(dialable); }
        if (text) setDraft(current => current || text);
      } catch (error) { notify('error', errorText(error)); }
      finally {
        if (alive && !openTarget) setParams(previous => { const next = new URLSearchParams(previous); ['phone', 'name', 'text'].forEach(key => next.delete(key)); return next; }, { replace: true });
      }
    })();
    return () => { alive = false; };
    // The link is read once per arrival; the params are cleared as soon as it has been used.
  }, [wantedPhone, requestKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // The card above the chat follows the number: the chat's own, or the one being typed for a new chat.
  const contextPhone = active ? (active.phone || '') : (newPhone && toDialable(newPhone) ? toDialable(newPhone) : '');
  useEffect(() => {
    if (!contextPhone) { setContext(null); return undefined; }
    let alive = true;
    mysqlAdmin.adminGet<WaContext>(`${API}/context?phone=${encodeURIComponent(contextPhone)}`)
      .then(result => { if (alive) setContext(result); }, () => { if (alive) setContext(null); });
    return () => { alive = false; };
  }, [contextPhone, active?.leadId, active?.subscriberId]);

  // Typing in the search box asks once the typing pauses; the list refreshes on its own.
  useEffect(() => {
    const first = setTimeout(loadChats, search ? 300 : 0);
    return () => clearTimeout(first);
  }, [loadChats, search]);
  useVisibleInterval(loadChats, 5000);

  const activeJid = active?.jid || null;
  useEffect(() => { setInterest(null); setRegistering(null); if (activeJid) void loadMessages(activeJid); }, [activeJid, loadMessages]);
  useVisibleInterval(() => { if (activeJid) void loadMessages(activeJid); }, 4000, Boolean(activeJid));

  useEffect(() => {
    if (messages.length !== lastCount.current) bottom.current?.scrollIntoView({ block: 'end' });
    lastCount.current = messages.length;
  }, [messages]);

  const pickFile = async (file: File | null) => {
    if (!file) return;
    if (file.size > ATTACH_MAX_BYTES) { notify('error', 'الملف أكبر من 5 ميجا'); return; }
    const base64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    }).catch(() => '');
    if (!base64) { notify('error', 'تعذّر قراءة الملف'); return; }
    setAttachment({ fileName: file.name, mimeType: file.type || 'application/octet-stream', base64, size: file.size });
  };

  const send = async () => {
    const text = draft.trim();
    if ((!text && !attachment) || sending) return;
    setSending(true);
    try {
      const body = { ...(active ? { jid: active.jid } : { phone: newPhone }), text, ...(attachment ? { media: { fileName: attachment.fileName, mimeType: attachment.mimeType, base64: attachment.base64 } } : {}) };
      const { message } = await mysqlAdmin.adminPost<{ message: { jid: string } }>(`${API}/send`, body);
      setDraft(''); setAttachment(null); setShowEmoji(false);
      if (!active) {
        setNewPhone(null);
        await loadChats();
        setActive({ jid: message.jid, phone: null, name: null, lastMessage: text, lastAt: null, unread: 0, leadId: null, subscriberId: null, crmName: null, clientCode: null });
      } else {
        await loadMessages(active.jid);
      }
      onSent();
    } catch (error) { notify('error', errorText(error)); }
    finally { setSending(false); }
  };

  const openProfile = (chat: Chat) => {
    if (chat.clientCode || chat.subscriberId || chat.leadId) navigate(`/client/${chat.clientCode || chat.subscriberId || chat.leadId}`);
  };

  return (
    <div className={`grid grid-cols-1 overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-sm ${embedded ? 'min-h-0 flex-1 md:grid-cols-[300px_1fr]' : 'h-[calc(100vh-260px)] min-h-[480px] md:grid-cols-[320px_1fr]'}`}>
      <aside className={`flex min-h-0 flex-col border-l border-gray-100 ${active || newPhone !== null ? 'hidden md:flex' : 'flex'}`}>
        <div className="flex gap-2 border-b border-gray-100 p-3">
          <div className="relative flex-1">
            <Search size={15} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="دوّر باسم أو رقم"
              className="w-full rounded-xl border border-gray-200 py-2 pl-3 pr-9 text-sm focus:border-green-400 focus:outline-none" />
          </div>
          <button type="button" title="محادثة جديدة" onClick={() => { setActive(null); setMessages([]); setNewPhone(''); }}
            className="rounded-xl bg-green-600 px-3 text-white hover:bg-green-700"><Plus size={18} /></button>
          <button type="button" title="حملة — اختار محادثات وابعتلهم رسالة" aria-pressed={picking} onClick={() => { setPicking(value => !value); setPicked(new Set()); }}
            className={`rounded-xl border px-2.5 ${picking ? 'border-green-600 bg-green-600 text-white' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}><Megaphone size={17} /></button>
        </div>
        {picking && (
          <div className="flex items-center gap-2 border-b border-green-100 bg-green-50 px-3 py-2 text-[11px] font-bold text-green-800">
            <button type="button" onClick={() => setPicked(current => (current.size === chats.length ? new Set() : new Set(chats.map(chat => chat.jid))))} className="underline">{picked.size === chats.length && chats.length ? 'إلغاء الكل' : 'اختار كل المعروض'}</button>
            <span className="flex-1">{picked.size} مختارة</span>
            <button type="button" disabled={!picked.size} onClick={() => setShowCampaign(true)} className="flex items-center gap-1 rounded-lg bg-green-600 px-2.5 py-1 text-white disabled:opacity-40"><Megaphone size={12} /> حملة</button>
          </div>
        )}
        <div className="flex gap-1 overflow-x-auto border-b border-gray-100 px-2 py-2" role="tablist" aria-label="فلتر المحادثات">
          {FILTERS.map(item => (
            <button key={item.key || 'all'} type="button" role="tab" aria-selected={filter === item.key} onClick={() => setFilter(item.key)}
              className={`whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-bold transition ${filter === item.key ? 'bg-green-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>
              {item.label}
            </button>
          ))}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {chats.length === 0 && <p className="p-6 text-center text-sm text-gray-400">{filter ? 'مفيش محادثات بالفلتر ده.' : 'مفيش محادثات لسه — الرسايل الجديدة هتظهر هنا.'}</p>}
          {chats.map(chat => (
            <button key={chat.jid} type="button"
              onClick={() => {
                if (picking) { setPicked(current => { const next = new Set(current); if (next.has(chat.jid)) next.delete(chat.jid); else next.add(chat.jid); return next; }); return; }
                setNewPhone(null); setActive(chat);
              }}
              className={`flex w-full items-start gap-3 border-b border-gray-50 px-3 py-2.5 text-right hover:bg-gray-50 ${active?.jid === chat.jid && !picking ? 'bg-green-50' : ''} ${picking && picked.has(chat.jid) ? 'bg-green-50' : ''}`}>
              {picking && <input type="checkbox" readOnly checked={picked.has(chat.jid)} className="mt-2 h-4 w-4 shrink-0 accent-green-600" aria-label={`اختيار ${chatTitle(chat)}`} />}
              <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gray-100 text-gray-500"><UserRound size={18} /></div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-semibold text-gray-800">{chatTitle(chat)}</span>
                  <span className="shrink-0 text-[10px] text-gray-400">{timeOf(chat.lastAt)}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs text-gray-500">
                    {chat.lastFromMe && <><Ticks status={chat.lastStatus} /> أنت: </>}{chat.lastMessage}
                  </span>
                  {chat.unread > 0 && <span className="rounded-full bg-green-600 px-1.5 text-[10px] font-bold text-white">{chat.unread}</span>}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-1">
                  {chat.lastFromMe === false && <span className="rounded-full bg-amber-50 px-1.5 text-[10px] font-bold text-amber-700">مستني ردك</span>}
                  {chat.interestLevel && <span className={`rounded-full px-1.5 text-[10px] font-bold ${INTEREST_STYLE[chat.interestLevel]}`}>{INTEREST_LABEL[chat.interestLevel]}</span>}
                  {chat.courseLabel && <span title={chat.courseLabel} className="max-w-[140px] truncate rounded-full bg-rose-50 px-1.5 text-[10px] font-bold text-rose-700">📚 {chat.courseLabel}</span>}
                  {chat.leadId || chat.subscriberId
                    ? <span className="text-[10px] text-primary-600">{chat.subscriberId ? 'عميل' : 'عميل محتمل'}{chat.clientCode ? ` · ${chat.clientCode}` : ''}</span>
                    : <span className="text-[10px] text-gray-400">مش في الداتا</span>}
                </div>
              </div>
            </button>
          ))}
        </div>
      </aside>

      <section className={`min-h-0 flex-col ${active || newPhone !== null ? 'flex' : 'hidden md:flex'}`}>
        {active || newPhone !== null ? (
          <>
            <header className="flex items-center gap-3 border-b border-gray-100 px-4 py-3">
              <button type="button" className="text-sm text-gray-500 md:hidden" onClick={() => { setActive(null); setNewPhone(null); }}>رجوع</button>
              {active ? (<>
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gray-100 text-gray-500"><UserRound size={20} /></div>
                <div className="min-w-0 flex-1">
                  {active.leadId || active.subscriberId
                    ? <button type="button" onClick={() => openProfile(active)} className="font-bold text-primary-700 hover:underline">{chatTitle(active)}</button>
                    : <span className="font-bold text-gray-800">{chatTitle(active)}</span>}
                  {active.phone && <div dir="ltr" className="text-right text-xs text-gray-400">+{active.phone}</div>}
                </div>
                {interest && (
                  <span title={interest.reasons.join(' · ')}
                    className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold ${INTEREST_STYLE[interest.level]}`}>
                    <Flame size={12} /> {interest.label}
                  </span>
                )}
                {context?.lead && context.lead.status !== 'converted' && !context.subscriber && (
                  <LeadStatusControl leadId={context.lead.id} status={context.lead.status} notify={notify}
                    onChanged={next => setContext(current => (current && current.lead ? { ...current, lead: { ...current.lead, status: next } } : current))} />
                )}
                {(active.leadId || active.subscriberId) && (
                  <button type="button" onClick={() => openProfile(active)} title="افتح ملف العميل" aria-label="افتح ملف العميل" className={HEADER_ICON}><ExternalLink size={18} /></button>
                )}
                <button type="button" onClick={() => setShowHandOver(true)} title="حوّل المحادثة لزميل" aria-label="حوّل المحادثة لزميل" className={HEADER_ICON}><UserCheck size={18} /></button>
                {canRegisterLead && !active.leadId && !active.subscriberId && !registering && (
                  <button type="button" onClick={() => setRegistering({ name: active.crmName || active.name || '', branch: '' })}
                    title="سجّله عميل محتمل" aria-label="سجّله عميل محتمل" className={HEADER_ICON}><UserPlus size={18} /></button>
                )}
              </>) : (
                <input autoFocus value={newPhone || ''} onChange={e => setNewPhone(e.target.value)} placeholder="رقم الموبايل — مثلاً 01012345678 أو 9665…"
                  dir="ltr" className="flex-1 rounded-xl border border-gray-200 px-3 py-2 text-sm focus:border-green-400 focus:outline-none" />
              )}
            </header>
            {context && (context.subscriber || context.lead) && (
              <div className="border-b border-green-100 bg-green-50/40 px-3 py-2"><WhatsAppContextCard context={context} /></div>
            )}
            {active && !active.leadId && !active.subscriberId && !(context && (context.subscriber || context.lead)) && (
              <div className="flex flex-wrap items-center gap-2 border-b border-amber-100 bg-amber-50 px-4 py-2 text-xs text-amber-900">
                <span className="font-bold">الرقم ده مش في الداتا.</span>
                {registering ? (<>
                  <input value={registering.name} onChange={e => setRegistering({ ...registering, name: e.target.value })} placeholder="الاسم"
                    className="rounded-lg border border-amber-200 bg-white px-2 py-1 text-xs" />
                  <select value={registering.branch} onChange={e => setRegistering({ ...registering, branch: e.target.value })}
                    className="rounded-lg border border-amber-200 bg-white px-2 py-1 text-xs" aria-label="الفرع">
                    <option value="">الفرع</option>
                    {branches.map(branch => <option key={branch.id} value={branch.id}>{branch.label}</option>)}
                  </select>
                  <button type="button" onClick={() => { void registerLead(); }} disabled={!registering.name.trim()}
                    className="rounded-lg bg-primary-600 px-3 py-1 font-bold text-white disabled:opacity-40">سجّل</button>
                  <button type="button" onClick={() => setRegistering(null)} className="text-amber-700"><X size={14} /></button>
                </>) : <span>{interest && interest.level !== 'lost' ? `بيبان ${interest.label} — سجّله عشان ميضيعش.` : 'سجّله عشان يبقى ليه متابعة.'}</span>}
              </div>
            )}
            <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto bg-[#efeae2] px-4 py-3">
              {messages.map(message => (
                <div key={message.id} className={`flex ${message.fromMe ? 'justify-start' : 'justify-end'}`}>
                  <div className={`max-w-[75%] whitespace-pre-wrap break-words rounded-xl px-3 py-1.5 text-sm shadow-sm ${message.fromMe ? 'bg-[#d9fdd3]' : 'bg-white'}`}>
                    {message.body}
                    <div className="mt-0.5 flex items-center justify-end gap-1 text-left text-[10px] text-gray-400">
                      {timeOf(message.sentAt)}{message.fromMe && !message.sentBySystem ? ' · من الموبايل' : ''}
                      {message.fromMe && <Ticks status={message.status} />}
                    </div>
                  </div>
                </div>
              ))}
              <div ref={bottom} />
            </div>
            {showTemplates && (
              <div className="max-h-48 overflow-y-auto border-t border-gray-100 bg-gray-50 px-3 py-2">
                {!templates ? <Loader2 className="mx-auto animate-spin text-green-600" size={18} /> : (
                  <div className="flex flex-wrap gap-1.5">
                    {templates.map(template => (
                      <button key={template.id} type="button" onClick={() => insertTemplate(template)} title={fill(template.body)}
                        className="rounded-lg border border-gray-200 bg-white px-2.5 py-1 text-xs text-gray-700 hover:border-green-400 hover:text-green-700">
                        {template.title}
                      </button>
                    ))}
                    {draft.trim() && (
                      <button type="button" onClick={() => { void saveAsTemplate(); }}
                        className="flex items-center gap-1 rounded-lg border border-dashed border-green-400 px-2.5 py-1 text-xs text-green-700">
                        <BookmarkPlus size={12} /> احفظ الرسالة كقالب
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
            {active && <ScheduledList jid={active.jid} version={scheduledVersion} notify={notify} onChanged={() => setScheduledVersion(value => value + 1)} />}
            {attachment && (
              <div className="flex items-center gap-2 border-t border-gray-100 bg-gray-50 px-3 py-2 text-xs text-gray-700">
                <Paperclip size={14} className="shrink-0 text-gray-500" />
                <span className="min-w-0 flex-1 truncate font-semibold">{attachment.fileName}</span>
                <span className="shrink-0 text-gray-400">{Math.max(1, Math.round(attachment.size / 1024))} ك.ب</span>
                <button type="button" onClick={() => setAttachment(null)} aria-label="شيل المرفق" className="rounded-full p-1 text-gray-500 hover:bg-gray-200"><X size={14} /></button>
              </div>
            )}
            {showEmoji && (
              <div className="grid grid-cols-8 gap-1 border-t border-gray-100 bg-white px-3 py-2 text-xl" role="listbox" aria-label="الإيموجي">
                {EMOJIS.map(emoji => (
                  <button key={emoji} type="button" onClick={() => setDraft(current => current + emoji)} className="rounded-lg p-1 hover:bg-gray-100">{emoji}</button>
                ))}
              </div>
            )}
            <footer className="flex items-end gap-1.5 border-t border-gray-100 bg-[#f0f2f5] p-2.5">
              <input ref={fileInput} type="file" hidden accept={ATTACH_ACCEPT} onChange={e => { void pickFile(e.target.files?.[0] || null); e.target.value = ''; }} />
              <button type="button" onClick={() => setShowEmoji(value => !value)} title="إيموجي" aria-label="إيموجي" aria-expanded={showEmoji}
                className={`${COMPOSER_ICON} ${showEmoji ? 'bg-green-100 text-green-700' : 'text-gray-500 hover:bg-gray-200'}`}><Smile size={20} /></button>
              <button type="button" onClick={() => fileInput.current?.click()} disabled={disabled} title="إرفاق صورة أو ملف" aria-label="إرفاق صورة أو ملف"
                className={`${COMPOSER_ICON} text-gray-500 hover:bg-gray-200 disabled:opacity-40`}><Paperclip size={20} /></button>
              <button type="button" onClick={() => setShowTemplates(value => !value)} title="قوالب جاهزة" aria-label="قوالب جاهزة" aria-expanded={showTemplates}
                className={`${COMPOSER_ICON} ${showTemplates ? 'bg-green-100 text-green-700' : 'text-gray-500 hover:bg-gray-200'}`}><FileText size={20} /></button>
              {active && <SuggestReplyButton jid={active.jid} disabled={disabled} notify={notify} onReply={reply => setDraft(reply)} />}
              <textarea value={draft} onChange={e => setDraft(e.target.value)} rows={1} placeholder={disabled ? 'بيرجع يتصل…' : 'اكتب رسالة'}
                disabled={disabled}
                onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); } }}
                className="max-h-32 min-h-[40px] flex-1 resize-y rounded-2xl border border-transparent bg-white px-4 py-2 text-sm focus:border-green-400 focus:outline-none disabled:bg-gray-50" />
              <button type="button" onClick={() => setShowSchedule(true)} disabled={!draft.trim() || (!active && !toDialable(newPhone || ''))} title="جدولة الرسالة لوقت لاحق" aria-label="جدولة"
                className={`${COMPOSER_ICON} text-violet-600 hover:bg-violet-100 disabled:opacity-40`}><Clock size={20} /></button>
              <button type="button" onClick={send} disabled={disabled || sending || (!draft.trim() && !attachment) || (!active && !(newPhone || '').trim())} title="إرسال" aria-label="إرسال"
                className={`${COMPOSER_ICON} bg-green-600 text-white hover:bg-green-700 disabled:opacity-40`}>
                {sending ? <Loader2 className="animate-spin" size={20} /> : <Send size={20} className="rotate-180" />}
              </button>
            </footer>
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 bg-[#f0f2f5] text-sm text-gray-400"><MessageCircle size={40} className="text-gray-300" />اختار محادثة أو ابدأ واحدة جديدة</div>
        )}
      </section>
      {showSchedule && (active || toDialable(newPhone || '')) && (
        <ScheduleDialog jid={active ? active.jid : `${toDialable(newPhone || '')}@s.whatsapp.net`} text={draft} notify={notify}
          onClose={() => setShowSchedule(false)} onScheduled={() => { setDraft(''); setScheduledVersion(value => value + 1); }} />
      )}
      {showHandOver && active && <HandOverDialog jid={active.jid} leadId={active.leadId} notify={notify} onClose={() => setShowHandOver(false)} onDone={() => { void loadChats(); }} />}
      {showCampaign && <CampaignDialog jids={[...picked]} notify={notify} onClose={() => setShowCampaign(false)} onDone={() => { setScheduledVersion(value => value + 1); }} />}
    </div>
  );
}

function StatsPanel({ notify }: { notify: NotifyFn }) {
  const [data, setData] = useState<{ rows: StatRow[]; everyone: boolean } | null>(null);
  useEffect(() => {
    mysqlAdmin.adminGet<{ rows: StatRow[]; everyone: boolean }>(`${API}/stats`).then(setData, error => notify('error', errorText(error)));
  }, [notify]);
  if (!data) return <div className="flex justify-center py-6"><Loader2 className="animate-spin text-green-600" /></div>;
  return (
    <div className="overflow-x-auto rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
      <h3 className="mb-3 font-bold text-gray-800">الرسايل — آخر 7 أيام{data.everyone ? ' (كل الفريق)' : ''}</h3>
      {data.rows.length === 0 ? <p className="text-sm text-gray-400">مفيش رسايل في الفترة دي.</p> : (
        <table className="w-full text-sm">
          <thead><tr className="text-right text-xs text-gray-500">
            <th className="py-1">اليوم</th>{data.everyone && <th>الموظف</th>}
            <th>اتبعتت من السيستم</th><th>اتبعتت من الموبايل</th><th>وصلت</th>
          </tr></thead>
          <tbody>
            {data.rows.map(row => (
              <tr key={`${row.staffId}-${row.day}`} className="border-t border-gray-50">
                <td className="py-1.5">{row.day}</td>{data.everyone && <td>{row.staffName || row.staffId}</td>}
                <td className="font-bold text-green-700">{row.sentBySystem}</td><td>{row.sentFromPhone}</td><td>{row.received}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
