// «جرّب البوت»: a conversation with the bot as it is set on the screen — nothing is sent to anyone. A turn that hands over to the team says where the bot would stop.
import { Bot, Loader2, RotateCcw, Send, UserRound } from 'lucide-react';
import type { Turn } from './inboxBotModel';

type Props = { chat: Turn[]; botName: string; input: string; onInput: (value: string) => void; thinking: boolean; onAsk: () => void; onReset: () => void };

export function BotTestConsole({ chat, botName, input, onInput, thinking, onAsk, onReset }: Props) {
  return (
  <section className="flex h-[640px] flex-col rounded-2xl border border-gray-200 bg-white xl:sticky xl:top-4" aria-label="جرّب البوت">
    <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3">
      <div>
        <h3 className="text-sm font-extrabold text-gray-900">جرّب البوت</h3>
        <p className="text-[11px] text-gray-500">بالإعدادات اللي على الشاشة — مفيش حاجة بتتبعت لحد.</p>
      </div>
      <button type="button" onClick={onReset} title="محادثة جديدة" className="text-gray-400 hover:text-gray-700"><RotateCcw size={16} /></button>
    </div>
    <div className="min-h-0 flex-1 space-y-2 overflow-y-auto bg-[#efeae2] p-3">
      {chat.length === 0 && <p className="mt-10 text-center text-xs text-gray-500">اكتب كأنك عميل: «سعر دبلومة العلاج المعرفي كام؟»</p>}
      {chat.map((turn, i) => (
        <div key={i} className={`flex ${turn.role === 'user' ? 'justify-end' : 'justify-start'}`}>
          <div className={`max-w-[85%] whitespace-pre-wrap rounded-xl px-3 py-2 text-sm shadow-sm ${turn.role === 'user' ? 'bg-white' : 'bg-[#d9fdd3]'}`}>
            <span className="mb-0.5 flex items-center gap-1 text-[10px] text-gray-500">{turn.role === 'user' ? <><UserRound size={10} /> العميل</> : <><Bot size={10} /> {botName}</>}</span>
            {turn.content}
            {turn.handoff && <span className="mt-1 block rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">↪ هنا البوت هيقف ويحوّل للفريق</span>}
          </div>
        </div>
      ))}
      {thinking && <div className="flex justify-start"><span className="rounded-xl bg-white px-3 py-2"><Loader2 size={14} className="animate-spin text-gray-400" /></span></div>}
    </div>
    <div className="flex gap-2 border-t border-gray-100 p-3">
      <input value={input} onChange={e => onInput(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') onAsk(); }} placeholder="رسالة العميل…"
        className="min-w-0 flex-1 rounded-xl border border-gray-200 px-3 py-2 text-sm focus:outline-none" />
      <button type="button" onClick={onAsk} disabled={thinking || !input.trim()} className="grid h-10 w-10 place-items-center rounded-xl bg-fuchsia-600 text-white disabled:opacity-40"><Send size={16} className="rotate-180" /></button>
    </div>
  </section>
  );
}
