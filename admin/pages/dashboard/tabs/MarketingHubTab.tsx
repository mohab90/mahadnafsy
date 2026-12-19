import React, { Suspense, lazy, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Megaphone, Zap, BarChart3, Tag, CheckCircle, X, Hash, Copy, Award, ArrowUpRight, ArrowDownRight, type LucideIcon,
} from 'lucide-react';
import { SegmentationTab } from './marketing-hub-sections/SegmentationTab';
import { SocialPostsPanel } from './marketing-hub-sections/SocialPostsPanel';
import { GoogleAnalyticsPanel } from './marketing-hub-sections/GoogleAnalyticsPanel';
import { SiteOffersPanel } from './marketing-hub-sections/SiteOffersPanel';
import { DailyAdSpendCard } from './marketing-hub-sections/DailyAdSpendCard';
const AutomationTab = lazy(() => import('./AutomationTab'));
import { useSiteData } from '../../../context/SiteDataContext';
import {
  DISCOUNT_RULE_TYPE_LABEL, discountRuleActive, discountRuleCode, discountRuleOverCap, discountRuleTarget, discountRuleValueLabel,
} from '../../../lib/discountRuleView';
import { MAX_OFFER_DISCOUNT_PERCENT } from '../../../../shared/siteOffers';
import { isTabKey } from '../navigation';
import { useAccess } from '../../../hooks/useAccess';
import { ReportPage, TeamReport } from '../../../components/reports/ReportPage';
import { useReportRange } from './management/reportKit';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;
type SubTab = 'overview' | 'offers' | 'automation' | 'posts' | 'analytics';

interface Props { notify: NotifyFn; }

/**
 * مركز التسويق: four sections, each with a job (4 Nov 2026, «سيب فقط نظرة عامة، الخصومات، الأتوميشن، الشرائح — الباقي شيله»). The leads list, the campaigns, the
 * notifications and the performance tabs are gone: the leads have their own screens, the campaigns and the inbox have theirs, and the performance tab drew what the overview
 * now draws from the server. The automation section is the real automation page — it was a switch panel that sent nothing. Since 25 Nov 2026 three views (below).
 */
function pct(val: number, total: number) {
  return total === 0 ? 0 : Math.min(100, Math.round((val / total) * 100));
}

// ── ProgressBar Component ──────────────────────────────────────────────────
const ProgressBar: React.FC<{ value: number; max: number; color?: string; height?: string }> = ({
  value, max, color = 'bg-rose-400', height = 'h-2',
}) => {
  const p = pct(value, max);
  const c = p >= 100 ? 'bg-green-500' : p >= 60 ? color : p >= 30 ? 'bg-yellow-400' : 'bg-red-400';
  return (
    <div className={`w-full ${height} bg-gray-100 rounded-full overflow-hidden`}>
      <div className={`${c} h-full rounded-full transition-all duration-500`} style={{ width: `${p}%` }} />
    </div>
  );
};

// ── StatCard Component ─────────────────────────────────────────────────────
const StatCard: React.FC<{
  label: string; value: string | number; sub?: string;
  icon: React.ElementType; color: string; bg: string;
  trend?: number;
}> = ({ label, value, sub, icon: Icon, color, bg, trend }) => (
  <div className={`${bg} rounded-2xl p-4`}>
    <div className="flex items-start justify-between mb-2">
      <Icon size={18} className={`${color} opacity-70`} />
      {trend !== undefined && (
        <span className={`text-xs font-bold flex items-center gap-0.5 ${trend >= 0 ? 'text-green-600' : 'text-red-500'}`}>
          {trend >= 0 ? <ArrowUpRight size={11} /> : <ArrowDownRight size={11} />}
          {Math.abs(trend)}%
        </span>
      )}
    </div>
    <div className={`text-2xl font-black ${color}`}>{value}</div>
    <div className="text-xs font-medium text-gray-700 mt-0.5">{label}</div>
    {sub && <div className="text-xs text-gray-400 mt-0.5">{sub}</div>}
  </div>
);

// Each section keeps the permission it was reached with: the automation page is the one door to the automation rules now (it left the menu, 4 Nov 2026), so whoever holds
// only manage_automation opens the hub and sees that section alone.
// 25 Nov 2026 («مش عاوز يبقي فيها تابات كتير»): three views. «التقارير والأداء» is the department's report in the frame of every section (GET /api/admin/team-hub/marketing:
// the sources ranked with their leads, contact, interest, conversion and their clients' money; the period's cards, the leads day by day, the lead's path, and the
// marketing spend and cost per lead for whoever reads the books). «الخصومات» and «الشرائح» are one view, «العروض والشرائح» — the offers and who they are for.
const SUB_TABS: { key: SubTab; label: string; icon: LucideIcon; permission: string }[] = [
  { key: 'overview', label: 'التقارير والأداء', icon: BarChart3, permission: 'manage_channel_settings' },
  { key: 'analytics', label: 'جوجل أناليتكس', icon: BarChart3, permission: 'manage_channel_settings' },
  { key: 'posts', label: 'النشر والجدولة', icon: Megaphone, permission: 'manage_channel_settings' },
  { key: 'offers', label: 'العروض والشرائح', icon: Tag, permission: 'manage_channel_settings' },
  { key: 'automation', label: 'الأتوميشن', icon: Zap, permission: 'manage_automation' },
];
// The addresses of the two views that are one now.
const OLD_PARAM: Record<string, SubTab> = { discounts: 'offers', segmentation: 'offers' };

const MarketingHubTab: React.FC<Props> = ({ notify }) => {
  const { discounts, courses, bundles, therapists } = useSiteData();
  const navigate = useNavigate();
  const { can } = useAccess();
  const sections = useMemo(() => SUB_TABS.filter(tab => can(tab.permission)), [can]);
  // /dashboard/marketing_hub/automation (the old address of the automation page redirects there) opens that section.
  const { param } = useParams<{ param?: string }>();
  const [chosen, setChosen] = useState<SubTab>(SUB_TABS.some(tab => tab.key === param) ? param as SubTab : OLD_PARAM[String(param)] || 'overview');
  const period = useReportRange();
  // A spend filed from the card reads again on the report beneath it.
  const [spendSaved, setSpendSaved] = useState(0);
  const activeSubTab = (sections.find(tab => tab.key === chosen) || sections[0])?.key;

  const activeDiscounts = useMemo(() => discounts.filter(discountRuleActive), [discounts]);
  const totalDiscountUsage = discounts.reduce((s, d) => s + (d.usageCount || 0), 0);
  const discountAnalytics = useMemo(() => ({
    topUsed: [...discounts].sort((a, b) => (b.usageCount || 0) - (a.usageCount || 0)).slice(0, 5),
  }), [discounts]);

  return (
    <ReportPage icon={Megaphone} title="مركز التسويق الشامل" subtitle="المصادر والتحويل والتكلفة · العروض والشرائح · الأتوميشن" accent="pink"
      period={period} showPeriod={activeSubTab === 'overview' || activeSubTab === 'analytics'} views={sections} view={activeSubTab} onView={key => setChosen(key as SubTab)}>
      {activeSubTab === 'analytics' && <GoogleAnalyticsPanel period={period} />}
      {activeSubTab === 'posts' && <SocialPostsPanel notify={notify} />}
      {activeSubTab === 'overview' && can('manage_financial') && <DailyAdSpendCard notify={notify} onSaved={() => setSpendSaved(value => value + 1)} />}
      {activeSubTab === 'overview' && <TeamReport dept="marketing" key={spendSaved} period={period} />}

      {/* ════════════════════ DISCOUNTS ════════════════════ */}
      {activeSubTab === 'offers' && (
        <div className="space-y-5">

          <SiteOffersPanel notify={notify} />

          {/* Stats row */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <StatCard label="إجمالي الكوبونات" value={discounts.length} icon={Tag} color="text-rose-600" bg="bg-rose-50" />
            <StatCard label="كوبونات نشطة" value={activeDiscounts.length} icon={CheckCircle} color="text-green-600" bg="bg-green-50" />
            <StatCard label="إجمالي الاستخدامات" value={totalDiscountUsage} icon={Hash} color="text-indigo-600" bg="bg-indigo-50" />
            <StatCard label="متوقف" value={discounts.filter(d => !discountRuleActive(d)).length} icon={X} color="text-gray-500" bg="bg-gray-50" />
          </div>

          {/* Top used discounts chart */}
          {discountAnalytics.topUsed.length > 0 && (
            <div className="bg-white border border-gray-200 rounded-2xl shadow-sm p-4">
              <h3 className="font-bold text-gray-800 mb-3 flex items-center gap-1.5">
                <Award size={16} className="text-amber-500" /> أكثر الكوبونات استخداماً
              </h3>
              <div className="space-y-3">
                {discountAnalytics.topUsed.map((d, idx) => (
                  <div key={d.id} className="flex items-center gap-3">
                    <span className="text-sm font-mono text-gray-400 w-4">{idx + 1}.</span>
                    <span className="font-mono font-bold text-indigo-600 w-28">{discountRuleCode(d) || <span className="font-sans text-xs text-gray-400">تلقائي</span>}</span>
                    <span className="text-xs bg-indigo-50 text-indigo-600 px-2 py-0.5 rounded w-16 text-center">
                      {discountRuleValueLabel(d)}
                    </span>
                    <div className="flex-1">
                      <ProgressBar value={d.usageCount || 0} max={discountAnalytics.topUsed[0]?.usageCount || 1} color="bg-rose-400" height="h-2.5" />
                    </div>
                    <span className="text-sm font-bold text-gray-700 w-12 text-left">{d.usageCount || 0}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Full discounts table */}
          <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
            <div className="px-4 py-3 border-b border-gray-100 flex items-center justify-between">
              <h3 className="font-bold text-gray-800 flex items-center gap-2">
                <Tag size={16} className="text-rose-500" /> قواعد الخصم (التسويق ← الخصومات)
              </h3>
              <div className="flex items-center gap-2">
                <span className="text-xs text-green-600 font-semibold">{activeDiscounts.length} نشط</span>
                <span className="text-xs text-gray-400">/ {discounts.length} إجمالي</span>
              </div>
            </div>
            {/* Two kinds of code live side by side: these rules (the older, a tenant setting — automatic or coded, no usage counter) and
                «كوبونات الدفع» (the promo_codes table, with a usage counter) on الخصومات. Said here so nobody reads this list as all of them. */}
            <p className="px-4 pt-2 text-[11px] text-gray-500">
              دي قواعد الخصم (النظام القديم): خصم تلقائي على السعر أو كود من غير عدّاد استخدام. «كوبونات الدفع» اللي ليها عدّاد استخدام نظام تاني في صفحة الخصومات.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-gray-500 text-xs">
                  <tr>
                    <th className="text-right p-3 font-medium">الكود</th>
                    <th className="text-center p-3 font-medium">النوع</th>
                    <th className="text-center p-3 font-medium">القيمة</th>
                    <th className="text-center p-3 font-medium">الاستخدامات</th>
                    <th className="text-center p-3 font-medium">الحد الأقصى</th>
                    <th className="text-center p-3 font-medium">الاستخدام</th>
                    <th className="text-center p-3 font-medium">الحالة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {discounts.length === 0 ? (
                    <tr><td colSpan={7} className="p-8 text-center text-gray-400">لا كوبونات مضافة بعد</td></tr>
                  ) : discounts.map(d => {
                    const usagePct = d.usageLimit ? pct(d.usageCount || 0, d.usageLimit) : 0;
                    const code = discountRuleCode(d);
                    const target = discountRuleTarget(d, { courses, bundles, therapists });
                    const active = discountRuleActive(d);
                    return (
                      <tr key={d.id} className={`hover:bg-gray-50 transition-colors ${!active ? 'opacity-60' : ''}`}>
                        <td className="p-3">
                          <div className="flex items-center gap-2">
                            {code ? (
                              <>
                                <span className="font-mono font-bold text-indigo-600">{code}</span>
                                <button onClick={() => { navigator.clipboard?.writeText(code).then(() => notify('success', 'تم نسخ الكود'), () => notify('info', code)); }}
                                  className="text-gray-400 hover:text-gray-600">
                                  <Copy size={12} />
                                </button>
                              </>
                            ) : <span className="text-xs text-gray-500">تلقائي — من غير كود</span>}
                          </div>
                          {d.label && <span className="block text-xs text-gray-500">{d.label}</span>}
                        </td>
                        <td className="p-3 text-center">
                          <span className="text-xs px-2 py-0.5 rounded-full bg-purple-100 text-purple-700">{DISCOUNT_RULE_TYPE_LABEL[d.type] || d.type}</span>
                          {target.label && <span className={`block text-xs mt-0.5 ${target.missing ? 'text-red-600 font-bold' : 'text-gray-500'}`}>{target.label}</span>}
                        </td>
                        <td className="p-3 text-center font-semibold">
                          {discountRuleValueLabel(d)}
                          {discountRuleOverCap(d) && <span className="block text-[10px] font-bold text-red-600">فوق أقصى خصم {MAX_OFFER_DISCOUNT_PERCENT}%</span>}
                        </td>
                        <td className="p-3 text-center font-bold">{d.usageCount ?? 0}</td>
                        <td className="p-3 text-center text-gray-500">{d.usageLimit ?? '∞'}</td>
                        <td className="p-3 text-center w-24">
                          {d.usageLimit ? (
                            <div className="space-y-0.5">
                              <ProgressBar value={d.usageCount || 0} max={d.usageLimit} color="bg-indigo-400" height="h-1.5" />
                              <span className="text-xs text-gray-400">{usagePct}%</span>
                            </div>
                          ) : <span className="text-xs text-gray-300">غير محدود</span>}
                        </td>
                        <td className="p-3 text-center">
                          {active
                            ? <span className="bg-green-100 text-green-700 text-xs px-2 py-0.5 rounded-full font-medium">نشط</span>
                            : <span className="bg-gray-100 text-gray-500 text-xs px-2 py-0.5 rounded-full">متوقف</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {activeSubTab === 'automation' && (
        <Suspense fallback={<div className="flex justify-center py-16"><div className="h-8 w-8 animate-spin rounded-full border-b-2 border-rose-600" /></div>}>
          <AutomationTab notify={notify} setActiveTab={tab => { if (isTabKey(tab)) navigate(`/dashboard/${tab}`); }} />
        </Suspense>
      )}

      {activeSubTab === 'offers' && <SegmentationTab notify={notify} />}
    </ReportPage>
  );
};

export default MarketingHubTab;
