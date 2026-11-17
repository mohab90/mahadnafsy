import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, HardDrive, Loader2, PlugZap, XCircle } from 'lucide-react';
import { mysqlAdmin } from '../../../lib/mysqlapi';
import { arabicReason } from '../../../lib/apiErrorText';

type Status = { configured: boolean; mode: 'service_account' | 'oauth' | null; account: string | null; folderId: string | null; missing: string[] };
type Step = { key: string; ok: boolean; warning?: boolean; message: string };
type TestResult = { ok: boolean; steps: Step[]; folder?: { name: string; sharedDrive: boolean } };

const STEP_TITLES: Record<string, string> = {
  config: 'المفاتيح على السيرفر',
  token: 'الدخول على جوجل',
  folder: 'الفولدر',
  upload: 'رفع صورة اختبار',
  read: 'قراءتها تاني',
  cleanup: 'مسح صورة الاختبار',
};
const MODE_TITLES = { service_account: 'حساب خدمة (Shared Drive)', oauth: 'حساب جوجل بتاع المعهد' } as const;

/**
 * «جوجل درايف»: where a client's photo and identity card go («تترفع علي جوجل درايف وتبقي علي
 * السيستم لينك فقط»). Shows whether Drive is set up and how; «اختبار الاتصال» uploads a 1-pixel
 * picture, reads it back and bins it, and says in Arabic which step failed and why.
 * The keys themselves are set on the server only (docs/GOOGLE_DRIVE_SETUP_AR.md).
 */
export function DriveSettingsSection() {
  const [status, setStatus] = useState<Status | null>(null);
  const [loadError, setLoadError] = useState('');
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<TestResult | null>(null);
  const [testError, setTestError] = useState('');

  useEffect(() => {
    mysqlAdmin.adminGet<Status>('/admin/drive/settings')
      .then(setStatus)
      .catch(error => setLoadError(arabicReason(error, 'تعذّر تحميل حالة جوجل درايف')));
  }, []);

  const test = async () => {
    setTesting(true);
    setResult(null);
    setTestError('');
    try { setResult(await mysqlAdmin.adminPost<TestResult>('/admin/drive/test', {})); } catch (error) {
      setTestError(arabicReason(error, 'تعذّر تشغيل اختبار الاتصال'));
    } finally { setTesting(false); }
  };

  if (loadError) return <p className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm font-bold text-red-700">{loadError}</p>;
  if (!status) return <p className="py-10 text-center text-sm text-gray-400">جاري التحميل…</p>;
  return (
    <div className="space-y-5" dir="rtl" data-testid="drive-settings">
      <div className={`flex items-start gap-3 rounded-2xl border p-4 ${status.configured ? 'border-emerald-200 bg-emerald-50' : 'border-amber-200 bg-amber-50'}`}>
        {status.configured ? <CheckCircle2 className="mt-0.5 shrink-0 text-emerald-600" /> : <PlugZap className="mt-0.5 shrink-0 text-amber-600" />}
        <div className="space-y-1 text-sm">
          <p className="font-extrabold text-gray-800">{status.configured ? 'جوجل درايف متضبط' : 'جوجل درايف مش متضبط لسه'}</p>
          {status.configured ? (
            <>
              <p className="text-xs text-gray-600">طريقة الرفع: <b>{status.mode ? MODE_TITLES[status.mode] : '—'}</b></p>
              {status.account && <p className="text-xs text-gray-600">حساب الخدمة: <b dir="ltr" className="font-mono">{status.account}</b> — ده الإيميل اللي الفولدر لازم يتشارك معاه.</p>}
              <p className="text-xs text-gray-600">رقم الفولدر: <b dir="ltr" className="font-mono">{status.folderId}</b></p>
              <p className="text-xs text-gray-500">«مضبوط» معناها إن المفاتيح موجودة بس — «اختبار الاتصال» هو اللي بيتأكد إن جوجل قابلها والرفع شغال فعلاً.</p>
            </>
          ) : (
            <>
              <p className="text-xs text-gray-700">
                {status.missing.includes('account') && 'ناقص حساب الرفع (حساب خدمة أو حساب جوجل بتاع المعهد). '}
                {status.missing.includes('folder') && 'ناقص رقم الفولدر اللي الصور هتتحط فيه.'}
              </p>
              <p className="text-xs text-gray-600">لحد ما يتضبط: العميل مش هيقدر يرفع صورته أو بطاقته من الموقع (هيتقاله يبعتها للدعم)، والموظف هيشوف إن الرفع مش متفعّل — ومفيش صورة بتتحفظ جوه السيستم.</p>
              <p className="text-xs text-gray-600">خطوات التجهيز للمالك موجودة في ورقة «تجهيز جوجل درايف» — بعدها بنحط المفاتيح على السيرفر.</p>
            </>
          )}
        </div>
      </div>

      <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-3">
          <HardDrive className="text-sky-600" size={20} />
          <div className="flex-1 text-sm">
            <p className="font-extrabold text-gray-800">اختبار الاتصال</p>
            <p className="text-xs text-gray-500">بيرفع صورة صغيرة جداً (نقطة واحدة) على الفولدر، ويقراها تاني، ويشيلها — ويقولك بالظبط إيه اللي وقف لو فيه مشكلة.</p>
          </div>
          <button onClick={() => void test()} disabled={testing}
            className="flex items-center gap-2 rounded-xl bg-sky-600 px-4 py-2 text-sm font-bold text-white hover:bg-sky-700 disabled:opacity-50">
            {testing && <Loader2 size={14} className="animate-spin" />} {testing ? 'جاري الاختبار…' : 'اختبار الاتصال'}
          </button>
        </div>

        {testError && <p className="mt-3 rounded-xl bg-red-50 p-3 text-xs font-bold text-red-700">{testError}</p>}
        {result && (
          <div className="mt-4 space-y-2" data-testid="drive-test-result">
            <p className={`rounded-xl p-3 text-sm font-extrabold ${result.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800'}`}>
              {result.ok ? '✓ الاتصال شغال — الصور هتترفع على جوجل درايف والسيستم هيحتفظ باللينك بس.' : '✗ الاتصال مش شغال — شوف الخطوة اللي وقفت تحت.'}
            </p>
            <ol className="space-y-1.5">
              {result.steps.map(step => (
                <li key={step.key} className="flex items-start gap-2 rounded-xl border border-gray-100 bg-gray-50/60 px-3 py-2 text-xs">
                  {!step.ok ? <XCircle size={16} className="mt-0.5 shrink-0 text-red-600" />
                    : step.warning ? <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-500" />
                      : <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-emerald-600" />}
                  <span><b className="text-gray-800">{STEP_TITLES[step.key] || step.key}:</b> <span className="text-gray-700">{step.message}</span></span>
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>
    </div>
  );
}
