import React, { useCallback, useEffect, useState } from 'react';
import { BadgeCheck, CalendarDays, CreditCard, Receipt, Wallet } from 'lucide-react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { CRM_CHANGED_EVENT } from '../../../../lib/crmChanged';
import { useSiteData } from '../../../../context/SiteDataContext';
import { useFxRates } from './useFxRates';
import { CAIRO_TIME_ZONE } from '../../../../../shared/cairoDate';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

/** GET /api/admin/branch-books/summary: the branch's two boxes and its current month, worked out and scoped by the server. */
type Summary = {
  branch: 'DAQQI' | 'TAGAMOA'; branchLabel: string; month: string; from: string; to: string;
  boxes: { cash: { method: string; balance: number }; visa: { method: string; balance: number } };
  bookings: { count: number }; received: { total: number; count: number };
  certificates: { total: number; count: number }; expenses: { total: number; count: number };
};

const BranchExpensesSection = React.lazy(() => import('./BranchExpensesSection'));
const PaymentReviewPanel = React.lazy(() => import('./PaymentReviewPanel').then(module => ({ default: module.PaymentReviewPanel })));

const egp = (value: number) => `${Math.round(value).toLocaleString('ar-EG-u-nu-latn')} ج.م`;
const monthName = (month: string) => new Date(`${month}-15T12:00:00Z`).toLocaleDateString('ar-EG-u-nu-latn', { month: 'long', year: 'numeric', timeZone: CAIRO_TIME_ZONE });

/**
 * «حسابات الفرع» for the Dokki and Tagamoa managers (22 Nov 2026: «عندهم صلاحيات كتير وده غلط»). At the top only the branch's cash box and visa box; under them the branch's
 * current month — bookings, course money received, expenses; certificate money is a line of its own, it is not course money. No company figure, no other box, no report, and
 * nothing to link or approve. The Dokki manager's check of the desk boxes against the receipts stays below.
 */
export default function BranchBooksSummary({ notify }: { notify: NotifyFn }) {
  const { content, setContentValue, reloadSubscribers, authUser } = useSiteData();
  const { sarRate, usdRate } = useFxRates(content, setContentValue, notify);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    mysqlAdmin.adminGet<Summary>('/admin/branch-books/summary')
      .then(answer => { setSummary(answer); setFailed(false); })
      .catch(() => setFailed(true));
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onChanged = () => { clearTimeout(timer); timer = setTimeout(load, 400); };
    window.addEventListener(CRM_CHANGED_EVENT, onChanged);
    return () => { clearTimeout(timer); window.removeEventListener(CRM_CHANGED_EVENT, onChanged); };
  }, [load]);

  if (failed) return <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-center text-sm font-bold text-red-700" dir="rtl">تعذر تحميل حسابات الفرع — جرّب تحدّث الصفحة.</div>;
  if (!summary) return <div className="flex items-center justify-center py-16"><span className="h-6 w-6 animate-spin rounded-full border-2 border-emerald-500 border-t-transparent" /></div>;

  const boxes = [
    { key: 'cash', label: summary.boxes.cash.method, balance: summary.boxes.cash.balance, icon: Wallet },
    { key: 'visa', label: summary.boxes.visa.method, balance: summary.boxes.visa.balance, icon: CreditCard },
  ];
  const figures = [
    { key: 'bookings', label: 'عدد الحجوزات', value: summary.bookings.count.toLocaleString('ar-EG-u-nu-latn'), note: 'حجوزات الكورسات الجديدة في الشهر', icon: BadgeCheck },
    { key: 'received', label: 'الفلوس المستلمة', value: egp(summary.received.total), note: `${summary.received.count.toLocaleString('ar-EG-u-nu-latn')} دفعة كورسات`, icon: Receipt },
    { key: 'expenses', label: 'مصروفات الفرع', value: egp(summary.expenses.total), note: `${summary.expenses.count.toLocaleString('ar-EG-u-nu-latn')} مصروف`, icon: Wallet },
  ];

  return (
    <div className="space-y-5" dir="rtl">
      <div>
        <h2 className="text-xl font-black text-gray-900">حسابات فرع {summary.branchLabel}</h2>
        <p className="text-xs text-gray-500">الخزنة والفيزا الآن، وملخص شهر {monthName(summary.month)} لفرعك بس.</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2" data-testid="branch-boxes">
        {boxes.map(({ key, label, balance, icon: Icon }) => (
          <article key={key} className="flex items-center gap-4 rounded-3xl border border-emerald-200 bg-emerald-50 p-5 shadow-sm">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-white text-emerald-700"><Icon size={22} /></span>
            <div>
              <p className="text-xs font-bold text-emerald-800">رصيد {label}</p>
              <p className="text-2xl font-black text-emerald-900">{egp(balance)}</p>
            </div>
          </article>
        ))}
      </div>

      <section className="space-y-3">
        <h3 className="flex items-center gap-2 text-sm font-extrabold text-gray-700"><CalendarDays size={16} /> الشهر الحالي ({monthName(summary.month)})</h3>
        <div className="grid gap-3 sm:grid-cols-3" data-testid="branch-month">
          {figures.map(({ key, label, value, note, icon: Icon }) => (
            <article key={key} className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
              <div className="mb-1 flex items-center gap-2 text-xs font-bold text-gray-500"><Icon size={14} /> {label}</div>
              <p className="text-xl font-black text-gray-900">{value}</p>
              <p className="text-[11px] text-gray-400">{note}</p>
            </article>
          ))}
        </div>
        <p className="text-xs text-gray-500">فلوس الشهادات في الشهر ده (مش محسوبة في فلوس الكورسات فوق): <strong className="text-gray-700">{egp(summary.certificates.total)}</strong></p>
      </section>

      <section className="space-y-3" data-testid="branch-expenses">
        <h3 className="text-sm font-extrabold text-gray-700">مصروفات فرع {summary.branchLabel}</h3>
        <React.Suspense fallback={<div className="flex items-center justify-center py-10"><span className="h-6 w-6 animate-spin rounded-full border-2 border-emerald-500 border-t-transparent" /></div>}>
          <BranchExpensesSection branch={summary.branch} notify={notify} />
        </React.Suspense>
      </section>

      {summary.branch === 'DAQQI' && (
        <section className="space-y-3">
          <h3 className="text-sm font-extrabold text-gray-700">مراجعة دفعات خزنة الدقي وفيزا الدقي</h3>
          <React.Suspense fallback={<div className="flex items-center justify-center py-10"><span className="h-6 w-6 animate-spin rounded-full border-2 border-emerald-500 border-t-transparent" /></div>}>
            <PaymentReviewPanel notify={notify} branchFilter="daqqi" showFigures={false} reloadSubscribers={reloadSubscribers} actorEmail={authUser?.email} sarRate={sarRate} usdRate={usdRate} />
          </React.Suspense>
        </section>
      )}
    </div>
  );
}
