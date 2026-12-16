import { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import { Ban, CalendarClock, Loader2, Pencil, Plus, Radio, RefreshCw, Save, Users, X } from 'lucide-react';
import { mysqlAdmin } from '../../../lib/mysqlapi';
import { useSiteData } from '../../../context/SiteDataContext';
import { cairoDateTime, cairoDateTimeInput, cairoInputToUtc } from '../../../../shared/cairoDate';
import { Modal } from '../../../../shared/ui/Modal';
import { webLink } from '../../../../shared/links/webLink';
import { CHANNELS_LABEL, LiveNoticeChoice, defaultNotice, noticeBody, type NoticeChoice, type Reach } from './LiveNoticeChoice';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;
type Live = {
  id: string; title: string; instructorId?: string; instructorName: string; scheduledAt: string; durationMinutes?: number; streamUrl: string;
  visibility: string; targetCourseIds: string[]; status: string; description?: string; announcedAt: string | null; announcedChannels?: string | null; cancelledAt: string | null; cancelReason: string | null;
};
type Draft = { id?: string; title: string; courseId: string; instructorId: string; instructorName: string; at: string; duration: number; link: string; everyone: boolean; announced: boolean; originalAt: string };

const STATUS: Record<string, { label: string; cls: string }> = {
  upcoming: { label: 'جاي', cls: 'bg-sky-50 text-sky-700' },
  live: { label: 'شغال دلوقتي', cls: 'bg-emerald-50 text-emerald-700' },
  ended: { label: 'خلص', cls: 'bg-slate-100 text-slate-600' },
  cancelled: { label: 'اتلغى', cls: 'bg-rose-50 text-rose-700' },
};
// A live made to hold the attendance of the owner's sheet (api/tools/import-live-attendance.cjs) has no day of its own: its date is the day of the import, which the list
// showed as the live's — 30/11 02:38 on every one (6 Dec 2026, U11). The tool marks it in the description.
const fromSheet = (live: Live): boolean => String(live.description || '').startsWith('حضور سابق اتسجل من الشيت');
const empty = (): Draft => ({ title: '', courseId: '', instructorId: '', instructorName: '', at: cairoDateTimeInput(new Date(Date.now() + 86400000)), duration: 60, link: '', everyone: false, announced: false, originalAt: '' });

/**
 * «خدمة العملاء ← اللايفات» (19 Nov 2026): a live for a course with its doctor at a Cairo hour, a link or the room the system
 * makes; saving tells the course's clients on the site and on WhatsApp from the branch's number (or puts the notice on every
 * client's site with «كل العملاء»); a live can be moved, and cancelled — whoever was told hears it is off.
 */
export default function CsLivesTab({ notify }: { notify: NotifyFn }) {
  const { courses, staffMembers } = useSiteData();
  const [lives, setLives] = useState<Live[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [roomMaker, setRoomMaker] = useState(false);
  const [view, setView] = useState<'upcoming' | 'past' | 'cancelled'>('upcoming');
  // The screen opened on «الجاية 0», empty, with every live in «اللي خلصت» (6 Dec 2026, U11): with none coming it opens on those that were — once, on the first load.
  const openedOn = useRef(false);
  // «الكل» or one course's, in the view on show (30 Nov 2026).
  const [course, setCourse] = useState('');
  const [notice, setNotice] = useState<NoticeChoice>(defaultNotice);
  const [reach, setReach] = useState<Reach | null>(null);
  const [reachLoading, setReachLoading] = useState(false);
  const [cancelling, setCancelling] = useState<{ live: Live; reason: string } | null>(null);

  const lecturers = useMemo(() => staffMembers.filter(member => member.status === 'active' && ['instructor', 'trainer', 'expert', 'consultant'].includes(String(member.role))), [staffMembers]);
  const courseTitle = useCallback((ids: string[]) => (ids.length ? ids.map(id => courses.find(course => course.id === id)?.title || 'كورس').join('، ') : 'من غير كورس'), [courses]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [rows, maker] = await Promise.all([
        mysqlAdmin.adminGet<Live[]>('/admin/live-streams?limit=200'),
        mysqlAdmin.adminGet<{ configured: boolean }>('/admin/live-streams/room-maker').catch(() => ({ configured: false })),
      ]);
      const list = Array.isArray(rows) ? rows : [];
      setLives(list);
      if (!openedOn.current) {
        openedOn.current = true;
        if (!list.some(live => ['upcoming', 'live'].includes(live.status)) && list.some(live => live.status === 'ended')) setView('past');
      }
      setRoomMaker(Boolean(maker?.configured));
    } catch (error) { notify('error', error instanceof Error ? error.message : 'تعذّر تحميل اللايفات'); } finally { setLoading(false); }
  }, [notify]);
  useEffect(() => { void load(); }, [load]);

  // How many clients each channel reaches, before anything is sent: for the live being made, or for the one being cancelled.
  const reachCourse = draft?.courseId || '';
  const reachEveryone = Boolean(draft?.everyone);
  const reachLiveId = cancelling?.live.id || '';
  useEffect(() => {
    const url = reachLiveId ? `/admin/live-streams/${encodeURIComponent(reachLiveId)}/audience`
      : reachCourse ? `/admin/live-streams/reach?courseId=${encodeURIComponent(reachCourse)}${reachEveryone ? '&everyone=1' : ''}` : '';
    setReach(null);
    if (!url) return undefined;
    let current = true;
    setReachLoading(true);
    mysqlAdmin.adminGet<Reach & { reach?: Reach }>(url)
      .then(result => { if (current) setReach(result.reach || result); })
      .catch(() => { if (current) setReach(null); })
      .finally(() => { if (current) setReachLoading(false); });
    return () => { current = false; };
  }, [reachCourse, reachEveryone, reachLiveId]);
  // A saved live is announced again only when it has not been, or when its time moved.
  const announces = Boolean(draft && (!draft.id || !draft.announced || draft.at !== draft.originalAt));

  const ofView = lives.filter(live => (view === 'cancelled' ? live.status === 'cancelled'
    : view === 'upcoming' ? ['upcoming', 'live'].includes(live.status) : live.status === 'ended'));
  const courseTabs = [...new Set(ofView.flatMap(live => live.targetCourseIds))].map(id => ({ id, title: courseTitle([id]), count: ofView.filter(live => live.targetCourseIds.includes(id)).length }))
    .sort((a, b) => a.title.localeCompare(b.title, 'ar'));
  // A course with no live in this view has no tab here: «الكل» is shown.
  const chosen = courseTabs.some(tab => tab.id === course) ? course : '';
  const shown = chosen ? ofView.filter(live => live.targetCourseIds.includes(chosen)) : ofView;
  const counts = {
    upcoming: lives.filter(live => ['upcoming', 'live'].includes(live.status)).length,
    past: lives.filter(live => live.status === 'ended').length,
    cancelled: lives.filter(live => live.status === 'cancelled').length,
  };

  const save = async () => {
    if (!draft) return;
    if (!draft.title.trim() || !draft.courseId || !draft.instructorName.trim() || !draft.at) { notify('error', 'اكتب العنوان واختار الكورس والدكتور والميعاد'); return; }
    if (!draft.link.trim() && !roomMaker) { notify('error', 'حط رابط اللايف — السيستم مش مربوط بزووم يعمل غرفة لوحده'); return; }
    setBusy(true);
    try {
      const result = await mysqlAdmin.adminPost<{ announced?: { clients: number; siteNotices: number; channels?: string } | null }>('/admin/live-streams', {
        ...(draft.id ? { id: draft.id } : {}), ...(announces ? { notice: noticeBody(notice) } : {}),
        title: draft.title.trim(), instructorId: draft.instructorId || undefined, instructorName: draft.instructorName.trim(),
        scheduledAt: cairoInputToUtc(draft.at), durationMinutes: draft.duration, streamUrl: draft.link.trim(),
        visibility: draft.everyone ? 'ALL_SUBSCRIBERS' : 'COURSE_SUBSCRIBERS', targetCourseIds: [draft.courseId], status: 'UPCOMING',
      });
      const told = result?.announced;
      const parts = [
        notice.channels !== 'whatsapp' ? `ظهر لـ${told?.siteNotices ?? 0} عميل على الموقع` : '',
        notice.channels !== 'site' ? `اتبعت لـ${told?.clients ?? 0} عميل من الكورس على الواتساب` : '',
      ].filter(Boolean).join('، و');
      notify('success', told ? `اللايف اتحفظ — ${CHANNELS_LABEL[notice.channels]}: ${parts}` : 'اللايف اتحفظ');
      setDraft(null);
      setNotice(defaultNotice());
      await load();
    } catch (error) { notify('error', error instanceof Error ? error.message : 'تعذّر الحفظ'); } finally { setBusy(false); }
  };

  const cancel = (live: Live) => { setNotice(defaultNotice()); setCancelling({ live, reason: '' }); };
  const confirmCancel = async () => {
    if (!cancelling) return;
    const { live, reason } = cancelling;
    setBusy(true);
    try {
      const result = await mysqlAdmin.adminPost<{ clients: number; siteNotices?: number }>(`/admin/live-streams/${encodeURIComponent(live.id)}/cancel`, {
        reason: reason.trim(), ...(live.announcedAt ? { notice: noticeBody(notice, { cancel: true }) } : {}),
      });
      notify('success', live.announcedAt ? `اللايف اتلغى — ${CHANNELS_LABEL[notice.channels]}: اتبلغ ${result?.clients || 0} عميل` : 'اللايف اتلغى');
      setCancelling(null);
      setNotice(defaultNotice());
      await load();
    } catch (error) { notify('error', error instanceof Error ? error.message : 'تعذّر الإلغاء'); } finally { setBusy(false); }
  };

  const edit = (live: Live) => setDraft({
    id: live.id, title: live.title, courseId: live.targetCourseIds[0] || '', instructorId: live.instructorId || '', instructorName: live.instructorName,
    at: cairoDateTimeInput(live.scheduledAt), duration: live.durationMinutes || 60, link: live.streamUrl || '', everyone: live.visibility === 'all_subscribers',
    announced: Boolean(live.announcedAt), originalAt: cairoDateTimeInput(live.scheduledAt),
  });

  const input = 'w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-rose-200';
  return (
    <div className="space-y-4" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-extrabold text-slate-900"><Radio size={20} className="text-rose-600" /> اللايفات</h2>
          <p className="text-xs text-slate-500">اللايف بيتبلغ لعملاء الكورس على الموقع والواتساب أول ما يتحفظ، وأي تغيير في الميعاد أو إلغاء بيوصلهم.</p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => { setNotice(defaultNotice()); setDraft(empty()); }} className="inline-flex items-center gap-1 rounded-xl bg-rose-600 px-3 py-2 text-xs font-bold text-white hover:bg-rose-700"><Plus size={14} /> لايف جديد</button>
          <button type="button" onClick={() => void load()} disabled={loading} className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50"><RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> تحديث</button>
        </div>
      </div>

      <div className="flex gap-1 border-b border-slate-200" role="tablist">
        {([['upcoming', 'الجاية'], ['past', 'اللي خلصت'], ['cancelled', 'اللي اتلغت']] as const).map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={view === key} onClick={() => setView(key)}
            className={`-mb-px border-b-2 px-3 py-1.5 text-xs font-extrabold ${view === key ? 'border-rose-600 text-rose-700' : 'border-transparent text-slate-500'}`}>
            {label} <span className="rounded-full bg-slate-100 px-1.5 text-[10px] text-slate-600">{counts[key]}</span>
          </button>
        ))}
      </div>

      {courseTabs.length > 0 && (
        <div className="flex flex-wrap gap-1" role="tablist" aria-label="الكورس" data-testid="live-course-tabs">
          {[{ id: '', title: 'الكل', count: ofView.length }, ...courseTabs].map(tab => (
            <button key={tab.id || 'all'} type="button" role="tab" aria-selected={chosen === tab.id} onClick={() => setCourse(tab.id)}
              className={`rounded-full border px-3 py-1 text-xs font-bold ${chosen === tab.id ? 'border-rose-600 bg-rose-600 text-white' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
              {tab.title} ({tab.count})
            </button>
          ))}
        </div>
      )}

      {loading ? <div className="flex justify-center py-10 text-slate-400"><Loader2 className="animate-spin" /></div> : shown.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-slate-200 bg-white py-12 text-center text-sm text-slate-400">مفيش لايفات هنا.</p>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {shown.map(live => (
            <div key={live.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-extrabold text-slate-900">{live.title}</p>
                  <p className="text-xs text-slate-500">{courseTitle(live.targetCourseIds)} · {live.instructorName}</p>
                </div>
                <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-bold ${STATUS[live.status]?.cls || 'bg-slate-100 text-slate-600'}`}>{STATUS[live.status]?.label || 'غير معروف'}</span>
              </div>
              <p className="mt-2 flex items-center gap-1 text-sm font-bold text-slate-700"><CalendarClock size={14} /> {fromSheet(live) ? <span className="text-xs text-amber-700">حضور سابق من الشيت — يوم اللايف مش معروف</span> : <>{cairoDateTime(live.scheduledAt)} <span className="text-xs font-normal text-slate-400">(بتوقيت القاهرة)</span></>}</p>
              <p className="mt-1 flex items-center gap-1 text-xs text-slate-500"><Users size={12} /> {live.visibility === 'all_subscribers' ? 'الإشعار لكل العملاء على الموقع، والواتساب لعملاء الكورس' : 'لعملاء الكورس'}</p>
              {live.announcedAt && <p className="mt-0.5 text-xs font-bold text-emerald-700">اتبعت: {CHANNELS_LABEL[live.announcedChannels || 'both'] || 'إشعار + واتساب'} · {cairoDateTime(live.announcedAt)}</p>}
              {live.streamUrl && <a href={webLink(live.streamUrl)} target="_blank" rel="noreferrer" className="mt-1 block truncate text-xs font-bold text-sky-700" dir="ltr">{live.streamUrl}</a>}
              {live.cancelReason && <p className="mt-1 text-xs font-bold text-rose-700">سبب الإلغاء: {live.cancelReason}</p>}
              {live.status === 'upcoming' && (
                <div className="mt-3 flex gap-2">
                  <button type="button" disabled={busy} onClick={() => { setNotice(defaultNotice()); edit(live); }} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-bold text-slate-700 hover:bg-slate-50"><Pencil size={12} /> تعديل</button>
                  <button type="button" disabled={busy} onClick={() => cancel(live)} className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-bold text-rose-700 hover:bg-rose-100"><Ban size={12} /> إلغاء</button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {draft && (
        <Modal open onClose={() => setDraft(null)} title={draft.id ? 'تعديل اللايف' : 'لايف جديد'}>
          <div className="space-y-3 p-5">
            <label className="block text-xs font-bold text-slate-700">العنوان<input value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} className={input} /></label>
            <label className="block text-xs font-bold text-slate-700">الكورس
              <select value={draft.courseId} onChange={event => setDraft({ ...draft, courseId: event.target.value })} className={input}>
                <option value="">— اختار الكورس —</option>
                {courses.map(course => <option key={course.id} value={course.id}>{course.title}</option>)}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="block text-xs font-bold text-slate-700">الدكتور (من الفريق)
                <select value={draft.instructorId} onChange={event => { const picked = lecturers.find(member => member.id === event.target.value); setDraft({ ...draft, instructorId: event.target.value, instructorName: picked ? picked.name : draft.instructorName }); }} className={input}>
                  <option value="">— مش من الفريق —</option>
                  {lecturers.map(member => <option key={member.id} value={member.id}>{member.name}</option>)}
                </select>
              </label>
              <label className="block text-xs font-bold text-slate-700">الاسم اللي يظهر للعملاء<input value={draft.instructorName} onChange={event => setDraft({ ...draft, instructorName: event.target.value })} className={input} /></label>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="block text-xs font-bold text-slate-700">الميعاد (بتوقيت القاهرة)<input type="datetime-local" value={draft.at} onChange={event => setDraft({ ...draft, at: event.target.value })} className={input} /></label>
              <label className="block text-xs font-bold text-slate-700">المدة بالدقايق<input type="number" min={15} max={600} value={draft.duration} onChange={event => setDraft({ ...draft, duration: Number(event.target.value) || 60 })} className={input} /></label>
            </div>
            <label className="block text-xs font-bold text-slate-700">رابط اللايف {roomMaker ? '(اختياري — لو سبته فاضي السيستم بيعمل الغرفة)' : ''}
              <input value={draft.link} onChange={event => setDraft({ ...draft, link: event.target.value })} placeholder="https://zoom.us/j/…" dir="ltr" className={input} />
            </label>
            <fieldset className="rounded-xl border border-slate-200 p-3 text-xs">
              <legend className="px-1 font-bold text-slate-700">مين يتبلغ</legend>
              <label className="flex items-center gap-2"><input type="radio" checked={!draft.everyone} onChange={() => setDraft({ ...draft, everyone: false })} /> عملاء الكورس (اللي دفعوا 90% ومحضروش لايف قبل كده) — على الموقع والواتساب</label>
              <label className="mt-1 flex items-center gap-2"><input type="radio" checked={draft.everyone} onChange={() => setDraft({ ...draft, everyone: true })} /> كل العملاء — إشعار على الموقع لكل العملاء، والواتساب لعملاء الكورس بس</label>
            </fieldset>
            {announces ? <LiveNoticeChoice value={notice} onChange={setNotice} reach={reach} loading={reachLoading} />
              : <p className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-500">العملاء اتبلغوا قبل كده — لو غيّرت الميعاد هتقدر تختار إيه اللي يوصلهم.</p>}
            <div className="flex gap-2 pt-1">
              <button type="button" disabled={busy} onClick={() => void save()} className="inline-flex flex-1 items-center justify-center gap-1 rounded-xl bg-rose-600 py-2 text-sm font-bold text-white hover:bg-rose-700 disabled:opacity-50">
                {busy ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} {draft.id ? 'حفظ التعديل' : 'حفظ وتبليغ العملاء'}
              </button>
              <button type="button" onClick={() => setDraft(null)} className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-4 py-2 text-sm font-bold text-slate-600"><X size={14} /> رجوع</button>
            </div>
          </div>
        </Modal>
      )}
      {cancelling && (
        <Modal open onClose={() => setCancelling(null)} title={`إلغاء «${cancelling.live.title}»`}>
          <div className="space-y-3 p-5">
            <p className="text-xs text-slate-500">التذكيرات اللي لسه متبعتتش بتتشال في كل الأحوال.</p>
            <label className="block text-xs font-bold text-slate-700">السبب (بيوصل للعملاء)
              <input value={cancelling.reason} onChange={event => setCancelling({ ...cancelling, reason: event.target.value })} className={input} />
            </label>
            {cancelling.live.announcedAt
              ? <LiveNoticeChoice cancel value={notice} onChange={setNotice} reach={reach} loading={reachLoading} />
              : <p className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-500">العملاء لسه ما اتبلغوش باللايف ده، فمفيش حد هيتبلغ بالإلغاء.</p>}
            <div className="flex gap-2 pt-1">
              <button type="button" disabled={busy} onClick={() => void confirmCancel()} className="inline-flex flex-1 items-center justify-center gap-1 rounded-xl bg-rose-600 py-2 text-sm font-bold text-white hover:bg-rose-700 disabled:opacity-50">
                {busy ? <Loader2 size={14} className="animate-spin" /> : <Ban size={14} />} إلغاء اللايف
              </button>
              <button type="button" onClick={() => setCancelling(null)} className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-4 py-2 text-sm font-bold text-slate-600"><X size={14} /> رجوع</button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
