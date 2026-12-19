import { Users, UserCheck, UserPlus } from 'lucide-react';
import { CountFigure } from '../../../../components/shared/CountFigure';

interface Stats {
  total: number; subscribers: number; online: number; daqqi: number; leads: number; registrations: number;
  leftOut: { hidden: number; archived: number; merged: number; converted: number };
  seen?: { subscribers: boolean; leads: boolean; registrations: boolean };
}

/** The green banner of «قاعدة العملاء»: the server's numbers, and what they leave out. */
/** `loading`: no summary yet — the counters read «…», never 0. */
export function ClientDbHeader({ stats, loading = false, summaryFailed, onRetry }: { stats: Stats; loading?: boolean; summaryFailed: boolean; onRetry: () => void }) {
  return (
    <div className="bg-gradient-to-r from-emerald-600 to-teal-600 rounded-2xl p-5 text-white">
      <h2 className="text-xl font-extrabold flex items-center gap-2">
        <Users size={22} /> قاعدة العملاء الموحدة
      </h2>
      <p className="text-emerald-100 text-xs mt-1">جميع المشتركين والعملاء المحتملين في مكان واحد</p>
      <div className="flex gap-3 mt-3 flex-wrap">
        {[
          { label: 'الإجمالي', value: stats.total, icon: Users },
          { label: 'مشتركون', value: stats.subscribers, icon: UserCheck },
          { label: 'أونلاين', value: stats.online },
          { label: 'الدقي', value: stats.daqqi },
          // A count outside this account's reach is not drawn (the server says which it counted): «محتملون 0» read as «no leads».
          ...(stats.seen?.leads === false ? [] : [{ label: 'محتملون', value: stats.leads, icon: UserPlus }]),
          ...(stats.seen?.registrations === false ? [] : [{ label: 'تسجيلات الموقع', value: stats.registrations }]),
        ].map(({ label, value }) => (
          <div key={label} className="bg-white/20 rounded-xl px-3 py-1.5 text-center">
            <p className="text-lg font-black">{loading && summaryFailed ? '—' : <CountFigure value={value} loading={loading} />}</p>
            <p className="text-xs opacity-90">{label}</p>
          </div>
        ))}
      </div>
      {summaryFailed && (
        <p className="mt-2 text-xs text-amber-100">
          تعذر تحميل الأرقام — الأرقام اللي فوق مش محدّثة.{' '}
          <button type="button" onClick={onRetry} className="font-bold underline">إعادة المحاولة</button>
        </p>
      )}
      {!summaryFailed && !loading && (stats.leftOut.hidden + stats.leftOut.archived + stats.leftOut.merged + stats.leftOut.converted) > 0 && (
        <p className="mt-2 text-[11px] text-emerald-100">
          مش محسوب في الإجمالي (موجود في «المحتملين» الأصلي): {stats.leftOut.hidden.toLocaleString('ar-EG-u-nu-latn')} مخفي · {stats.leftOut.archived.toLocaleString('ar-EG-u-nu-latn')} مؤرشف · {stats.leftOut.merged.toLocaleString('ar-EG-u-nu-latn')} اندمج في غيره · {stats.leftOut.converted.toLocaleString('ar-EG-u-nu-latn')} بقى مشترك
        </p>
      )}
    </div>
  );
}
