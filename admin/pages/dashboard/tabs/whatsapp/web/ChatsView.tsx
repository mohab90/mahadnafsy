import { useCallback, useEffect, useRef, useState } from 'react';
import { keepIfSame } from '../../../../../../shared/keepIfSame';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { MessageCircle } from 'lucide-react';
import { mysqlAdmin } from '../../../../../lib/mysqlapi';
import type { NotifyFn } from '../../../../../types';
import { useVisibleInterval } from '../../../../../../shared/useVisibleInterval';
import { useBranches } from '../../../../../hooks/useBranches';
import { useSiteData } from '../../../../../context/SiteDataContext';
import { hasPermission, type PermissionKey, type RoleKey } from '../../../../../constants/permissions';
import type { WaContext } from '../../../../../components/WhatsAppContextCard';
import { toDialable } from '../../../../../../shared/links/whatsappLink';
import type { WhatsAppOpenRequest } from '../../../../../lib/whatsappBubbleBus';
import { CampaignDialog, HandOverDialog, ScheduleDialog, ScheduledList } from '../../../../../components/WhatsAppChatTools';
import ChatListPanel from './ChatListPanel';
import ChatHeader from './ChatHeader';
import MessageThread from './MessageThread';
import ComposerBar from './ComposerBar';
import { useReplyTemplates } from './useReplyTemplates';
import { useWaAttachment } from './useWaAttachment';
import { API, errorText, type Chat, type Interest, type Message } from './waTypes';
import { chatsQuery, nothingToSend, sendBody } from './waRules';

type Props = { notify: NotifyFn; onSent: () => void; disabled: boolean; embedded: boolean; openTarget: WhatsAppOpenRequest | null };

/** The chats of a linked WhatsApp: the list on one side, the open chat (or a new one) on the other. */
export default function ChatsView({ notify, onSent, disabled, embedded, openTarget }: Props) {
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
  const { attachment, setAttachment, fileInput, pickFile } = useWaAttachment(notify);
  const { showTemplates, setShowTemplates, templates, fill, insertTemplate, saveAsTemplate } = useReplyTemplates(active, draft, setDraft, notify);
  const bottom = useRef<HTMLDivElement>(null);
  const lastCount = useRef(0);

  const loadChats = useCallback(async () => {
    try {
      const query = chatsQuery(search, filter);
      const { chats: rows } = await mysqlAdmin.adminGet<{ chats: Chat[] }>(`${API}/chats${query}`);
      setChats(current => keepIfSame(current, rows));
      setActive(current => (current ? keepIfSame(current, rows.find(row => row.jid === current.jid) || current) : current));
    } catch (error) { notify('error', errorText(error)); }
  }, [search, filter, notify]);

  // poll: the open chat asked again on the timer — the server then writes only what changed (unread, a new message's timeline and interest).
  const loadMessages = useCallback(async (jid: string, rematch = false, poll = false) => {
    try {
      const result = await mysqlAdmin.adminGet<{ messages: Message[]; interest?: Interest | null; leadId?: string | null; subscriberId?: string | null }>(
        `${API}/messages?jid=${encodeURIComponent(jid)}${rematch ? '&rematch=1' : ''}${poll ? '&poll=1' : ''}`);
      setMessages(current => keepIfSame(current, result.messages));
      if (result.interest !== undefined) setInterest(result.interest);
      // The number matched just now (or since): the header follows at once.
      if (result.leadId || result.subscriberId) {
        setActive(current => (current && current.jid === jid && !current.leadId && !current.subscriberId
          ? { ...current, leadId: result.leadId || null, subscriberId: result.subscriberId || null } : current));
      }
    } catch (error) { notify('error', errorText(error)); }
  }, [notify]);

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
  const activeJid = active?.jid || null;
  useEffect(() => { setInterest(null); setRegistering(null); if (activeJid) void loadMessages(activeJid); }, [activeJid, loadMessages]);
  // Every 4 seconds one small mark of the chats; the list and the open chat are asked again only when it moved (7 Dec 2026 review, P3), and every
  // 30 seconds anyway, for a delivery tick that moves no chat.
  const mark = useRef('');
  const refresh = useCallback(async () => {
    if (activeJid) await loadMessages(activeJid, false, true);
    await loadChats();
  }, [activeJid, loadChats, loadMessages]);
  useVisibleInterval(() => {
    void mysqlAdmin.adminGet<{ mark: string }>(`${API}/changes`).then(({ mark: next }) => {
      const moved = Boolean(mark.current) && next !== mark.current;
      mark.current = next;
      if (moved) void refresh();
    }, () => undefined);
  }, 4000);
  useVisibleInterval(() => { void refresh(); }, 30000);

  useEffect(() => {
    if (messages.length !== lastCount.current) bottom.current?.scrollIntoView({ block: 'end' });
    lastCount.current = messages.length;
  }, [messages]);

  const send = async () => {
    const text = draft.trim();
    if (nothingToSend(text, attachment) || sending) return;
    setSending(true);
    try {
      const body = sendBody(active, newPhone, text, attachment);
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
  const chatOpen = Boolean(active) || newPhone !== null;

  return (
    <div className={`grid grid-cols-1 overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-sm ${embedded ? 'min-h-0 flex-1 md:grid-cols-[300px_1fr]' : 'h-[calc(100vh-260px)] min-h-[480px] md:grid-cols-[320px_1fr]'}`}>
      <ChatListPanel
        chats={chats} active={active} newPhone={newPhone} search={search} onSearch={setSearch} filter={filter} onFilter={setFilter}
        picking={picking} picked={picked}
        onTogglePicking={() => { setPicking(value => !value); setPicked(new Set()); }}
        onPickAll={() => setPicked(current => (current.size === chats.length ? new Set() : new Set(chats.map(chat => chat.jid))))}
        onPickOne={jid => setPicked(current => { const next = new Set(current); if (next.has(jid)) next.delete(jid); else next.add(jid); return next; })}
        onOpenCampaign={() => setShowCampaign(true)}
        onNewChat={() => { setActive(null); setMessages([]); setNewPhone(''); }}
        onOpenChat={chat => { setNewPhone(null); setActive(chat); }}
      />

      <section className={`min-h-0 flex-col ${chatOpen ? 'flex' : 'hidden md:flex'}`}>
        {chatOpen ? (
          <>
            <ChatHeader
              active={active} newPhone={newPhone} setNewPhone={setNewPhone} interest={interest} context={context} setContext={setContext}
              registering={registering} setRegistering={setRegistering} canRegisterLead={canRegisterLead} branches={branches} notify={notify}
              onBack={() => { setActive(null); setNewPhone(null); }} onOpenProfile={openProfile}
              onHandOver={() => setShowHandOver(true)} onRegister={() => { void registerLead(); }}
            />
            <MessageThread messages={messages} bottom={bottom} />
            <ComposerBar
              active={active} disabled={disabled} sending={sending} draft={draft} setDraft={setDraft} newPhone={newPhone}
              canSchedule={Boolean(active || toDialable(newPhone || ''))}
              attachment={attachment} setAttachment={setAttachment} fileInput={fileInput} onPickFile={file => { void pickFile(file); }}
              showEmoji={showEmoji} setShowEmoji={setShowEmoji} showTemplates={showTemplates} setShowTemplates={setShowTemplates}
              templates={templates} fill={fill} onInsertTemplate={insertTemplate} onSaveTemplate={() => { void saveAsTemplate(); }}
              onSchedule={() => setShowSchedule(true)} onSend={() => { void send(); }} notify={notify}
              scheduled={active && <ScheduledList jid={active.jid} version={scheduledVersion} notify={notify} onChanged={() => setScheduledVersion(value => value + 1)} />}
            />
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
