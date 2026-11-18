// One channel of «رسايل العملاء»: whether it is working (nothing died, or something was sent), the last 24 hours, the top errors in words, and the re-send of the
// dead messages once their cause is fixed.
import { Loader2, Mail, MessageCircle, RotateCw } from 'lucide-react';
import { cairoDateTime } from '../../../../../../shared/cairoDate';
import { explain } from './healthModel';

export type Summary = {
  byChannel: Array<{ channel: string; status: string; count: number; last_sent: string | null }>;
  topErrors: Array<{ error: string; channel: string; count: number }>;
  last24h: Array<{ channel: string; died: number; sent: number }>;
};

type Props = { channel: 'whatsapp' | 'email'; summary: Summary | null; canSwitch: boolean; busy: string; onRequeue: (channel: 'whatsapp' | 'email') => void };

export function ChannelHealthCard({ channel, summary, canSwitch, busy, onRequeue }: Props) {
  const rows = (summary?.byChannel || []).filter(row => row.channel === channel);
  const lastSent = rows.map(row => row.last_sent).filter(Boolean).sort().pop() || null;
  const day = (summary?.last24h || []).find(row => row.channel === channel);
  const sent = Number(day?.sent) || 0;
  const died = Number(day?.died) || 0;
  const healthy = died === 0 || sent > 0;
  const errors = (summary?.topErrors || []).filter(row => row.channel === channel).slice(0, 4);
  const Icon = channel === 'email' ? Mail : MessageCircle;
  return (
    <div className="rounded-2xl border border-gray-200 bg-white p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-extrabold text-gray-800"><Icon size={16} /> {channel === 'email' ? 'الإيميل' : 'الواتساب'}</h3>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${healthy ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}`}>
          {healthy ? 'شغال' : 'بيفشل'}
        </span>
      </div>
      <p className="text-xs text-gray-500">
        آخر 24 ساعة: <b className="text-emerald-700">{sent}</b> اتبعتت · <b className="text-red-600">{died}</b> فشلت
        {lastSent && <> · آخر رسالة وصلت {cairoDateTime(lastSent)}</>}
      </p>
      {errors.length > 0 && (
        <ul className="space-y-1.5">
          {errors.map(row => (
            <li key={row.error} className="rounded-xl bg-gray-50 px-3 py-2 text-xs">
              <b className="text-gray-800">{Number(row.count).toLocaleString('ar-EG-u-nu-latn')} رسالة</b> — <span className="text-gray-700">{explain(row.error)}</span>
            </li>
          ))}
        </ul>
      )}
      {canSwitch && (
        <button disabled={!!busy} onClick={() => onRequeue(channel)}
          className="flex items-center gap-1.5 rounded-xl border border-gray-200 px-3 py-1.5 text-xs font-bold text-gray-700 hover:bg-gray-50 disabled:opacity-50">
          {busy === `requeue:${channel}` ? <Loader2 size={12} className="animate-spin" /> : <RotateCw size={12} />} ابعت المتعطل من آخر 3 أيام
        </button>
      )}
    </div>
  );
}
