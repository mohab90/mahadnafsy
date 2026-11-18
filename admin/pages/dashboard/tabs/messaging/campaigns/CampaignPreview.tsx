// «معاينة قبل الإرسال»: who receives the campaign, who does not and why, how long it takes, and what the message looks like to the first few — the step
// before anything is sent. A blast cannot be recalled and a bad one costs the number its reputation, so the send button is here and nowhere else.
import { Eye, Loader2, Send, Users, Clock } from 'lucide-react';
import type { WhatsappCampaignPreview } from '../../../../../lib/mysqlapi';

type Props = { data: WhatsappCampaignPreview; busy: boolean; onClose: () => void; onSend: () => void };

export function CampaignPreview({ data, busy, onClose, onSend }: Props) {
  return (
    <div className="bg-white border-2 border-emerald-300 rounded-2xl p-5 space-y-4">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h3 className="font-bold text-gray-800 text-sm flex items-center gap-2">
          <Eye size={16} className="text-emerald-600" />معاينة قبل الإرسال
        </h3>
        <button onClick={onClose} className="text-xs text-gray-400 hover:text-gray-700">إغلاق</button>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="bg-emerald-50 rounded-xl p-3">
          <p className="text-[11px] text-emerald-700 flex items-center gap-1"><Users size={12} />هيستقبلوا</p>
          <p className="text-xl font-bold text-emerald-800 font-mono">{data.recipientCount}</p>
        </div>
        <div className="bg-gray-50 rounded-xl p-3">
          <p className="text-[11px] text-gray-500">مستبعدين</p>
          <p className="text-xl font-bold text-gray-700 font-mono">{data.skippedCount}</p>
        </div>
        <div className="bg-blue-50 rounded-xl p-3">
          <p className="text-[11px] text-blue-700 flex items-center gap-1"><Clock size={12} />المدة</p>
          <p className="text-xl font-bold text-blue-800 font-mono">~{data.estimatedMinutes} د</p>
        </div>
        {data.capReached && (
          <div className="bg-amber-50 rounded-xl p-3">
            <p className="text-[11px] text-amber-700">العدد تقريبي</p>
            <p className="text-xs font-bold text-amber-800 mt-1">قبل شيل المكرر واللي لغوا الاشتراك — هتتبعت للكل على دفعات</p>
          </div>
        )}
      </div>

      {data.samples.length > 0 && (
        <div>
          <p className="text-xs font-bold text-gray-600 mb-2">أمثلة على الرسالة كما ستصل:</p>
          <div className="space-y-2">
            {data.samples.map((sample, i) => (
              <div key={i} className="bg-emerald-50 border border-emerald-100 rounded-xl p-3">
                <p className="text-[11px] text-emerald-700 font-mono mb-1">+{sample.phone} · {sample.name || '—'}</p>
                <p className="text-sm text-gray-800 whitespace-pre-wrap">{sample.message}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {data.skipReasons.length > 0 && (
        <div>
          <p className="text-xs font-bold text-gray-600 mb-2">ليه استبعدنا ناس:</p>
          <div className="max-h-40 overflow-y-auto space-y-1">
            {data.skipReasons.map((row, i) => (
              <div key={i} className="flex items-center justify-between gap-2 text-xs bg-gray-50 rounded-lg px-3 py-1.5">
                <span className="text-gray-600 truncate">{row.name || row.phone}</span>
                <span className="text-gray-400 shrink-0">{row.reason}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="flex justify-end">
        <button
          onClick={onSend}
          disabled={busy || data.recipientCount === 0}
          className="flex items-center gap-2 px-5 py-2.5 bg-emerald-600 text-white rounded-xl text-sm font-bold hover:bg-emerald-700 transition disabled:opacity-50"
        >
          {busy ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
          أرسل لـ {data.recipientCount} شخص
        </button>
      </div>
    </div>
  );
}
