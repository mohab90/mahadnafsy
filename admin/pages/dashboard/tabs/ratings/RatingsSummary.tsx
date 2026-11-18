import { RefreshCw, Star } from 'lucide-react';
import { satisfactionOf } from '../../../../lib/clientRatings';
import { MOOD_CLS, RATINGS_SERVER_CAP, scoreCls, type summarize } from './ratingsRules';

/** The card over the list: the overall mean, the mean of each question, the three moods (a click picks one) and the lecturers (a click picks one). */
export function RatingsSummary({ summary, shownCount, loaded, loading, mood, setMood, lecturer, setLecturer, onReload }: {
  summary: ReturnType<typeof summarize>; shownCount: number; loaded: number; loading: boolean;
  mood: string; setMood: (value: string) => void; lecturer: string; setLecturer: (value: string) => void; onReload: () => void;
}) {
  const overall = satisfactionOf(summary.average);
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-extrabold text-slate-900"><Star size={20} className="text-yellow-500" /> التقييمات</h2>
          <p className="mt-0.5 text-xs text-slate-500">تقييم العملاء المتسكنين في الروندات: المحاضر، المادة العلمية، توصيل المعلومة، ومسئولين الفرع — من 1 لـ 10.</p>
        </div>
        <button onClick={onReload} disabled={loading} className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-600 disabled:opacity-50">
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> تحديث
        </button>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 lg:grid-cols-9">
        <div className={`rounded-xl border px-3 py-2 lg:col-span-2 ${shownCount ? overall.cls : 'border-slate-200 bg-slate-50 text-slate-600'}`}>
          <p className="text-[11px] font-bold">المتوسط العام ({shownCount} تقييم)</p>
          {/* The server sends the newest 2,000 of the period: past that the averages are of those, and the period says so. */}
          {loaded >= RATINGS_SERVER_CAP && <p className="text-[10px] font-bold text-amber-700">أحدث 2,000 تقييم بس — ضيّق الفترة عشان المتوسط يبقى للفترة كلها</p>}
          <p className="text-2xl font-black">{shownCount ? `${overall.emoji} ${summary.average}` : '—'}</p>
        </div>
        {summary.byQuestion.map(item => (
          <div key={item.label} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
            <p className="text-[11px] font-bold text-slate-500">{item.label}</p>
            <p className={`text-xl font-black ${scoreCls(item.value)}`}>{shownCount ? item.value : '—'}</p>
          </div>
        ))}
        {summary.moods.map(item => (
          <button key={item.label} type="button" onClick={() => setMood(mood === item.label ? '' : item.label)}
            className={`rounded-xl border px-3 py-2 text-right ${MOOD_CLS[item.label]} ${mood === item.label ? 'ring-2 ring-indigo-300' : ''}`}>
            <p className="text-[11px] font-bold">{item.label}</p>
            <p className="text-xl font-black">{item.count}</p>
          </button>
        ))}
      </div>
      {summary.lecturers.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          <span className="text-[11px] font-bold text-slate-400">المحاضرين:</span>
          {summary.lecturers.map(item => (
            <button key={item.name} type="button" onClick={() => setLecturer(lecturer === item.name ? '' : item.name)}
              className={`rounded-full border px-2 py-0.5 text-[11px] font-bold ${lecturer === item.name ? 'border-indigo-300 bg-indigo-50 text-indigo-700' : 'border-slate-200 bg-white text-slate-600'}`}>
              {item.name} · <span className={scoreCls(item.value)}>{item.value}</span> <span className="text-slate-400">({item.count})</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
