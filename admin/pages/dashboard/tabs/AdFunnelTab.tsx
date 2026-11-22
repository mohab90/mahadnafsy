import { useCallback, useEffect, useState } from 'react';
import { Megaphone, RefreshCw } from 'lucide-react';
import { adminAuthHeaders } from '../../../lib/adminAuthHeaders';
import { cairoDateOnly, cairoDaysAgo } from '../../../../shared/cairoDate';

/**
 * «مسار زوار الإعلانات»: where the visitors an ad brings stop (api/lib/adFunnel.js, GET /api/admin/ad-funnel), counted by the server — one visit counts once per step.
 * Made after an ad on «مسار علم النفس المتكامل» brought 1000+ visitors and not one registration (22 Nov 2026). Admin only, like the report's route.
 */

export type FunnelCounts = Record<string, number>;
export type FunnelReport = {
  steps: { key: string; label: string }[];
  total: FunnelCounts;
  byCampaign: { campaign: string; counts: FunnelCounts }[];
  byDay: { day: string; counts: FunnelCounts }[];
  byApp: { inApp: string; counts: FunnelCounts }[];
  campaign: string | null;
};

const APP_LABEL: Record<string, string> = { fb: 'متصفح فيسبوك', ig: 'متصفح إنستجرام', none: 'متصفح عادي' };
const RANGES: [number, string][] = [[7, 'آخر 7 أيام'], [14, 'آخر 14 يوم'], [30, 'آخر 30 يوم'], [90, 'آخر 90 يوم']];
const NO_CAMPAIGN = 'بدون حملة (زيارات عادية)';
const nf = new Intl.NumberFormat('en-US');
const campaignName = (campaign: string) => campaign || NO_CAMPAIGN;
const percent = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : '—');

type ViewProps = {
  report: FunnelReport | null;
  days: number;
  loading: boolean;
  error: string;
  onDays: (days: number) => void;
  onCampaign: (campaign: string | null) => void;
  onReload: () => void;
};

/** The screen without its fetching, so it can be drawn from a report as it is. */
export function AdFunnelView({ report, days, loading, error, onDays, onCampaign, onReload }: ViewProps) {
  const chain = (report?.steps || []).filter(step => step.key !== 'lead');
  const counts = (report && (report.campaign !== null ? report.byCampaign.find(row => row.campaign === report.campaign)?.counts : report.total)) || {};
  const landed = counts.landed || 0;
  return (
    <div className="space-y-5" dir="rtl">
      <div className="rounded-2xl bg-gradient-to-l from-rose-600 to-pink-600 p-5 text-white">
        <h2 className="flex items-center gap-2 text-xl font-bold"><Megaphone size={22} /> مسار زوار الإعلانات</h2>
        <p className="mt-1 text-sm text-white/85">كل زائر بيتعد مرة واحدة في كل خطوة. مفيش أسماء ولا أرقام تليفونات هنا — الزائر بيتربط بحساب بس بعد ما يسجّل. البيانات بتتمسح بعد 90 يوم.</p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {RANGES.map(([value, label]) => (
          <button key={value} type="button" onClick={() => onDays(value)} aria-pressed={days === value}
            className={`min-h-[40px] rounded-xl px-3 text-sm font-bold ${days === value ? 'bg-rose-600 text-white' : 'border border-gray-200 bg-white text-gray-700'}`}>{label}</button>
        ))}
        <button type="button" onClick={onReload} disabled={loading} className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 text-sm font-bold text-gray-700 disabled:opacity-50">
          <RefreshCw size={15} className={loading ? 'animate-spin' : ''} /> تحديث
        </button>
        {report?.campaign !== null && report?.campaign !== undefined ? (
          <button type="button" onClick={() => onCampaign(null)} className="min-h-[40px] rounded-xl bg-rose-50 px-3 text-sm font-bold text-rose-700">
            الحملة: {campaignName(report.campaign)} — عرض الكل
          </button>
        ) : null}
      </div>

      {error ? <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-bold text-red-700">{error}</p> : null}
      {!report && !error ? <p className="py-10 text-center text-sm text-gray-500">جارٍ التحميل...</p> : null}

      {report ? (
        <>
          <section className="rounded-2xl border border-gray-200 bg-white p-5">
            <h3 className="mb-1 text-sm font-bold text-gray-800">الخطوات {report.campaign !== null ? `— ${campaignName(report.campaign)}` : '— كل الحملات'}</h3>
            <p className="mb-4 text-xs text-gray-400">النسبة من اللي دخلوا الصفحة. اللي كانوا مسجّلين دخول بالفعل بيعدّوا مباشرة من «ضغط اشتري» لصفحة الدفع، فرقم خطوة ممكن يزيد عن اللي قبلها.</p>
            {landed === 0 ? <p className="py-6 text-center text-sm text-gray-500">مفيش زيارات في المدة دي.</p> : (
              <ol className="space-y-2">
                {chain.map((step, index) => {
                  const n = counts[step.key] || 0;
                  const before = index > 0 ? counts[chain[index - 1].key] || 0 : 0;
                  const lost = index > 0 && before > n ? before - n : 0;
                  return (
                    <li key={step.key} className="rounded-xl bg-gray-50 p-3">
                      <div className="flex items-baseline justify-between gap-2 text-sm">
                        <span className="font-bold text-gray-800">{index + 1}. {step.label}</span>
                        <span className="font-black tabular-nums text-gray-900">{nf.format(n)} <span className="text-xs font-bold text-gray-500">({percent(n, landed)})</span></span>
                      </div>
                      <div className="mt-2 h-2 overflow-hidden rounded-full bg-gray-200"><div className="h-full rounded-full bg-rose-500" style={{ width: `${Math.min(100, landed ? (n / landed) * 100 : 0)}%` }} /></div>
                      {lost > 0 ? <p className="mt-1 text-xs font-bold text-rose-700">وقفوا هنا: {nf.format(lost)} ({percent(lost, before)} من اللي قبلها)</p> : null}
                    </li>
                  );
                })}
              </ol>
            )}
            <p className="mt-4 rounded-xl bg-amber-50 p-3 text-xs font-bold leading-relaxed text-amber-900">
              «سجّل بياناتك في النموذج»: {nf.format(counts.lead || 0)} زائر ({percent(counts.lead || 0, landed)}) — ده فرع جانبي مش من سلسلة الشراء. و«دفع بالكارت» بس بيتعد لما الزائر يرجع من صفحة الدفع الناجحة؛ اللي بيدفع بتحويل بيتعد عند رفع الإيصال.
            </p>
          </section>

          <section className="rounded-2xl border border-gray-200 bg-white p-5">
            <h3 className="mb-3 text-sm font-bold text-gray-800">لكل حملة</h3>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-right text-sm">
                <thead><tr className="border-b border-gray-100 text-xs text-gray-500">
                  <th className="py-2 pe-3 font-bold">الحملة</th>
                  {report.steps.map(step => <th key={step.key} className="px-2 py-2 font-bold">{step.label}</th>)}
                </tr></thead>
                <tbody>
                  {report.byCampaign.map(row => (
                    <tr key={row.campaign || 'none'} className="border-b border-gray-50">
                      <td className="py-2 pe-3"><button type="button" onClick={() => onCampaign(row.campaign)} className="font-bold text-rose-700 underline-offset-2 hover:underline">{campaignName(row.campaign)}</button></td>
                      {report.steps.map(step => <td key={step.key} className="px-2 py-2 tabular-nums">{nf.format(row.counts[step.key] || 0)}</td>)}
                    </tr>
                  ))}
                  {report.byCampaign.length === 0 ? <tr><td colSpan={report.steps.length + 1} className="py-6 text-center text-gray-500">مفيش زيارات في المدة دي.</td></tr> : null}
                </tbody>
              </table>
            </div>
          </section>

          <section className="rounded-2xl border border-gray-200 bg-white p-5">
            <h3 className="mb-3 text-sm font-bold text-gray-800">لكل يوم {report.campaign !== null ? `— ${campaignName(report.campaign)}` : '— كل الحملات'}</h3>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-right text-sm">
                <thead><tr className="border-b border-gray-100 text-xs text-gray-500">
                  <th className="py-2 pe-3 font-bold">اليوم</th>
                  {report.steps.map(step => <th key={step.key} className="px-2 py-2 font-bold">{step.label}</th>)}
                </tr></thead>
                <tbody>
                  {report.byDay.map(row => (
                    <tr key={row.day} className="border-b border-gray-50">
                      <td className="whitespace-nowrap py-2 pe-3 font-bold tabular-nums" dir="ltr">{row.day}</td>
                      {report.steps.map(step => <td key={step.key} className="px-2 py-2 tabular-nums">{nf.format(row.counts[step.key] || 0)}</td>)}
                    </tr>
                  ))}
                  {report.byDay.length === 0 ? <tr><td colSpan={report.steps.length + 1} className="py-6 text-center text-gray-500">مفيش زيارات في المدة دي.</td></tr> : null}
                </tbody>
              </table>
            </div>
          </section>

          <section className="rounded-2xl border border-gray-200 bg-white p-5">
            <h3 className="mb-1 text-sm font-bold text-gray-800">حسب المتصفح</h3>
            <p className="mb-3 text-xs text-gray-400">زوار الإعلانات بيفتحوا غالباً من جوه فيسبوك وإنستجرام. لو الفرق كبير في إنشاء الحساب بين المتصفح ده والعادي، المشكلة في المتصفح نفسه.</p>
            <div className="grid gap-2 sm:grid-cols-3">
              {report.byApp.map(row => (
                <div key={row.inApp} className="rounded-xl bg-gray-50 p-3 text-sm">
                  <p className="font-bold text-gray-800">{APP_LABEL[row.inApp] || 'متصفح آخر'}</p>
                  <p className="mt-1 text-xs text-gray-600">دخلوا: <b className="tabular-nums">{nf.format(row.counts.landed || 0)}</b> — ضغطوا اشتري: <b className="tabular-nums">{nf.format(row.counts.buy_click || 0)}</b></p>
                  <p className="text-xs text-gray-600">أنهوا إنشاء الحساب: <b className="tabular-nums">{nf.format(row.counts.signup_done || 0)}</b> ({percent(row.counts.signup_done || 0, row.counts.landed || 0)})</p>
                </div>
              ))}
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}

export default function AdFunnelTab() {
  const [days, setDays] = useState(14);
  const [campaign, setCampaign] = useState<string | null>(null);
  const [report, setReport] = useState<FunnelReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const query = new URLSearchParams({ from: cairoDaysAgo(days - 1), to: cairoDateOnly() });
      if (campaign !== null) query.set('campaign', campaign);
      const res = await fetch(`/api/admin/ad-funnel?${query}`, { credentials: 'include', headers: adminAuthHeaders() });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذّر تحميل المسار');
      setReport(data as FunnelReport);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر تحميل المسار');
    } finally {
      setLoading(false);
    }
  }, [days, campaign]);

  useEffect(() => { void load(); }, [load]);

  return <AdFunnelView report={report} days={days} loading={loading} error={error} onDays={setDays} onCampaign={setCampaign} onReload={() => { void load(); }} />;
}
