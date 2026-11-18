// The status card of «واتساب الخاص بي»: connected, in error, saved and untested, or not linked; the number, the last error and the day's use of the limit.
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import type { MessagingChannel } from '../../../../../lib/mysqlapi';
import { STATUS_BOX, statusOf, usageTone, usedPercent } from './myChannelModel';

export function MyChannelStatus({ channel }: { channel: MessagingChannel | null }) {
  const status = statusOf(channel);
  const limit = channel?.daily_send_limit || 0;
  const used = channel ? channel.sent_today : 0;
  const pct = usedPercent(used, limit);
  return (
    <div className={`rounded-2xl border p-4 flex items-start gap-3 ${STATUS_BOX[status.tone]}`}>
      {status.tone === 'ok'
        ? <CheckCircle2 size={20} className="text-emerald-600 shrink-0 mt-0.5" />
        : <AlertTriangle size={20} className={`shrink-0 mt-0.5 ${status.tone === 'error' ? 'text-red-600' : 'text-amber-600'}`} />}
      <div className="min-w-0 flex-1">
        <p className="font-bold text-gray-800 text-sm">{status.title}</p>
        {channel?.display_number && <p className="text-xs text-gray-500 font-mono mt-0.5">+{channel.display_number}</p>}
        {channel?.last_error && <p className="text-xs text-red-700 mt-1">{channel.last_error}</p>}
        {channel && limit > 0 && (
          <div className="mt-2">
            <div className="flex justify-between text-[11px] text-gray-500 mb-1">
              <span>الحد اليومي</span>
              <span className="font-mono">{used} / {limit}</span>
            </div>
            <div className="h-1.5 bg-gray-200 rounded-full overflow-hidden">
              <div className={`h-full rounded-full ${usageTone(pct)}`} style={{ width: `${pct}%` }} />
            </div>
            {pct > 85 && (
              <p className="text-[11px] text-red-600 mt-1">قربت على الحد — الإرسال الزيادة هيتوقف لحد بكرة عشان الرقم ميتقفلش</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
