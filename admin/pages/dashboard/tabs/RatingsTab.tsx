import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search } from 'lucide-react';
import { useSiteData } from '../../../context/SiteDataContext';
import { ClientsAtRiskPanel } from './ClientsAtRiskPanel';
import { RatingsSummary } from './ratings/RatingsSummary';
import { RatingsTable } from './ratings/RatingsTable';
import { filterOptions, filterRatings, summarize } from './ratings/ratingsRules';
import { useClientRatings } from './ratings/useClientRatings';

// «صفحه اسمها التقييمات لخدمه العملاء وللادارة ولفرع الدقي ايضا» (8 Oct 2026):
// every rating a housed client gave their round — the four scores, the note,
// who wrote it down — with the averages by question and by lecturer.
type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

export default function RatingsTab({ notify }: { notify: NotifyFn }) {
  const navigate = useNavigate();
  const { isAdmin } = useSiteData();
  const { rows, loading, from, setFrom, to, setTo, load, remove } = useClientRatings(notify);
  const [query, setQuery] = useState('');
  const [mood, setMood] = useState('');
  const [round, setRound] = useState('');
  const [lecturer, setLecturer] = useState('');

  const shown = useMemo(() => filterRatings(rows, { query, mood, round, lecturer }), [rows, query, mood, round, lecturer]);
  const summary = useMemo(() => summarize(shown), [shown]);
  const options = useMemo(() => filterOptions(rows), [rows]);
  const selectCls = 'rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-bold text-slate-700';

  return (
    <div className="space-y-4" dir="rtl">
      <RatingsSummary summary={summary} shownCount={shown.length} loaded={rows.length} loading={loading}
        mood={mood} setMood={setMood} lecturer={lecturer} setLecturer={setLecturer} onReload={() => void load()} />
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input autoComplete="off" value={query} onChange={event => setQuery(event.target.value)} placeholder="ابحث بالاسم أو التليفون أو الملاحظة"
            className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pr-9 pl-3 text-xs outline-none focus:ring-2 focus:ring-indigo-200" />
        </div>
        <select value={mood} onChange={event => setMood(event.target.value)} className={selectCls} aria-label="الرضا">
          <option value="">كل درجات الرضا</option>
          {summary.moods.map(item => <option key={item.label} value={item.label}>{item.label}</option>)}
        </select>
        <select value={round} onChange={event => setRound(event.target.value)} className={selectCls} aria-label="الروند">
          <option value="">كل الروندات</option>
          {options.rounds.map(code => <option key={code} value={code}>روند {code}</option>)}
        </select>
        <select value={lecturer} onChange={event => setLecturer(event.target.value)} className={selectCls} aria-label="المحاضر">
          <option value="">كل المحاضرين</option>
          {options.lecturers.map(name => <option key={name} value={name}>{name}</option>)}
        </select>
        <input type="date" value={from} onChange={event => setFrom(event.target.value)} className={selectCls} aria-label="من" />
        <input type="date" value={to} onChange={event => setTo(event.target.value)} className={selectCls} aria-label="إلى" />
      </div>

      {shown.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-white py-14 text-center text-sm text-slate-400">
          {loading ? 'جاري التحميل…' : 'مفيش تقييمات لسه — بتتسجل من زرار «تقييم» جنب العميل جوه الروند في جدول الدقي.'}
        </div>
      ) : (
        <RatingsTable rows={shown} canDelete={isAdmin} onOpenClient={row => navigate(`/client/${row.clientCode || row.subscriberId}`)} onRemove={row => void remove(row)} />
      )}

      {/* The ratings first, then the clients the ratings and the payments say are slipping away: the page opened on «عملاء في خطر» and read as another page (6 Dec 2026, U4). */}
      <ClientsAtRiskPanel />
    </div>
  );
}
