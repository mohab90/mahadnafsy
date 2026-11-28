import React, { useEffect, useState } from 'react';
import { Camera, CheckCircle2, GraduationCap, IdCard } from 'lucide-react';
import { compressImage } from '../../../shared/imageCompress';
import { mysqlClient } from '../../lib/mysqlapi';

type Kind = 'personal' | 'id' | 'qualification';
type OnFile = { driveOn: boolean; personal: boolean; id: boolean; qualification?: boolean };

const KINDS: { kind: Kind; title: string; why: string; Icon: typeof Camera }[] = [
  { kind: 'personal', title: 'صورتك الشخصية', why: 'خلفية فاتحة ووشّك واضح — بتتطبع على الكارنيه والشهادات الدولية.', Icon: Camera },
  { kind: 'id', title: 'صورة بطاقتك', why: 'الوش اللي فيه الصورة والرقم القومي، واضح ومن غير انعكاس.', Icon: IdCard },
  // 28 Nov 2026: the qualification goes to Google Drive too.
  { kind: 'qualification', title: 'صورة المؤهل', why: 'شهادة التخرج أو آخر مؤهل دراسي، واضحة ومقروءة.', Icon: GraduationCap },
];

/**
 * «صورتك وصورة بطاقتك»: the client uploads their own personal photo and identity card from
 * «حسابي». They go to the institute's Google Drive and the client's file keeps the link only
 * (POST /api/me/photos). The client is told whether each is on file, never shown the link.
 */
export const MyPhotosCard: React.FC = () => {
  const [onFile, setOnFile] = useState<OnFile | null>(null);
  const [busy, setBusy] = useState<Kind | null>(null);
  const [message, setMessage] = useState<{ kind: Kind; ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let alive = true;
    mysqlClient.getMyPhotos().then(value => { if (alive) setOnFile(value); }).catch(() => { if (alive) setOnFile(null); });
    return () => { alive = false; };
  }, []);

  const upload = async (kind: Kind, file: File | undefined) => {
    if (!file) return;
    setBusy(kind);
    setMessage(null);
    try {
      const dataUrl = await compressImage(file, 'receipt');
      await mysqlClient.uploadMyPhoto(kind, dataUrl);
      setOnFile(current => ({ driveOn: true, personal: false, id: false, qualification: false, ...current, [kind]: true }));
      setMessage({ kind, ok: true, text: 'اترفعت ووصلت للمعهد ✓' });
    } catch (error) {
      setMessage({ kind, ok: false, text: error instanceof Error && /[؀-ۿ]/.test(error.message) ? error.message : 'معرفناش نرفع الصورة — جرّب تاني.' });
    } finally {
      setBusy(null);
    }
  };

  if (!onFile) return null;
  return (
    <div className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm" data-testid="my-photos-card">
      <h3 className="mb-1 flex items-center gap-2 text-base font-extrabold text-gray-800">
        <Camera size={18} className="text-red-700" /> صورتك وصورة بطاقتك
      </h3>
      <p className="mb-4 text-xs text-gray-500">بنحتاجهم للكارنيه والشهادات. بيتحفظوا عند المعهد بس ومحدش تاني بيشوفهم.</p>
      {!onFile.driveOn && (
        <p className="mb-3 rounded-xl bg-amber-50 p-3 text-xs font-bold text-amber-800">رفع الصور مش متاح دلوقتي — ابعتها للدعم على واتساب لحد ما يتفعّل.</p>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {KINDS.map(({ kind, title, why, Icon }) => (
          <div key={kind} className="rounded-xl border border-gray-100 bg-gray-50/60 p-3">
            <p className="flex items-center gap-1.5 text-sm font-bold text-gray-800"><Icon size={16} className="text-gray-500" /> {title}</p>
            <p className="mt-0.5 text-[11px] text-gray-500">{why}</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {onFile[kind] && <span className="flex items-center gap-1 text-[11px] font-bold text-emerald-700"><CheckCircle2 size={14} /> عند المعهد</span>}
              <label className={`rounded-lg border px-3 py-1.5 text-xs font-bold ${!onFile.driveOn || busy ? 'cursor-not-allowed border-gray-200 text-gray-400' : 'cursor-pointer border-red-700 text-red-800 hover:bg-red-50'}`}>
                {busy === kind ? 'جاري الرفع…' : onFile[kind] ? 'تغيير الصورة' : 'ارفع الصورة'}
                <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" disabled={!onFile.driveOn || busy !== null}
                  onChange={event => { void upload(kind, event.target.files?.[0]); event.target.value = ''; }} />
              </label>
            </div>
            {message?.kind === kind && <p className={`mt-2 text-[11px] font-bold ${message.ok ? 'text-emerald-700' : 'text-red-700'}`}>{message.text}</p>}
          </div>
        ))}
      </div>
    </div>
  );
};
