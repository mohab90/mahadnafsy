import { useRef, useState } from 'react';
import { ImagePlus, Loader2, PlayCircle, X } from 'lucide-react';
import { uploadCourseImage } from '../../../../lib/uploadImage';

type Notify = (type: 'success' | 'error' | 'info', text: string) => void;

const kb = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} ميجا` : `${Math.max(1, Math.round(bytes / 1024))} ك.ب`);

/**
 * The top of a course's page, as the owner asked on 6 Dec 2026: «في تفاصيل كل كورس اقدر ارفع صورة للكورس والمهم انها لازم تضغط جدا جدا وتبقي باقل حجم ممكن وكمان اقدر احط
 * لينك للفيديو في اول صفحه الكورس». The picture is uploaded from here (squeezed and kept on Google Drive: api/lib/courseMediaDrive.js) or a link pasted as before; the video's
 * link is what the course page plays right under its title (client/pages/course-details-sections/PromoVideoSection.tsx).
 */
export function CourseCoverAndVideo({ thumbnail, videoUrl, onThumbnail, onVideoUrl, notify }: {
  thumbnail: string; videoUrl: string; onThumbnail: (url: string) => void; onVideoUrl: (url: string) => void; notify: Notify;
}) {
  const input = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<{ size: number; originalSize: number; onDrive: boolean } | null>(null);

  const upload = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) { notify('error', 'الملف لازم يكون صورة (JPG / PNG / WebP).'); return; }
    setBusy(true);
    try {
      const stored = await uploadCourseImage(file);
      onThumbnail(stored.url);
      setSaved(stored);
      notify('success', `اترفعت الصورة — ${kb(stored.originalSize)} بقت ${kb(stored.size)}${stored.onDrive ? ' على جوجل درايف' : ''}. دوس «حفظ» عشان تتثبت على الكورس.`);
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذّر رفع الصورة — جرّب صورة تانية.');
    } finally { setBusy(false); }
  };

  return (
    <div className="md:col-span-2 grid gap-4 rounded-2xl border border-indigo-100 bg-indigo-50/40 p-4 md:grid-cols-2" data-testid="course-cover-and-video">
      <div className="space-y-2">
        <p className="text-xs font-bold text-gray-700">صورة الكورس</p>
        <div className="flex items-start gap-3">
          <div className="relative h-24 w-40 shrink-0 overflow-hidden rounded-xl border border-gray-200 bg-white">
            {thumbnail
              ? <img src={thumbnail} alt="صورة الكورس" className="h-full w-full object-cover" />
              : <span className="flex h-full items-center justify-center text-[11px] text-gray-400">مفيش صورة</span>}
            {thumbnail && (
              <button type="button" onClick={() => { onThumbnail(''); setSaved(null); }} title="شيل الصورة" aria-label="شيل الصورة"
                className="absolute left-1 top-1 rounded-full bg-white/90 p-1 text-red-600"><X size={12} /></button>
            )}
          </div>
          <div className="space-y-1.5">
            <button type="button" disabled={busy} onClick={() => input.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-60">
              {busy ? <Loader2 size={14} className="animate-spin" /> : <ImagePlus size={14} />}
              {thumbnail ? 'غيّر الصورة' : 'ارفع صورة'}
            </button>
            <p className="text-[11px] text-gray-500">بتتضغط لأصغر حجم ممكن (أقل من 90 ك.ب غالبًا) وبتترفع على جوجل درايف.</p>
            {saved && <p className="text-[11px] font-bold text-emerald-700">{kb(saved.originalSize)} ← {kb(saved.size)}</p>}
          </div>
        </div>
        <input ref={input} type="file" accept="image/*" className="hidden" onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; void upload(file); }} />
        <input className="w-full rounded-xl border border-gray-300 px-3 py-2 text-xs" dir="ltr" placeholder="أو الصق لينك صورة" value={thumbnail}
          onChange={event => onThumbnail(event.target.value)} />
      </div>
      <div className="space-y-2">
        <p className="flex items-center gap-1 text-xs font-bold text-gray-700"><PlayCircle size={14} className="text-indigo-600" /> فيديو أول صفحة الكورس</p>
        <input className="w-full rounded-xl border border-gray-300 px-3 py-2.5 text-sm" dir="ltr" placeholder="https://youtube.com/watch?v=... أو Vimeo أو MP4"
          value={videoUrl} onChange={event => onVideoUrl(event.target.value)} data-testid="course-promo-video" />
        <p className="text-[11px] text-gray-500">بيظهر في أول صفحة الكورس على الموقع تحت العنوان علطول. سيبه فاضي لو مفيش فيديو.</p>
      </div>
    </div>
  );
}
