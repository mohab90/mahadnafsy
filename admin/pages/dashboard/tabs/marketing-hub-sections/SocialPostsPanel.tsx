// «النشر والجدولة» (30 Nov 2026, the owner): write a post, pick Facebook, Instagram or both, now or at an hour, and see what became of each (api/routes/social-posts.js).
import { useCallback, useEffect, useState } from 'react';
import { CalendarClock, Loader2, Pencil, RotateCcw, Send, Trash2 } from 'lucide-react';
import { cairoDateTime, cairoDateTimeInput, cairoInputToUtc } from '../../../../../shared/cairoDate';
import { useVisibleInterval } from '../../../../../shared/useVisibleInterval';
import { confirmDialog } from '../../../../../shared/ui/confirmDialog';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { uploadImage } from '../../../../lib/uploadImage';
import { SocialAiSeries } from './SocialAiSeries';

type Notify = (type: 'success' | 'error' | 'info', text: string) => void;
type Target = 'facebook' | 'instagram';
type Post = {
  id: string; message: string; imageUrl: string | null; targets: Target[]; scheduledAt: string; by: string | null;
  status: 'SCHEDULED' | 'PUBLISHING' | 'PUBLISHED' | 'PARTIAL' | 'FAILED' | 'CANCELLED';
  results: Partial<Record<Target, { state: 'PUBLISHED' | 'FAILED' | 'UNKNOWN'; error?: string }>>;
};
type Draft = { id: string | null; message: string; imageUrl: string | null; targets: Target[]; later: boolean; at: string };

const LABEL: Record<Target, string> = { facebook: 'فيسبوك', instagram: 'انستجرام' };
const STATUS: Record<Post['status'], [string, string]> = {
  SCHEDULED: ['مجدول', 'bg-sky-100 text-sky-800'], PUBLISHING: ['بيتنشر', 'bg-amber-100 text-amber-800'], PUBLISHED: ['اتنشر', 'bg-emerald-100 text-emerald-800'],
  PARTIAL: ['محتاج مراجعة', 'bg-orange-100 text-orange-800'], FAILED: ['ما اتنشرش', 'bg-red-100 text-red-700'], CANCELLED: ['اتلغى', 'bg-gray-100 text-gray-500'],
};
const empty = (): Draft => ({ id: null, message: '', imageUrl: null, targets: ['facebook'], later: false, at: cairoDateTimeInput() });
const errorText = (error: unknown) => (error instanceof Error ? error.message : 'حصل خطأ');

export function SocialPostsPanel({ notify }: { notify: Notify }) {
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [draft, setDraft] = useState<Draft>(empty);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try { setPosts((await mysqlAdmin.adminGet<{ posts: Post[] }>('/admin/social-posts')).posts); } catch (error) { setPosts(current => current || []); notify('error', errorText(error)); }
  }, [notify]);
  useEffect(() => { void load(); }, [load]);
  useVisibleInterval(load, 60000);
  const set = (patch: Partial<Draft>) => setDraft(current => ({ ...current, ...patch }));

  const pick = async (file?: File) => {
    if (!file) return;
    setBusy(true);
    try { set({ imageUrl: await uploadImage(file, 'cover') }); } catch (error) { notify('error', errorText(error)); } finally { setBusy(false); }
  };
  const save = async () => {
    const where = draft.targets.map(target => LABEL[target]).join(' و');
    if (!draft.later && !await confirmDialog(`المنشور هيتنشر دلوقتي على ${where} ويشوفه الناس. تمام؟`)) return;
    setBusy(true);
    try {
      const body = { message: draft.message, imageUrl: draft.imageUrl, targets: draft.targets, scheduledAt: draft.later ? cairoInputToUtc(draft.at) : undefined };
      if (draft.id) await mysqlAdmin.adminPut(`/admin/social-posts/${draft.id}`, body); else await mysqlAdmin.adminPost('/admin/social-posts', body);
      notify('success', draft.later ? 'اتجدول' : 'هيتنشر خلال دقيقة');
      setDraft(empty());
      await load();
    } catch (error) { notify('error', errorText(error)); } finally { setBusy(false); }
  };
  const act = async (post: Post, action: 'cancel' | 'retry') => {
    if (!await confirmDialog(action === 'cancel' ? 'إلغاء المنشور ده؟' : 'إعادة نشر اللي اترفض؟ اللي اتنشر مش هيتكرر.')) return;
    try { await mysqlAdmin.adminPost(`/admin/social-posts/${post.id}/${action}`, {}); await load(); } catch (error) { notify('error', errorText(error)); }
  };
  const ready = draft.targets.length > 0 && Boolean(draft.message.trim() || draft.imageUrl) && (!draft.targets.includes('instagram') || Boolean(draft.imageUrl));

  return (
    <div className="space-y-4" dir="rtl">
    <SocialAiSeries notify={notify} onScheduled={() => void load()} />
    <div className="grid gap-4 lg:grid-cols-[380px_1fr]" dir="rtl" data-testid="social-posts">
      <section className="space-y-3 self-start rounded-2xl border border-gray-200 bg-white p-4">
        <h3 className="font-extrabold text-gray-800">{draft.id ? 'تعديل منشور مجدول' : 'منشور جديد'}</h3>
        <div className="flex gap-2">
          {(['facebook', 'instagram'] as const).map(target => (
            <label key={target} className="flex items-center gap-1.5 rounded-xl border border-gray-200 px-3 py-1.5 text-xs font-bold">
              <input type="checkbox" checked={draft.targets.includes(target)} onChange={event => set({ targets: event.target.checked ? [...draft.targets, target] : draft.targets.filter(key => key !== target) })} /> {LABEL[target]}
            </label>
          ))}
        </div>
        <textarea rows={7} value={draft.message} onChange={event => set({ message: event.target.value })} placeholder="اكتب المنشور…" className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm" />
        {draft.imageUrl
          ? <div className="space-y-1"><img src={draft.imageUrl} alt="صورة المنشور" className="max-h-48 rounded-xl" /><button type="button" onClick={() => set({ imageUrl: null })} className="text-xs font-bold text-red-600">شيل الصورة</button></div>
          : <input type="file" accept="image/*" aria-label="صورة المنشور" onChange={event => void pick(event.target.files?.[0])} className="w-full text-xs" />}
        {draft.targets.includes('instagram') && !draft.imageUrl && <p className="text-[11px] font-bold text-amber-700">انستجرام محتاج صورة</p>}
        <label className="flex items-center gap-2 text-xs font-bold text-gray-600"><input type="checkbox" checked={draft.later} onChange={event => set({ later: event.target.checked })} /> جدولة لميعاد (توقيت القاهرة)</label>
        {draft.later && <input type="datetime-local" value={draft.at} min={cairoDateTimeInput()} onChange={event => set({ at: event.target.value })} className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm" />}
        <div className="flex gap-2">
          <button type="button" disabled={busy || !ready} onClick={() => void save()} className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-40">
            {busy ? <Loader2 size={14} className="animate-spin" /> : draft.later ? <CalendarClock size={14} /> : <Send size={14} />} {draft.later ? 'جدولة' : 'نشر دلوقتي'}
          </button>
          {draft.id && <button type="button" onClick={() => setDraft(empty())} className="rounded-xl border border-gray-200 px-3 text-xs font-bold text-gray-500">إلغاء التعديل</button>}
        </div>
      </section>
      <section className="space-y-2">
        {posts === null && <Loader2 className="mx-auto animate-spin text-gray-400" />}
        {posts?.length === 0 && <p className="rounded-2xl border border-dashed border-gray-200 py-12 text-center text-sm text-gray-400">مفيش منشورات لسه.</p>}
        {posts?.map(post => (
          <article key={post.id} className="rounded-2xl border border-gray-200 bg-white p-3 text-xs" data-testid="social-post">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`rounded-full px-2 py-0.5 font-bold ${STATUS[post.status][1]}`}>{STATUS[post.status][0]}</span>
              <span className="font-bold text-gray-600">{post.targets.map(target => LABEL[target]).join(' + ')}</span>
              <span className="text-gray-400">{cairoDateTime(post.scheduledAt)}{post.by ? ` — ${post.by}` : ''}</span>
              <span className="ms-auto flex gap-1">
                {post.status === 'SCHEDULED' && <>
                  <button type="button" aria-label="تعديل" onClick={() => setDraft({ id: post.id, message: post.message, imageUrl: post.imageUrl, targets: post.targets, later: true, at: cairoDateTimeInput(new Date(post.scheduledAt)) })} className="rounded-lg border border-gray-200 p-1.5 text-indigo-600"><Pencil size={13} /></button>
                  <button type="button" aria-label="إلغاء" onClick={() => void act(post, 'cancel')} className="rounded-lg border border-gray-200 p-1.5 text-red-600"><Trash2 size={13} /></button>
                </>}
                {Object.values(post.results).some(result => result?.state === 'FAILED') && ['FAILED', 'PARTIAL'].includes(post.status) && (
                  <button type="button" onClick={() => void act(post, 'retry')} className="flex items-center gap-1 rounded-lg border border-amber-300 px-2 py-1 font-bold text-amber-800"><RotateCcw size={12} /> إعادة المحاولة</button>
                )}
              </span>
            </div>
            <div className="mt-2 flex gap-3">
              {post.imageUrl && <img src={post.imageUrl} alt="" className="h-16 w-16 rounded-lg object-cover" />}
              <p className="line-clamp-3 whitespace-pre-wrap text-gray-700">{post.message}</p>
            </div>
            {(Object.entries(post.results) as [Target, { state: string; error?: string }][]).filter(([, result]) => result.state !== 'PUBLISHED').map(([target, result]) => (
              <p key={target} className={`mt-1 rounded-lg px-2 py-1 ${result.state === 'FAILED' ? 'bg-red-50 text-red-700' : 'bg-orange-50 text-orange-800'}`}><b>{LABEL[target]}:</b> {result.error}</p>
            ))}
          </article>
        ))}
      </section>
    </div>
    </div>
  );
}
