// One of the two company numbers («رقم خدمة العملاء» / «رقم الدقي»): the choice among the company's connected WhatsApp numbers, and how it is doing — connected or
// not, its last send, and what failed this week. Only a company number is offered (the server refuses any other); a new one is added from «قنوات المراسلة».
import { AlertTriangle, CheckCircle2, Plus } from 'lucide-react';
import { cairoDateTime } from '../../../../../../shared/cairoDate';
import { explain } from '../health/healthModel';
import { channelReady, type Channel } from './autoMessagesModel';

type Props = {
  title: string; hint: string; value: string | null; channels: Channel[]; canEdit: boolean;
  onPick: (id: string | null) => void; onAdd: () => void;
};

export function NumberCard({ title, hint, value, channels, canEdit, onPick, onAdd }: Props) {
  const chosen = channels.find(channel => channel.id === value);
  const ready = channelReady(chosen);
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-3">
      <span className="block text-sm font-bold text-gray-800">{title}</span>
      <span className="mb-2 block text-xs text-gray-500">{hint}</span>
      <select disabled={!canEdit} value={value || ''} onChange={event => onPick(event.target.value || null)} aria-label={title}
        className="w-full rounded-lg border border-gray-200 px-2 py-1.5 text-sm">
        <option value="">الرقم الافتراضي للشركة</option>
        {channels.map(channel => (
          <option key={channel.id} value={channel.id}>{channel.label}{channel.number ? ` — ${channel.number}` : ''}{!channelReady(channel) ? ' (مش متصل)' : ''}</option>
        ))}
      </select>
      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
        {!chosen ? (
          <span className="rounded-full bg-gray-100 px-2 py-0.5 text-gray-600">بيبعت من الرقم الافتراضي للشركة</span>
        ) : ready ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700"><CheckCircle2 size={11} /> متصل</span>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-rose-700"><AlertTriangle size={11} /> مش متصل — الرسايل مش هتوصل</span>
        )}
        {chosen && <span className="rounded-full bg-gray-100 px-2 py-0.5 text-gray-600">آخر إرسال: {chosen.lastSent ? cairoDateTime(chosen.lastSent) : 'لسه'}</span>}
        {chosen && <span className="rounded-full bg-gray-100 px-2 py-0.5 text-gray-600">اتبعتت الأسبوع ده: {chosen.sentWeek}</span>}
        {chosen && chosen.failedWeek > 0 && <span className="rounded-full bg-rose-50 px-2 py-0.5 text-rose-700">فشلت: {chosen.failedWeek}</span>}
      </div>
      {chosen && !ready && chosen.lastError && <p className="mt-1 text-[11px] text-rose-600" title={chosen.lastError}>{explain(chosen.lastError) === chosen.lastError ? 'الرقم مش متصل' : explain(chosen.lastError)}</p>}
      <button type="button" onClick={onAdd} className="mt-2 inline-flex items-center gap-1 text-xs font-bold text-emerald-700 hover:underline"><Plus size={12} /> إضافة رقم جديد من «قنوات المراسلة»</button>
    </div>
  );
}
