import { useEffect, useState } from 'react';
import { compressImage } from '../../../shared/imageCompress';
import { mysqlAdmin } from '../../lib/mysqlapi';
import { arabicReason } from '../../lib/apiErrorText';
import { PHOTO_ACCEPT, type PhotoKind } from '../../lib/drivePhotos';
import { webLink } from '../../../shared/links/webLink';

type Links = { personal: string | null; id: string | null; qualification?: string | null; driveOn: boolean };
const TITLES: Record<PhotoKind, string> = { personal: 'الصورة الشخصية', id: 'صورة البطاقة', qualification: 'صورة المؤهل' };

/**
 * The client's personal photo, identity card and qualification (28 Nov 2026), inside «بيانات الشهادة»: each opens from its
 * Google Drive link («افتح»), and the desk can upload or replace one — it goes to Drive and the
 * client's file keeps the link only (POST /api/admin/subscribers/:id/photos).
 */
export function ClientPhotosSection({ subscriberId, notify }: {
  subscriberId: string;
  notify: (type: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [links, setLinks] = useState<Links | null>(null);
  const [busy, setBusy] = useState<PhotoKind | null>(null);

  useEffect(() => {
    let alive = true;
    mysqlAdmin.adminGet<Links>(`/admin/subscribers/${encodeURIComponent(subscriberId)}/photos`)
      .then(value => { if (alive) setLinks(value); })
      .catch(() => { if (alive) setLinks({ personal: null, id: null, driveOn: false }); });
    return () => { alive = false; };
  }, [subscriberId]);

  const upload = async (kind: PhotoKind, file: File | undefined) => {
    if (!file) return;
    setBusy(kind);
    try {
      const dataUrl = await compressImage(file, 'receipt');
      const { url } = await mysqlAdmin.adminPost<{ url: string }>(`/admin/subscribers/${encodeURIComponent(subscriberId)}/photos`, { kind, dataUrl });
      setLinks(current => ({ driveOn: true, personal: null, id: null, ...current, [kind]: url }));
      notify('success', `${TITLES[kind]} اترفعت على جوجل درايف`);
    } catch (error) {
      notify('error', arabicReason(error, 'تعذّر رفع الصورة على جوجل درايف'));
    } finally { setBusy(null); }
  };

  if (!links) return null;
  return (
    <div className="space-y-1.5" data-testid="client-photos">
      <p className="text-xs font-bold text-gray-700">الصور (على جوجل درايف — السيستم بيحتفظ باللينك بس)</p>
      {!links.driveOn && (
        <p className="rounded-xl bg-amber-50 p-2.5 text-[11px] font-bold text-amber-800">رفع الصور على جوجل درايف مش متفعّل لسه — الإدارة تتابعه من الإعدادات ← جوجل درايف.</p>
      )}
      {(['personal', 'id', 'qualification'] as PhotoKind[]).map(kind => (
        <div key={kind} className="flex flex-wrap items-center gap-2 rounded-xl border border-gray-100 bg-gray-50/60 px-3 py-2">
          <span className="text-xs font-bold text-gray-800">{TITLES[kind]}</span>
          {links[kind]
            ? <a href={webLink(links[kind] as string)} target="_blank" rel="noreferrer" className="text-[11px] font-bold text-emerald-700 underline">افتح</a>
            : <span className="text-[11px] text-gray-400">مش موجودة</span>}
          <label className={`mr-auto rounded-lg border px-2.5 py-1 text-[11px] font-bold ${!links.driveOn || busy ? 'cursor-not-allowed border-gray-200 text-gray-400' : 'cursor-pointer border-sky-400 text-sky-800 hover:bg-sky-50'}`}>
            {busy === kind ? 'جاري الرفع…' : links[kind] ? 'استبدال' : 'رفع صورة'}
            <input type="file" accept={PHOTO_ACCEPT} className="hidden" disabled={!links.driveOn || busy !== null}
              onChange={event => { void upload(kind, event.target.files?.[0]); event.target.value = ''; }} />
          </label>
        </div>
      ))}
    </div>
  );
}
