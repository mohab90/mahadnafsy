import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { BadgeCheck, CalendarDays, CreditCard, Plus, Receipt, Smartphone, Wallet, Zap } from 'lucide-react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { CRM_CHANGED_EVENT } from '../../../../lib/crmChanged';
import { useSiteData } from '../../../../context/SiteDataContext';
import { useRememberedState } from '../../../../lib/rememberedState';
import { useFxRates } from './useFxRates';
import { useExpenseState } from './useExpenseState';
import { useIncomeForm } from './useIncomeForm';
import { CAIRO_TIME_ZONE } from '../../../../../shared/cairoDate';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

type Period = { key: string; label: string; from: string; to: string };
type Wallet = { total: number; count: number; pending: number; pendingCount: number };

/** GET /api/admin/branch-books/summary: the branch's two boxes, its current month, and its wallets' income for the period asked — worked out and scoped by the server. */
type Summary = {
  branch: 'DAQQI' | 'TAGAMOA'; branchLabel: string; month: string; from: string; to: string;
  boxes: { cash: { method: string; balance: number }; visa: { method: string; balance: number } };
  bookings: { count: number }; received: { total: number; count: number };
  certificates: { total: number; count: number }; other?: { total: number; count: number }; expenses: { total: number; count: number };
  period: Period; periods: Period[]; wallets: { vodafone: Wallet; instapay: Wallet };
};

const BranchExpensesSection = React.lazy(() => import('./BranchExpensesSection'));
const BranchIncomeSection = React.lazy(() => import('./BranchIncomeSection'));
const PaymentReviewPanel = React.lazy(() => import('./PaymentReviewPanel').then(module => ({ default: module.PaymentReviewPanel })));
const PaymentModal = React.lazy(() => import('../../../../components/PaymentModal'));

const egp = (value: number) => `${Math.round(value).toLocaleString('ar-EG-u-nu-latn')} ج.م`;
const count = (value: number) => value.toLocaleString('ar-EG-u-nu-latn');
const monthName = (month: string) => new Date(`${month}-15T12:00:00Z`).toLocaleDateString('ar-EG-u-nu-latn', { month: 'long', year: 'numeric', timeZone: CAIRO_TIME_ZONE });
const spinner = <div className="flex items-center justify-center py-10"><span className="h-6 w-6 animate-spin rounded-full border-2 border-emerald-500 border-t-transparent" /></div>;

/** The period buttons of a tab: the server's Cairo days, one of them chosen. */
function PeriodButtons({ periods, value, onPick }: { periods: Period[]; value: string; onPick: (period: Period) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="الفترة">
      {periods.map(period => (
        <button key={period.key} type="button" onClick={() => onPick(period)} aria-pressed={value === period.key}
          className={`rounded-xl border px-3 py-1.5 text-xs font-bold ${value === period.key ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-gray-200 bg-gray-50 text-gray-600 hover:bg-gray-100'}`}>
          {period.label}
        </button>
      ))}
    </div>
  );
}

/**
 * «حسابات الفرع» for the Dokki and Tagamoa managers (22 Nov 2026: «عندهم صلاحيات كتير وده غلط»). At the top the branch's cash box and visa box, and beside them what came into
 * the branch's Vodafone Cash boxes and its InstaPay boxes in the period chosen; under them the branch's current month. Then (25 Nov 2026) «إضافة إيراد» and «إضافة مصروف»,
 * always in sight, and two tabs — «الإيرادات» and «المصروفات» — each with its own filters and its own period (اليوم / أمس / الأسبوع / آخر 15 يوم / الشهر, the server's Cairo days).
 * No company figure, no other box, no report, and nothing to link or approve. The Dokki manager's check of the desk boxes against the receipts stays below.
 */
export default function BranchBooksSummary({ notify }: { notify: NotifyFn }) {
  const { content, mergeContent, reloadSubscribers, authUser, recordSubscriberPayment } = useSiteData();
  const { sarRate, usdRate } = useFxRates(content, mergeContent, notify);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [failed, setFailed] = useState(false);
  const [tab, setTab] = useRememberedState<'income' | 'expenses'>('branchBooks.tab', 'income');
  const [incomePeriod, setIncomePeriod] = useRememberedState('branchBooks.incomePeriod', 'today');
  const [expensePeriod, setExpensePeriod] = useRememberedState('branchBooks.expensePeriod', '');

  const branchKey = summary?.branch.toLowerCase();
  const registerQuery = useMemo(() => new URLSearchParams(), []);
  const expense = useExpenseState({ branchFilter: branchKey || 'daqqi', financialSubTab: summary && tab === 'expenses' ? 'expenses' : 'boxes', registerQuery, setRegisterQuery: () => undefined });
  const income = useIncomeForm(branchKey || 'daqqi', recordSubscriberPayment, notify);

  const load = useCallback(() => {
    mysqlAdmin.adminGet<Summary>(`/admin/branch-books/summary?period=${encodeURIComponent(incomePeriod)}`)
      .then(answer => { setSummary(answer); setFailed(false); })
      .catch(() => setFailed(true));
  }, [incomePeriod]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onChanged = () => { clearTimeout(timer); timer = setTimeout(load, 400); };
    window.addEventListener(CRM_CHANGED_EVENT, onChanged);
    return () => { clearTimeout(timer); window.removeEventListener(CRM_CHANGED_EVENT, onChanged); };
  }, [load]);

  if (failed) return <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-center text-sm font-bold text-red-700" dir="rtl">تعذر تحميل حسابات الفرع — جرّب تحدّث الصفحة.</div>;
  if (!summary) return <div className="flex items-center justify-center py-16"><span className="h-6 w-6 animate-spin rounded-full border-2 border-emerald-500 border-t-transparent" /></div>;

  const pickExpensePeriod = (period: Period) => {
    setExpensePeriod(period.key);
    expense.setExpenseDateFrom(period.from);
    expense.setExpenseDateTo(period.to);
  };
  const boxes = [
    { key: 'cash', label: `رصيد ${summary.boxes.cash.method}`, value: egp(summary.boxes.cash.balance), note: 'الرصيد دلوقتي', icon: Wallet },
    { key: 'visa', label: `رصيد ${summary.boxes.visa.method}`, value: egp(summary.boxes.visa.balance), note: 'الرصيد دلوقتي', icon: CreditCard },
    ...[
      { key: 'wallet-vf', wallet: summary.wallets.vodafone, label: 'دخل فودافون كاش', icon: Smartphone },
      { key: 'wallet-ip', wallet: summary.wallets.instapay, label: 'دخل إنستاباي', icon: Zap },
    ].map(({ key, wallet, label, icon }) => {
      return {
        key, label, value: egp(wallet.total), icon,
        note: `${summary.period.label}: ${count(wallet.count)} دفعة مؤكدة${wallet.pendingCount ? ` + ${egp(wallet.pending)} في ${count(wallet.pendingCount)} مستنية المراجعة` : ''}`,
      };
    }),
  ];
  const figures = [
    { key: 'bookings', label: 'عدد الحجوزات', value: count(summary.bookings.count), note: 'حجوزات الكورسات الجديدة في الشهر', icon: BadgeCheck },
    { key: 'received', label: 'الفلوس المستلمة', value: egp(summary.received.total), note: `${count(summary.received.count)} دفعة كورسات`, icon: Receipt },
    { key: 'expenses', label: 'مصروفات الفرع', value: egp(summary.expenses.total), note: `${count(summary.expenses.count)} مصروف`, icon: Wallet },
  ];
  const tabs = [['income', 'الإيرادات'], ['expenses', 'المصروفات']] as const;

  return (
    <div className="space-y-5" dir="rtl">
      <div>
        <h2 className="text-xl font-black text-gray-900">حسابات فرع {summary.branchLabel}</h2>
        <p className="text-xs text-gray-500">الخزنة والفيزا الآن، ودخل المحافظ في الفترة اللي تختارها في «الإيرادات»، وملخص شهر {monthName(summary.month)} لفرعك بس.</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" data-testid="branch-boxes">
        {boxes.map(({ key, label, value, note, icon: Icon }) => (
          <article key={key} className="flex items-center gap-4 rounded-3xl border border-emerald-200 bg-emerald-50 p-5 shadow-sm">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-white text-emerald-700"><Icon size={22} /></span>
            <div>
              <p className="text-xs font-bold text-emerald-800">{label}</p>
              <p className="text-2xl font-black text-emerald-900">{value}</p>
              <p className="text-[11px] text-emerald-700/80">{note}</p>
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
        <p className="text-xs text-gray-500">فلوس الشهادات في الشهر ده (مش محسوبة في فلوس الكورسات فوق): <strong className="text-gray-700">{egp(summary.certificates.total)}</strong>{summary.other && summary.other.total !== 0 && <> · استشارات وكارنيهات وكتب: <strong className="text-gray-700">{egp(summary.other.total)}</strong></>}</p>
      </section>

      <section className="space-y-3" data-testid="branch-books-tabs">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex gap-1 rounded-2xl bg-gray-100 p-1" role="tablist">
            {tabs.map(([key, label]) => (
              <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
                className={`rounded-xl px-5 py-2 text-sm font-extrabold ${tab === key ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>{label}</button>
            ))}
          </div>
          <span className="flex-1" />
          <button type="button" onClick={income.openIncomeForm} className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-sm font-bold text-white hover:bg-emerald-700">
            <Plus size={14} /> إضافة إيراد
          </button>
          <button type="button" onClick={() => { setTab('expenses'); expense.openExpenseForm(); }} className="flex items-center gap-1.5 rounded-xl bg-red-600 px-3 py-2 text-sm font-bold text-white hover:bg-red-700">
            <Plus size={14} /> إضافة مصروف
          </button>
        </div>

        <React.Suspense fallback={spinner}>
          {tab === 'income' && (
            <BranchIncomeSection period={incomePeriod} periods={<PeriodButtons periods={summary.periods} value={incomePeriod} onPick={period => setIncomePeriod(period.key)} />} />
          )}
          {tab === 'expenses' && (
            <BranchExpensesSection branch={summary.branch} notify={notify} expense={expense}
              periods={<PeriodButtons periods={summary.periods} value={expensePeriod} onPick={pickExpensePeriod} />} />
          )}
        </React.Suspense>
      </section>

      {income.isIncomeFormOpen && (
        <React.Suspense fallback={null}>
          <PaymentModal
            mode="subscriber"
            subject={income.incomeSubject}
            subjectSearch={income.searchIncomeClients}
            onSubjectChange={income.pickIncomeClient}
            draft={income.incomeDraft}
            setDraft={income.setIncomeDraft}
            onSubmit={income.handleAddIncome}
            onClose={income.closeIncomeForm}
          />
        </React.Suspense>
      )}

      {summary.branch === 'DAQQI' && (
        <section className="space-y-3">
          <h3 className="text-sm font-extrabold text-gray-700">مراجعة دفعات خزنة الدقي وفيزا الدقي</h3>
          <React.Suspense fallback={spinner}>
            <PaymentReviewPanel notify={notify} branchFilter="daqqi" showFigures={false} reloadSubscribers={reloadSubscribers} actorEmail={authUser?.email} sarRate={sarRate} usdRate={usdRate} />
          </React.Suspense>
        </section>
      )}
    </div>
  );
}
