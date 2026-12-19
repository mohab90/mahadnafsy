import { Megaphone, Plus, Search, UserRound } from 'lucide-react';
import Ticks from './Ticks';
import { FILTERS, INTEREST_LABEL, INTEREST_STYLE, chatTitle, timeOf, type Chat } from './waTypes';

type Props = {
  chats: Chat[];
  active: Chat | null;
  newPhone: string | null;
  search: string;
  onSearch: (value: string) => void;
  filter: string;
  onFilter: (key: string) => void;
  picking: boolean;
  picked: Set<string>;
  onTogglePicking: () => void;
  onPickAll: () => void;
  onPickOne: (jid: string) => void;
  onOpenCampaign: () => void;
  onNewChat: () => void;
  onOpenChat: (chat: Chat) => void;
};

/** The chat list: search, «محادثة جديدة», the campaign picker, the question filters and a row per chat. */
export default function ChatListPanel(props: Props) {
  const { chats, active, newPhone, search, onSearch, filter, onFilter, picking, picked, onTogglePicking, onPickAll, onPickOne, onOpenCampaign, onNewChat, onOpenChat } = props;
  return (
    <aside className={`flex min-h-0 flex-col border-l border-gray-100 ${active || newPhone !== null ? 'hidden md:flex' : 'flex'}`}>
      <div className="flex gap-2 border-b border-gray-100 p-3">
        <div className="relative flex-1">
          <Search size={15} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input autoComplete="off" value={search} onChange={e => onSearch(e.target.value)} placeholder="دوّر باسم أو رقم"
            className="w-full rounded-xl border border-gray-200 py-2 pl-3 pr-9 text-sm focus:border-green-400 focus:outline-none" />
        </div>
        <button type="button" title="محادثة جديدة" onClick={onNewChat}
          className="rounded-xl bg-green-600 px-3 text-white hover:bg-green-700"><Plus size={18} /></button>
        <button type="button" title="حملة — اختار محادثات وابعتلهم رسالة" aria-pressed={picking} onClick={onTogglePicking}
          className={`rounded-xl border px-2.5 ${picking ? 'border-green-600 bg-green-600 text-white' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}><Megaphone size={17} /></button>
      </div>
      {picking && (
        <div className="flex items-center gap-2 border-b border-green-100 bg-green-50 px-3 py-2 text-[11px] font-bold text-green-800">
          <button type="button" onClick={onPickAll} className="underline">{picked.size === chats.length && chats.length ? 'إلغاء الكل' : 'اختار كل المعروض'}</button>
          <span className="flex-1">{picked.size} مختارة</span>
          <button type="button" disabled={!picked.size} onClick={onOpenCampaign} className="flex items-center gap-1 rounded-lg bg-green-600 px-2.5 py-1 text-white disabled:opacity-40"><Megaphone size={12} /> حملة</button>
        </div>
      )}
      <div className="flex gap-1 overflow-x-auto border-b border-gray-100 px-2 py-2" role="tablist" aria-label="فلتر المحادثات">
        {FILTERS.map(item => (
          <button key={item.key || 'all'} type="button" role="tab" aria-selected={filter === item.key} onClick={() => onFilter(item.key)}
            className={`whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-bold transition ${filter === item.key ? 'bg-green-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>
            {item.label}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {chats.length === 0 && <p className="p-6 text-center text-sm text-gray-400">{filter ? 'مفيش محادثات بالفلتر ده.' : 'مفيش محادثات لسه — الرسايل الجديدة هتظهر هنا.'}</p>}
        {chats.map(chat => (
          <button key={chat.jid} type="button"
            onClick={() => (picking ? onPickOne(chat.jid) : onOpenChat(chat))}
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
  );
}
