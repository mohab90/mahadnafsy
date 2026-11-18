import StaffTodayStrip from './StaffTodayStrip';
import StaffTimelineChart from './StaffTimelineChart';
import StaffRankCard from './StaffRankCard';
import StaffAchievements from './StaffAchievements';
import StaffEmployeeFilePanel from './StaffEmployeeFilePanel';
import { fmtMoney as fmtMoneyEgp, fmtNum, monthLabel, type StaffProfileData } from './types';

type Notify = (type: 'success' | 'error' | 'info', text: string) => void;

/** The lifetime record — the «ورقة الموظف» summary line. */
export function lifetimeCards(profile: StaffProfileData) {
  return [
    { label: 'إجمالي الإيراد المحقق', value: fmtMoneyEgp(profile.lifetime.revenue), hint: `${fmtNum(profile.lifetime.bookings)} حجز` },
    { label: 'إجمالي المكالمات', value: fmtNum(profile.lifetime.calls), hint: 'منذ الانضمام' },
    {
      label: 'معدل التحويل',
      value: profile.lifetime.leads > 0 ? `${Math.round((profile.lifetime.converted / profile.lifetime.leads) * 100)}%` : '—',
      hint: `${fmtNum(profile.lifetime.converted)} من ${fmtNum(profile.lifetime.leads)} ليد`,
    },
    { label: 'أكبر عملية بيع', value: fmtMoneyEgp(profile.lifetime.biggestSale), hint: profile.lifetime.bestMonth ? `أفضل شهر: ${monthLabel(profile.lifetime.bestMonth.ym)}` : '—' },
  ];
}

type Props = { staffId: string; staffName: string; profile: StaffProfileData | null; loading: boolean; error: string; notify: Notify };

/** OVERVIEW TAB — the professional at-a-glance profile. */
export default function StaffOverviewTab({ staffId, staffName, profile, loading, error, notify }: Props) {
  return (
    <div className="space-y-6">
      {loading ? (
        <div className="py-20 text-center">
          <span className="inline-block h-7 w-7 animate-spin rounded-full border-2 border-primary-200 border-t-primary-600" />
          <p className="mt-3 text-sm text-gray-400">جاري تحميل ملف الأداء...</p>
        </div>
      ) : error ? (
        <div className="rounded-2xl border border-red-100 bg-red-50 p-5 text-sm font-bold text-red-700">
          {error}
        </div>
      ) : profile ? (
        <>
          <StaffTodayStrip data={profile} />

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {lifetimeCards(profile).map(card => (
              <div key={card.label} className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
                <p className="text-[11px] font-bold text-gray-400">{card.label}</p>
                <p className="mt-1 text-xl font-black text-gray-900">{card.value}</p>
                <p className="mt-0.5 text-[11px] text-gray-400">{card.hint}</p>
              </div>
            ))}
          </div>

          <StaffTimelineChart timeline={profile.timeline} />

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <StaffRankCard data={profile} />
            <StaffAchievements data={profile} />
          </div>

          <StaffEmployeeFilePanel staffId={staffId} staffName={staffName} notify={notify} />
        </>
      ) : null}
    </div>
  );
}
