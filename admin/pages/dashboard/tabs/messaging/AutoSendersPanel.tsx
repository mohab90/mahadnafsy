import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Clock, Loader2, Plus, RefreshCw, Save, Send, XCircle } from 'lucide-react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { useSiteData } from '../../../../context/SiteDataContext';
import { cairoDateTime } from '../../../../../shared/cairoDate';
import { phoneShown } from '../../../../../shared/phoneDisplay';
import { explain } from './health/healthModel';
import { AutoMessageCard } from './autoSenders/AutoMessageCard';
import { NumberCard } from './autoSenders/NumberCard';
import {
  LOG_KIND, MAX_MESSAGES, duplicateMessage, newMessage, problemWith,
  type AutoMessage, type Catalog, type Channel, type SenderChoice, type Senders,
} from './autoSenders/autoMessagesModel';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;
type LogRow = { id: string; status: string; recipient: string; last_error: string | null; created_at: string; sent_at: string | null; client_name: string | null; client_code: string | null; branch: string | null; channel_id: string | null; ref_type: string };
type State = {
  senders: Senders; triggers: Catalog; samples: Record<string, string | number>; channels: Channel[];
  log: { rows: LogRow[]; totals: { sent: number; failed: number; waiting: number } };
};

const STATUS: Record<string, { label: string; cls: string }> = {
  sent: { label: 'اتبعتت', cls: 'bg-emerald-50 text-emerald-700' },
  pending: { label: 'مستنية دورها', cls: 'bg-amber-50 text-amber-700' },
  processing: { label: 'بتتبعت', cls: 'bg-amber-50 text-amber-700' },
  failed: { label: 'فشلت — هتتعاد', cls: 'bg-rose-50 text-rose-700' },
  dead: { label: 'فشلت نهائياً', cls: 'bg-rose-100 text-rose-800' },
};
// The provider's own words stay in the hover; the screen says it in Arabic.
const reasonOf = (error: string) => { const said = explain(error); return said === error ? 'المزود رفض الرسالة' : said; };

/**
 * «الإرسال التلقائي»: the two company numbers (customer service's and Dokki's) and how each is doing, the automatic messages — a list, each with the event that
 * triggers it, whom it is for, the number it goes from and one or more templates — and what the last ones did. The list is saved as a whole.
 */
export function AutoSendersPanel({ notify, onOpenChannels }: { notify: NotifyFn; onOpenChannels?: () => void }) {
  const { isAdmin } = useSiteData();
  const [state, setState] = useState<State | null>(null);
  const [draft, setDraft] = useState<Senders | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const next = await mysqlAdmin.adminGet<State>('/admin/messaging/senders');
      setState(next);
      setDraft(next.senders);
    } catch (error) { notify('error', error instanceof Error ? error.message : 'تعذّر تحميل الإعدادات'); }
  }, [notify]);
  useEffect(() => { void load(); }, [load]);

  if (!state || !draft) return <div className="flex justify-center py-10 text-gray-400"><Loader2 className="animate-spin" /></div>;
  const dirty = JSON.stringify(draft) !== JSON.stringify(state.senders);
  const channelName = (id: string | null) => {
    const found = state.channels.find(channel => channel.id === id);
    return found ? `${found.label}${found.number ? ` (${found.number})` : ''}` : 'الرقم الافتراضي';
  };
  const numberName = (sender: SenderChoice) => (sender === 'dokki' ? `رقم الدقي — ${channelName(draft.dokkiChannelId)}` : sender === 'customerService' ? `رقم خدمة العملاء — ${channelName(draft.customerServiceChannelId)}` : 'رقم فرع العميل');
  const setMessages = (messages: AutoMessage[]) => setDraft({ ...draft, messages });
  const change = (next: AutoMessage) => setMessages(draft.messages.map(message => (message.id === next.id ? next : message)));

  const add = () => {
    if (!adding || draft.messages.length >= MAX_MESSAGES) return;
    const created = newMessage(adding, state.triggers);
    setMessages([...draft.messages, created]);
    setOpen(created.id);
    setAdding('');
  };
  const duplicate = (message: AutoMessage) => {
    const copy = duplicateMessage(message);
    setMessages([...draft.messages, copy]);
    setOpen(copy.id);
  };

  const save = async () => {
    const problem = problemWith(draft, state.triggers);
    if (problem) { notify('error', problem); return; }
    setBusy(true);
    try {
      await mysqlAdmin.adminPut('/admin/messaging/senders', draft);
      notify('success', 'الإعدادات اتحفظت');
      await load();
    } catch (error) { notify('error', error instanceof Error ? error.message : 'تعذّر الحفظ'); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-4" dir="rtl">
      <div className="rounded-2xl bg-gradient-to-l from-emerald-600 to-teal-600 p-5 text-white">
        <h2 className="flex items-center gap-2 text-xl font-bold"><Send size={20} /> الإرسال التلقائي</h2>
        <p className="mt-1 text-sm text-emerald-50">رقم خدمة العملاء ورقم الدقي، والرسايل اللي بتتبعت لوحدها — كل رسالة ليها حدث يشغّلها ورقم تتبعت منه وقالب أو أكتر. والحملات الجماعية بتتبعت من نفس الرقمين.</p>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <NumberCard title="رقم خدمة العملاء" hint="بيبعت لكل العملاء ما عدا الدقي (الأونلاين والباقي)، وإشعارات اللايفات، وهو الأساسي للحملات."
          value={draft.customerServiceChannelId} channels={state.channels} canEdit={isAdmin} onPick={id => setDraft({ ...draft, customerServiceChannelId: id })} onAdd={() => onOpenChannels?.()} />
        <NumberCard title="رقم الدقي" hint="بيبعت لعملاء فرع الدقي بس، وهو الأساسي لحملات الدقي."
          value={draft.dokkiChannelId} channels={state.channels} canEdit={isAdmin} onPick={id => setDraft({ ...draft, dokkiChannelId: id })} onAdd={() => onOpenChannels?.()} />
      </div>

      <div className="space-y-3 rounded-2xl border border-gray-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-bold text-gray-800">الرسايل التلقائية</p>
          {isAdmin && (
            <div className="flex flex-wrap items-center gap-2">
              <select value={adding} onChange={event => setAdding(event.target.value)} aria-label="نوع الرسالة الجديدة" className="rounded-lg border border-gray-200 px-2 py-1.5 text-sm">
                <option value="">رسالة جديدة لـ…</option>
                {Object.entries(state.triggers).map(([key, info]) => <option key={key} value={key}>{info.label}</option>)}
              </select>
              <button type="button" disabled={!adding} onClick={add} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-40"><Plus size={14} /> إضافة</button>
            </div>
          )}
        </div>
        <p className="text-xs text-gray-500">
          مرة واحدة لكل حدث، ومش بتتبعت لرقم كتب «ستوب». لو فيه أكتر من رسالة لنفس الحدث بتشتغل اللي مخصصة لفرع العميل (الدقي أو الأونلاين) قبل «كل العملاء»، وبعدها الأولى في القايمة. وحدث مالوش رسالة هنا بيتبعت بالنص القديم بتاعه. ولازم نوع «الدفع» و«التذكيرات» يكونوا مفتوحين في «صحة الرسايل».
        </p>
        {draft.messages.map(message => (
          <AutoMessageCard key={message.id} message={message} catalog={state.triggers} samples={state.samples} open={open === message.id} canEdit={isAdmin} numberName={numberName}
            onToggleOpen={() => setOpen(open === message.id ? null : message.id)} onChange={change} onDuplicate={() => duplicate(message)}
            onRemove={() => { setMessages(draft.messages.filter(item => item.id !== message.id)); setOpen(null); }} />
        ))}
        {isAdmin ? (
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" disabled={busy || !dirty} onClick={() => void save()}
              className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50">
              {busy ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} حفظ
            </button>
            {dirty && <span className="text-xs font-bold text-amber-700">فيه تغييرات لسه ما اتحفظتش.</span>}
          </div>
        ) : <p className="text-xs font-bold text-amber-700">التغيير للإدارة بس.</p>}
      </div>

      <div className="rounded-2xl border border-gray-200 bg-white p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <p className="font-bold text-gray-800">آخر الرسايل التلقائية</p>
          <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-1 text-emerald-700"><CheckCircle2 size={12} /> اتبعتت {state.log.totals.sent}</span>
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-1 text-amber-700"><Clock size={12} /> مستنية {state.log.totals.waiting}</span>
            <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-1 text-rose-700"><XCircle size={12} /> فشلت {state.log.totals.failed}</span>
            <button type="button" onClick={() => void load()} className="inline-flex items-center gap-1 rounded-lg border border-gray-200 px-2 py-1 text-gray-600 hover:bg-gray-50"><RefreshCw size={12} /> تحديث</button>
          </div>
        </div>
        {state.log.rows.length === 0 ? (
          <p className="py-6 text-center text-sm text-gray-400">لسه مفيش رسايل تلقائية.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-gray-50 text-gray-500">
                <tr>
                  <th className="px-2 py-1.5 text-right">النوع</th>
                  <th className="px-2 py-1.5 text-right">العميل</th>
                  <th className="px-2 py-1.5 text-right">الرقم</th>
                  <th className="px-2 py-1.5 text-right">من رقم</th>
                  <th className="px-2 py-1.5 text-right">الحالة</th>
                  <th className="px-2 py-1.5 text-right">الوقت</th>
                </tr>
              </thead>
              <tbody>
                {state.log.rows.map(row => (
                  <tr key={row.id} className="border-t border-gray-100">
                    <td className="whitespace-nowrap px-2 py-1.5 text-gray-600">{LOG_KIND[row.ref_type] || 'رسالة'}</td>
                    <td className="px-2 py-1.5 font-bold text-gray-800">{row.client_name || '—'} <span className="font-normal text-gray-400">{row.client_code || ''}</span></td>
                    <td className="px-2 py-1.5" dir="ltr">{phoneShown(row.recipient)}</td>
                    <td className="px-2 py-1.5 text-gray-600">{channelName(row.channel_id)}</td>
                    <td className="px-2 py-1.5">
                      <span className={`rounded-full px-2 py-0.5 font-bold ${STATUS[row.status]?.cls || 'bg-gray-100 text-gray-600'}`}>{STATUS[row.status]?.label || 'غير معروفة'}</span>
                      {row.last_error && row.status !== 'sent' && <span title={row.last_error} className="mr-1 text-[10px] text-rose-600">{reasonOf(row.last_error)}</span>}
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-gray-500">{cairoDateTime(row.sent_at || row.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
