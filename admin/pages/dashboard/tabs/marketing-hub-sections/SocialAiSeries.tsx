// «مساعد النشر» (3 Dec 2026, the owner: «مساعد ذكاء اصطناعي … يكتب محتوى يعمل نشر من نفسه في اوقات معينه ,, يكتب سلسلة من المنشورات علي الصفحه»).
// The AI writes a series from the institute's real courses (POST /api/admin/social-posts/ai-series, api/lib/socialSeries.js); each draft can be edited, given a
// picture or dropped, and «جدولة الكل» schedules them one after another at the hours chosen — lib/socialPublisher.js publishes each at its hour by itself.
import { useState } from 'react';
import { CalendarClock, Loader2, Sparkles, Trash2 } from 'lucide-react';
import { cairoDateTime, cairoDateTimeInput, cairoInputToUtc } from '../../../../../shared/cairoDate';
import { confirmDialog } from '../../../../../shared/ui/confirmDialog';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { uploadImage } from '../../../../lib/uploadImage';

type Notify = (type: 'success' | 'error' | 'info', text: string) => void;
type Target = 'facebook' | 'instagram';
type Written = { title: string; message: string; imageUrl: string | null };

const errorText = (error: unknown) => (error instanceof Error ? error.message : 'حصل خطأ');
const IDEAS = ['سلسلة توعوية عن القلق والتوتر وإزاي دراسة علم النفس بتساعد', 'تعريف بكورسات المعهد وأسعارها ودعوة للحجز', 'أسبوع عن الإرشاد الأسري وتربية الأطفال', 'قصص نجاح ونصايح لدارسي علم النفس'];

/** The hour of the n-th post: the first at `start`, then every `everyHours`. */
export function seriesHours(start: string, everyHours: number, count: number): string[] {
  const first = new Date(cairoInputToUtc(start)).getTime();
  return Array.from({ length: count }, (_, index) => new Date(first + index * everyHours * 3_600_000).toISOString());
}

export function SocialAiSeries({ notify, onScheduled }: { notify: Notify; onScheduled: () => void }) {
  const [brief, setBrief] = useState('');
  const [count, setCount] = useState(5);
  const [start, setStart] = useState(() => cairoDateTimeInput(new Date(Date.now() + 3_600_000)));
  const [everyHours, setEveryHours] = useState(24);
  const [targets, setTargets] = useState<Target[]>(['facebook']);
  const [posts, setPosts] = useState<Written[]>([]);
  const [busy, setBusy] = useState<'' | 'write' | 'schedule' | number>('');

  const hours = seriesHours(start, everyHours, posts.length);
  const needsPicture = targets.includes('instagram');
  const ready = posts.length > 0 && targets.length > 0 && posts.every(post => post.message.trim() && (!needsPicture || post.imageUrl));
  const change = (index: number, patch: Partial<Written>) => setPosts(current => current.map((post, at) => (at === index ? { ...post, ...patch } : post)));

  // Five a call (api/lib/socialSeries.js MAX_POSTS), each told the titles already written; what came before a failed batch is kept.
  const [progress, setProgress] = useState('');
  const write = async () => {
    setBusy('write');
    const parts = Math.ceil(count / 5);
    const collected: Written[] = [];
    try {
      for (let index = 1; index <= parts; index += 1) {
        setProgress(parts > 1 ? `الجزء ${index} من ${parts}` : '');
        const answer = await mysqlAdmin.adminPost<{ posts: { title: string; message: string }[] }>('/admin/social-posts/ai-series', {
          brief, count: Math.min(5, count - collected.length), written: collected.map(post => post.title), part: { index, of: parts },
        });
        collected.push(...answer.posts.map(post => ({ ...post, imageUrl: null })));
        setPosts([...collected]);
      }
      notify('success', `اتكتب ${collected.length} منشور — راجعهم وعدّل اللي محتاج قبل الجدولة`);
    } catch (error) {
      notify('error', collected.length ? `اتكتب ${collected.length} منشور بس: ${errorText(error)}` : errorText(error));
    } finally { setBusy(''); setProgress(''); }
  };
  const picture = async (index: number, file?: File) => {
    if (!file) return;
    setBusy(index);
    try { change(index, { imageUrl: await uploadImage(file, 'cover') }); } catch (error) { notify('error', errorText(error)); } finally { setBusy(''); }
  };
  const scheduleAll = async () => {
    if (new Date(hours[0]).getTime() < Date.now()) { notify('error', 'ميعاد أول منشور عدّى — اختار ميعاد جاي'); return; }
    if (!await confirmDialog(`هيتجدول ${posts.length} منشور على ${targets.map(target => (target === 'facebook' ? 'فيسبوك' : 'انستجرام')).join(' و')}، أولهم ${cairoDateTime(hours[0])} وآخرهم ${cairoDateTime(hours[hours.length - 1])}، وكل واحد هيتنشر لوحده في ميعاده. تمام؟`)) return;
    setBusy('schedule');
    let done = 0;
    const left: Written[] = [];
    for (const [index, post] of posts.entries()) {
      try {
        await mysqlAdmin.adminPost('/admin/social-posts', { message: post.message, imageUrl: post.imageUrl, targets, scheduledAt: hours[index] });
        done += 1;
      } catch (error) { left.push(post); notify('error', `«${post.title || `منشور ${index + 1}`}»: ${errorText(error)}`); }
    }
    setBusy('');
    setPosts(left);
    if (done) notify('success', `اتجدول ${done} منشور — هيتنشروا لوحدهم في مواعيدهم`);
    onScheduled();
  };

  return (
    <section className="space-y-3 rounded-2xl border border-violet-200 bg-gradient-to-l from-violet-50 to-white p-4" dir="rtl" data-testid="social-ai-series">
      <h3 className="flex items-center gap-2 font-extrabold text-violet-900"><Sparkles size={16} /> مساعد النشر بالذكاء الاصطناعي</h3>
      <p className="text-xs text-gray-600">اكتب فكرة السلسلة، والمساعد يكتب المنشورات من كورسات المعهد وأسعارها ومواعيدها الحقيقية. بتراجعها وتعدّلها، وبعدين تتجدول وتتنشر لوحدها في مواعيدها.</p>
      <textarea rows={3} value={brief} onChange={event => setBrief(event.target.value)} placeholder="مثلاً: سلسلة أسبوع عن الاكتئاب وإزاي نفرّق بينه وبين الحزن، وفي الآخر دعوة لكورس الإرشاد النفسي…" className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm" />
      <div className="flex flex-wrap gap-1.5">
        {IDEAS.map(idea => <button key={idea} type="button" onClick={() => setBrief(idea)} className="rounded-full border border-violet-200 bg-white px-2.5 py-1 text-[11px] font-bold text-violet-700 hover:bg-violet-100">{idea}</button>)}
      </div>
      <div className="flex flex-wrap items-end gap-3 text-xs font-bold text-gray-600">
        <label className="space-y-1">عدد المنشورات
          <input type="number" min={1} max={30} value={count} onChange={event => setCount(Math.min(30, Math.max(1, Number(event.target.value) || 1)))} className="block w-20 rounded-lg border border-gray-200 px-2 py-1.5" />
        </label>
        <label className="space-y-1">أول منشور (توقيت القاهرة)
          <input type="datetime-local" value={start} min={cairoDateTimeInput()} onChange={event => setStart(event.target.value)} className="block rounded-lg border border-gray-200 px-2 py-1.5" />
        </label>
        <label className="space-y-1">منشور كل
          <select value={everyHours} onChange={event => setEveryHours(Number(event.target.value))} className="block rounded-lg border border-gray-200 px-2 py-1.5">
            {[[6, '6 ساعات'], [12, '12 ساعة'], [24, 'يوم'], [48, 'يومين'], [72, '3 أيام'], [168, 'أسبوع']].map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        {(['facebook', 'instagram'] as const).map(target => (
          <label key={target} className="flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5">
            <input type="checkbox" checked={targets.includes(target)} onChange={event => setTargets(event.target.checked ? [...targets, target] : targets.filter(key => key !== target))} /> {target === 'facebook' ? 'فيسبوك' : 'انستجرام'}
          </label>
        ))}
        <button type="button" disabled={busy !== ''} onClick={() => void write()} className="flex items-center gap-1.5 rounded-xl bg-violet-600 px-4 py-2 font-bold text-white hover:bg-violet-700 disabled:opacity-40">
          {busy === 'write' ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />} {busy === 'write' ? `بيكتب… ${progress}` : posts.length ? 'اكتب من جديد' : 'اكتب السلسلة'}
        </button>
      </div>
      {needsPicture && posts.length > 0 && <p className="text-[11px] font-bold text-amber-700">انستجرام محتاج صورة لكل منشور — ضيفها تحت كل واحد.</p>}
      {posts.length > 0 && (
        <div className="space-y-2">
          {posts.map((post, index) => (
            <article key={index} className="space-y-2 rounded-xl border border-gray-200 bg-white p-3" data-testid="ai-draft">
              <div className="flex items-center gap-2 text-xs">
                <span className="rounded-full bg-violet-100 px-2 py-0.5 font-bold text-violet-800">{index + 1}</span>
                <b className="text-gray-700">{post.title}</b>
                <span className="text-gray-400"><CalendarClock size={12} className="inline" /> {cairoDateTime(hours[index])}</span>
                <button type="button" aria-label="شيل المنشور ده" onClick={() => setPosts(current => current.filter((_, at) => at !== index))} className="ms-auto rounded-lg border border-gray-200 p-1 text-red-600"><Trash2 size={12} /></button>
              </div>
              <textarea rows={6} value={post.message} onChange={event => change(index, { message: event.target.value })} className="w-full rounded-lg border border-gray-200 px-2 py-1.5 text-sm" />
              {post.imageUrl
                ? <div className="flex items-center gap-2"><img src={post.imageUrl} alt="" className="h-14 w-14 rounded-lg object-cover" /><button type="button" onClick={() => change(index, { imageUrl: null })} className="text-xs font-bold text-red-600">شيل الصورة</button></div>
                : <label className="flex items-center gap-2 text-xs text-gray-500">{busy === index ? <Loader2 size={12} className="animate-spin" /> : 'صورة (اختياري للفيسبوك):'}<input type="file" accept="image/*" aria-label={`صورة المنشور ${index + 1}`} onChange={event => void picture(index, event.target.files?.[0])} className="text-xs" /></label>}
            </article>
          ))}
          <button type="button" disabled={!ready || busy !== ''} onClick={() => void scheduleAll()} className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-40">
            {busy === 'schedule' ? <Loader2 size={14} className="animate-spin" /> : <CalendarClock size={14} />} جدولة الكل ({posts.length})
          </button>
        </div>
      )}
    </section>
  );
}
