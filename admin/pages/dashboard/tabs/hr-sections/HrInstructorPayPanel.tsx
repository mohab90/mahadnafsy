// «المحاضرين» (10 Dec 2026, the owner: «تاب او صفحه للمحاضرين بحساب محاضرتهم الشهري وحساب الاستشارات الخاص بيهم وحساب التدوير بتاعهم وكل ما يخص المحاضرين في تاب
// لوحدها مش مع الموظفين في نفس تاب المرتبات»): for a month, one row per lecturer — the lectures, the consultations, the rotation bonuses («التدوير»), the amounts
// typed by hand, the total and where it stands — and under each the fees behind every figure (api/lib/lecturerMonth.js: the instructor_fees rows payroll and the
// lecturer payout read). A lecture is recorded on its own when a Dokki round's week is marked held or an online session ends, a consultation when it is completed;
// the accounts team approves it, corrects it, or adds one by hand here. A rate change is a request a second person approves, as every rate change has always been.
import { useCallback, useEffect, useState } from 'react';
import { Check, ChevronDown, ChevronUp, GraduationCap, Pencil, Plus, Trash2, Wallet, X } from 'lucide-react';
import { Modal } from '../../../../../shared/ui/Modal';
import { cairoDateOnly, cairoMonthOnly } from '../../../../../shared/cairoDate';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { confirmDialog } from '../../../../../shared/ui/confirmDialog';
import { useRememberedState } from '../../../../lib/rememberedState';
import { useAutoResizableColumns } from '../../../../components/useAutoResizableColumns';
import { SalaryPayoutDialog } from '../financial/SalaryPayoutDialog';

type Notify = (type: 'success' | 'error' | 'info', message: string) => void;
type Basis = 'revenue_share' | 'per_lecture' | 'per_hour';
type Kind = 'lectures' | 'consultations' | 'rotation' | 'revenueShare' | 'adjustments';
type KindSum = { count: number; amount: number; hours: number };
type FeeStatus = 'pending' | 'approved' | 'included_in_payroll' | 'paid' | 'rejected';
type MonthStatus = 'empty' | 'pending' | 'approved' | 'in_payroll' | 'paid';

export type Instructor = {
  staff_id: string; name: string; role?: string;
  pay_basis: Basis | null; lecture_rate: number | null; lecture_rate_per_hour: number | null; lecture_hours: number | null;
  revenue_share_pct: number | null; retention_bonus_type: 'fixed' | 'percentage' | null; retention_bonus_value: number | null;
  currency: string | null; pending_rate_change: number;
};
type Item = {
  id: string; kind: Kind; fee_type: string; status: FeeStatus; date: string | null; amount: number; currency: string; hours: number | null; rate_per_hour: number | null;
  course_title: string | null; round_code: string | null; subscriber_name: string | null; note: string | null; automatic: boolean; in_payroll_run: string | null; payout_id: string | null;
};
type Proposal = { paymentId: string; subscriberId: string; courseId: string; date: string; subscriberName: string; courseTitle: string; amount: number; currency: string };
type Lecturer = Instructor & {
  is_active: boolean; on_payroll: boolean; training_rate_per_hour: number | null;
  consultation_rate_type: 'per_session' | 'per_hour' | 'percentage' | null; consultation_rate_value: number | null;
  kinds: Record<Kind, KindSum>; byStatus: Record<FeeStatus, number>; total: number; status: MonthStatus; currencies: string[];
  proposed: Proposal[]; items: Item[];
};
type Answer = { lecturers: Lecturer[]; totals: { kinds: Record<Kind, KindSum>; byStatus: Record<FeeStatus, number>; total: number; proposed: number; lecturers: number } };

const money = (value: number | null | undefined, currency = 'EGP') =>
  `${Number(value || 0).toLocaleString('ar-EG-u-nu-latn', { maximumFractionDigits: 2 })} ${currency === 'EGP' ? 'ج' : currency}`;
const BASIS_LABEL: Record<Basis, string> = { per_lecture: 'بالمحاضرة', per_hour: 'بالساعة', revenue_share: 'نسبة من الدفعة' };
const KIND_LABEL: Record<Kind, string> = {
  lectures: 'المحاضرات', consultations: 'الاستشارات', rotation: 'التدوير', revenueShare: 'نسبة من الدفعات', adjustments: 'مبالغ يدوية',
};
const STATUS: Record<string, { label: string; cls: string }> = {
  pending: { label: 'مستني اعتماد', cls: 'bg-amber-100 text-amber-800' },
  approved: { label: 'معتمد', cls: 'bg-emerald-100 text-emerald-700' },
  included_in_payroll: { label: 'في مسير المرتبات', cls: 'bg-sky-100 text-sky-700' },
  paid: { label: 'اتصرف', cls: 'bg-gray-100 text-gray-700' },
  rejected: { label: 'مرفوض', cls: 'bg-red-100 text-red-700' },
};
// Where the lecturer's month stands (api/lib/lecturerMonth.js monthStatus).
const MONTH_STATUS: Record<MonthStatus, { label: string; cls: string }> = {
  empty: { label: '—', cls: 'text-gray-400' },
  pending: { label: 'محسوب — فيه بنود مستنية اعتماد', cls: 'bg-amber-100 text-amber-800' },
  approved: { label: 'معتمد — لسه ما اتصرفش', cls: 'bg-emerald-100 text-emerald-700' },
  in_payroll: { label: 'في مسير المرتبات', cls: 'bg-sky-100 text-sky-700' },
  paid: { label: 'اتصرف', cls: 'bg-gray-100 text-gray-700' },
};
const DETAIL_KINDS: Kind[] = ['lectures', 'consultations', 'rotation', 'revenueShare', 'adjustments'];

/** How an instructor is paid, in one line. */
function describeRate(instructor: Instructor & Partial<Pick<Lecturer, 'consultation_rate_type' | 'consultation_rate_value' | 'training_rate_per_hour'>>): string {
  if (!instructor.pay_basis) return 'لسه ما اتحددش';
  const currency = instructor.currency || 'EGP';
  const base = instructor.pay_basis === 'per_lecture'
    ? `${money(instructor.lecture_rate, currency)} للمحاضرة`
    : instructor.pay_basis === 'per_hour'
      ? `${money(instructor.lecture_rate_per_hour, currency)} للساعة${instructor.lecture_hours ? ` · المحاضرة ${instructor.lecture_hours} ساعة` : ''}`
      : `${Number(instructor.revenue_share_pct || 0)}% من الدفعة`;
  const branch = Number(instructor.training_rate_per_hour) > 0 ? ` · ساعة الفرع ${money(instructor.training_rate_per_hour, currency)}` : '';
  const consultation = Number(instructor.consultation_rate_value) > 0
    ? ` · الاستشارة ${instructor.consultation_rate_type === 'percentage' ? `${Number(instructor.consultation_rate_value)}%` : money(instructor.consultation_rate_value, currency)}${instructor.consultation_rate_type === 'per_hour' ? ' للساعة' : ''}`
    : '';
  const retention = instructor.retention_bonus_type && Number(instructor.retention_bonus_value) > 0
    ? ` · تدوير ${instructor.retention_bonus_type === 'percentage' ? `${Number(instructor.retention_bonus_value)}%` : money(instructor.retention_bonus_value, currency)}`
    : '';
  return base + branch + consultation + retention;
}

/** What one hand-added lecture is worth at the instructor's rate, or null when they are not paid by the lecture. */
function lectureAmount(instructor: Instructor, hours: number | null): number | null {
  if (instructor.pay_basis === 'per_lecture') return Number(instructor.lecture_rate) > 0 ? Number(instructor.lecture_rate) : null;
  if (instructor.pay_basis === 'per_hour') {
    const h = Number(hours) > 0 ? Number(hours) : Number(instructor.lecture_hours) > 0 ? Number(instructor.lecture_hours) : 3;
    return Number(instructor.lecture_rate_per_hour) > 0 ? Math.round(Number(instructor.lecture_rate_per_hour) * h * 100) / 100 : null;
  }
  return null;
}

/** One cell of the month table: how much and how many. */
function KindCell({ sum, unit, extra }: { sum: KindSum; unit: string; extra?: string }) {
  if (!sum.count && !extra) return <span className="text-gray-300">—</span>;
  return (
    <span className="block truncate">
      <b className="tabular-nums">{money(sum.amount)}</b>
      {sum.count > 0 && <span className="text-[11px] text-gray-500"> · {sum.count} {unit}{sum.hours ? ` · ${sum.hours} ساعة` : ''}</span>}
      {extra && <span className="block text-[10px] text-violet-700">{extra}</span>}
    </span>
  );
}

export default function HrInstructorPayPanel({ notify, canManage, canPay }: { notify: Notify; canManage: boolean; canPay: boolean }) {
  const [month, setMonth] = useRememberedState('hr.lecturers.month', cairoMonthOnly());
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState('');
  const [editing, setEditing] = useState<Instructor | null>(null);
  const [adding, setAdding] = useState<Lecturer | null>(null);
  const [paying, setPaying] = useState<Lecturer | null>(null);
  const tableRef = useAutoResizableColumns('hr-lecturers-month');

  const load = useCallback(async () => {
    const [year, mm] = month.split('-').map(Number);
    setLoading(true);
    try {
      setAnswer(await mysqlAdmin.adminGet<Answer>(`/admin/hr/instructor-pay?month=${mm}&year=${year}`));
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر تحميل حساب المحاضرين');
    } finally { setLoading(false); }
  }, [month, notify]);
  useEffect(() => { void load(); }, [load]);

  const review = async (item: Item, status: 'approved' | 'rejected') => {
    setBusy(item.id);
    try {
      await mysqlAdmin.adminPatch(`/admin/hr/instructor-fees/${item.id}`, { status });
      notify('success', status === 'approved' ? 'اتعتمد' : 'اترفض');
      await load();
    } catch (error) { notify('error', error instanceof Error ? error.message : 'تعذرت المراجعة'); } finally { setBusy(''); }
  };
  // Every item of the month still waiting, approved one by one through the same route (each keeps its own separation-of-duties check).
  const approveAll = async (lecturer: Lecturer) => {
    const waiting = lecturer.items.filter(item => item.status === 'pending');
    if (!waiting.length || !await confirmDialog(`اعتماد ${waiting.length} بند مستني لـ${lecturer.name} بإجمالي ${money(waiting.reduce((sum, item) => sum + item.amount, 0))}؟`)) return;
    setBusy(lecturer.staff_id);
    const refused: string[] = [];
    for (const item of waiting) {
      try { await mysqlAdmin.adminPatch(`/admin/hr/instructor-fees/${item.id}`, { status: 'approved' }); } catch (error) { refused.push(error instanceof Error ? error.message : String(error)); }
    }
    setBusy('');
    if (refused.length) notify('error', `${refused.length} بند ما اتعتمدش: ${refused[0]}`);
    else notify('success', `اتعتمد ${waiting.length} بند`);
    await load();
  };
  const remove = async (item: Item) => {
    if (!await confirmDialog('حذف البند ده؟')) return;
    setBusy(item.id);
    try {
      await mysqlAdmin.adminDelete(`/admin/hr/instructor-fees/${item.id}`);
      notify('success', 'اتشال');
      await load();
    } catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر الحذف'); } finally { setBusy(''); }
  };
  // A rotation bonus the rate gives for a client who came back, recorded as a fee waiting for a second person's approval.
  const recordProposal = async (lecturer: Lecturer, proposal: Proposal) => {
    setBusy(proposal.paymentId);
    try {
      await mysqlAdmin.adminPost('/admin/hr/instructor-fees', {
        staff_id: lecturer.staff_id, fee_type: 'retention', course_id: proposal.courseId, subscriber_id: proposal.subscriberId, trigger_payment_id: proposal.paymentId,
        fixed_amount: proposal.amount, currency: proposal.currency, lecture_date: proposal.date, note: `مكافأة تدوير — ${proposal.subscriberName || 'عميل'} — ${proposal.courseTitle}`,
      });
      notify('success', 'مكافأة التدوير اتسجلت وبتستنى الاعتماد');
      await load();
    } catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر تسجيل المكافأة'); } finally { setBusy(''); }
  };

  const lecturers = answer?.lecturers || [];
  const totals = answer?.totals;
  const head = 'whitespace-nowrap border-b border-gray-200 bg-gray-50 px-3 py-2 text-right font-semibold';
  const cell = 'border-b border-gray-100 px-3 py-2 text-right align-top whitespace-nowrap overflow-hidden';
  return (
    <div className="bg-white border border-gray-200 rounded-2xl shadow-sm p-5 space-y-4" dir="rtl">
      <div className="flex flex-wrap items-end gap-3">
        <h3 className="font-bold text-gray-800 flex items-center gap-2 flex-1 min-w-[200px]"><GraduationCap size={16} /> المحاضرين — حساب الشهر</h3>
        <label className="text-xs text-gray-500">الشهر
          <input id="instructor-pay-month" type="month" value={month} onChange={e => e.target.value && setMonth(e.target.value)}
            className="block mt-1 border border-gray-200 rounded-lg px-3 py-1.5 text-sm" />
        </label>
      </div>
      <p className="text-xs leading-6 text-gray-500">
        كل محاضر وحسابه في الشهر: المحاضرات (بتتسجل لوحدها لما أسبوع الروند يتعلّم «اتعملت» أو الجلسة الأونلاين تخلص)، الاستشارات (لما الاستشارة تخلص)، والتدوير (عميل درس مع المحاضر قبل كده ودفع كورس تاني معاه).
        كل بند بيستنى اعتماد قبل ما يتصرف. المحاضر اللي مالوش مرتب مش في كشف المرتبات وبيتصرف له من هنا بزر «صرف»؛ الموظف اللي بيدرّس كمان أتعابه المعتمدة بتدخل مرتبه في المسير.
      </p>

      {totals && (
        <div className="flex flex-wrap gap-2 text-xs">
          <span className="rounded-full bg-gray-100 px-2.5 py-1">{totals.lecturers} محاضر ليه حساب الشهر ده</span>
          <span className="rounded-full bg-indigo-50 px-2.5 py-1 text-indigo-800">المحاضرات {money(totals.kinds.lectures.amount)} · {totals.kinds.lectures.count}</span>
          <span className="rounded-full bg-teal-50 px-2.5 py-1 text-teal-800">الاستشارات {money(totals.kinds.consultations.amount)} · {totals.kinds.consultations.count}</span>
          <span className="rounded-full bg-violet-50 px-2.5 py-1 text-violet-800">التدوير {money(totals.kinds.rotation.amount)}{totals.proposed > 0 ? ` (+ ${money(totals.proposed)} مقترح)` : ''}</span>
          <span className="rounded-full bg-slate-800 px-2.5 py-1 font-bold text-white">الإجمالي {money(totals.total)}</span>
          {totals.byStatus.pending > 0 && <span className="rounded-full bg-amber-100 px-2.5 py-1 font-bold text-amber-800">مستني اعتماد {money(totals.byStatus.pending)}</span>}
          {totals.byStatus.approved > 0 && <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-emerald-700">معتمد ولسه ما اتصرفش {money(totals.byStatus.approved)}</span>}
          {totals.byStatus.included_in_payroll > 0 && <span className="rounded-full bg-sky-100 px-2.5 py-1 text-sky-700">في مسير المرتبات {money(totals.byStatus.included_in_payroll)}</span>}
          {totals.byStatus.paid > 0 && <span className="rounded-full bg-gray-100 px-2.5 py-1 text-gray-700">اتصرف {money(totals.byStatus.paid)}</span>}
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-gray-200">
        <table ref={tableRef} className="w-full min-w-[1100px] border-separate border-spacing-0 text-sm">
          <thead className="text-xs text-gray-500">
            <tr>
              <th className={`${head} min-w-[170px]`}>المحاضر</th>
              <th className={`${head} min-w-[170px]`}>بيتحاسب إزاي</th>
              <th className={`${head} min-w-[130px]`}>المحاضرات</th>
              <th className={`${head} min-w-[120px]`}>الاستشارات</th>
              <th className={`${head} min-w-[120px]`}>التدوير</th>
              <th className={`${head} min-w-[110px]`}>نسبة ومبالغ يدوية</th>
              <th className={`${head} min-w-[110px]`}>الإجمالي</th>
              <th className={`${head} min-w-[150px]`}>حالة الشهر</th>
              <th className={`${head} min-w-[150px]`}>إجراءات</th>
            </tr>
          </thead>
          <tbody>
            {lecturers.map(lecturer => {
              const isOpen = open === lecturer.staff_id;
              const other: KindSum = {
                count: lecturer.kinds.revenueShare.count + lecturer.kinds.adjustments.count,
                amount: lecturer.kinds.revenueShare.amount + lecturer.kinds.adjustments.amount, hours: 0,
              };
              const proposedTotal = lecturer.proposed.reduce((sum, line) => sum + line.amount, 0);
              const status = MONTH_STATUS[lecturer.status];
              return [
                <tr key={lecturer.staff_id} className="hover:bg-gray-50">
                  <td className={cell}>
                    <span className="block max-w-[220px] truncate font-bold text-gray-800" title={lecturer.name}>{lecturer.name}</span>
                    {lecturer.on_payroll && <span className="mt-0.5 inline-block rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-bold text-sky-700" title="ليه مرتب أو شغلانة تانية: أتعابه المعتمدة بتدخل مرتبه في المسير">موظف كمان</span>}
                    {!lecturer.is_active && <span className="mr-1 mt-0.5 inline-block rounded-full bg-gray-100 px-2 py-0.5 text-[10px] font-bold text-gray-600">مش نشط</span>}
                  </td>
                  <td className={cell}>
                    <span className={`block max-w-[260px] truncate ${lecturer.pay_basis ? 'text-gray-700' : 'text-amber-700'}`} title={describeRate(lecturer)}>{describeRate(lecturer)}</span>
                    {Number(lecturer.pending_rate_change) > 0 && <span className="mt-0.5 inline-block rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">تعديل مستني اعتماد</span>}
                  </td>
                  <td className={cell}><KindCell sum={lecturer.kinds.lectures} unit="محاضرة" /></td>
                  <td className={cell}><KindCell sum={lecturer.kinds.consultations} unit="استشارة" /></td>
                  <td className={cell}><KindCell sum={lecturer.kinds.rotation} unit="عميل" extra={proposedTotal > 0 ? `+ ${money(proposedTotal)} مقترح` : undefined} /></td>
                  <td className={cell}><KindCell sum={other} unit="بند" /></td>
                  <td className={`${cell} font-extrabold text-gray-900 tabular-nums`}>
                    {money(lecturer.total)}
                    {lecturer.currencies.length > 1 && <span className="block text-[10px] font-bold text-red-600">فيه أكتر من عملة: {lecturer.currencies.join('، ')}</span>}
                  </td>
                  <td className={cell}>
                    {lecturer.status === 'empty' ? <span className={status.cls}>{status.label}</span>
                      : <span className={`inline-block max-w-full truncate rounded-full px-2 py-0.5 text-[11px] font-bold ${status.cls}`} title={status.label}>{status.label}</span>}
                    {lecturer.byStatus.pending > 0 && lecturer.status !== 'pending' && <span className="block text-[10px] text-amber-700">مستني {money(lecturer.byStatus.pending)}</span>}
                  </td>
                  <td className={cell}>
                    <span className="inline-flex flex-wrap gap-1">
                      <button type="button" onClick={() => setOpen(isOpen ? null : lecturer.staff_id)} aria-expanded={isOpen}
                        className="inline-flex items-center gap-1 rounded-lg bg-gray-100 px-2 py-1 text-xs font-bold text-gray-700 hover:bg-gray-200">
                        {isOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />} التفاصيل
                      </button>
                      {canManage && (
                        <button type="button" onClick={() => setEditing(lecturer)} title="تعديل طريقة الحساب"
                          className="inline-flex items-center gap-1 rounded-lg bg-gray-100 px-2 py-1 text-xs font-bold text-gray-700 hover:bg-gray-200">
                          <Pencil size={12} /> الحساب
                        </button>
                      )}
                      {canPay && lecturer.byStatus.approved > 0 && (
                        <button type="button" onClick={() => setPaying(lecturer)} title="صرف الأتعاب المعتمدة من خزنة"
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2 py-1 text-xs font-bold text-white hover:bg-emerald-700">
                          <Wallet size={12} /> صرف
                        </button>
                      )}
                    </span>
                  </td>
                </tr>,
                isOpen && (
                  <tr key={`${lecturer.staff_id}-detail`}>
                    <td colSpan={9} className="bg-gray-50 px-3 py-3 whitespace-normal">
                      <LecturerDetail lecturer={lecturer} canManage={canManage} busy={busy}
                        onAdd={() => setAdding(lecturer)} onApproveAll={() => { void approveAll(lecturer); }}
                        onReview={(item, status) => { void review(item, status); }} onRemove={item => { void remove(item); }}
                        onRecordProposal={proposal => { void recordProposal(lecturer, proposal); }} />
                    </td>
                  </tr>
                ),
              ];
            })}
            {lecturers.length === 0 && (
              <tr><td colSpan={9} className="py-8 text-center text-sm text-gray-400">{loading ? 'جاري التحميل…' : 'مفيش محاضرين. المحاضر هو موظف مربوط بدكتور أو متسجل على كورس أو ليه سعر.'}</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {editing && <RateModal instructor={editing} notify={notify} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await load(); }} />}
      {adding && <AddItemModal lecturer={adding} month={month} notify={notify} onClose={() => setAdding(null)} onSaved={async () => { setAdding(null); await load(); }} />}
      {paying && <SalaryPayoutDialog payee="lecturer" staffId={paying.staff_id} staffName={paying.name} initialMonth={month} onClose={() => setPaying(null)} onDone={() => { void load(); }} />}
    </div>
  );
}

/** Everything behind a lecturer's month, by kind, with the review buttons. */
function LecturerDetail({ lecturer, canManage, busy, onAdd, onApproveAll, onReview, onRemove, onRecordProposal }: {
  lecturer: Lecturer; canManage: boolean; busy: string;
  onAdd: () => void; onApproveAll: () => void; onReview: (item: Item, status: 'approved' | 'rejected') => void; onRemove: (item: Item) => void; onRecordProposal: (proposal: Proposal) => void;
}) {
  const waiting = lecturer.items.filter(item => item.status === 'pending').length;
  return (
    <div className="sticky right-0 max-w-5xl space-y-3">
      {canManage && (
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={onAdd} className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-700">
            <Plus size={12} /> إضافة بند يدوي
          </button>
          {waiting > 0 && (
            <button type="button" disabled={busy === lecturer.staff_id} onClick={onApproveAll} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50">
              <Check size={12} /> اعتماد كل المستني ({waiting})
            </button>
          )}
        </div>
      )}
      {lecturer.items.length === 0 && lecturer.proposed.length === 0 && <p className="text-xs text-gray-400">مفيش محاضرات أو استشارات أو تدوير متسجل الشهر ده.</p>}
      {DETAIL_KINDS.map(kind => {
        const items = lecturer.items.filter(item => item.kind === kind);
        const proposals = kind === 'rotation' ? lecturer.proposed : [];
        if (!items.length && !proposals.length) return null;
        return (
          <div key={kind}>
            <p className="mb-1 text-[11px] font-extrabold text-gray-700">{KIND_LABEL[kind]} — {lecturer.kinds[kind].count} بند · {money(lecturer.kinds[kind].amount)}</p>
            <table className="w-full table-fixed text-xs">
              <colgroup><col className="w-24" /><col /><col className="w-24" /><col className="w-32" /><col className="w-24" /></colgroup>
              <tbody>
                {items.map(item => (
                  <tr key={item.id} className="border-t border-gray-200">
                    <td className="py-1.5 pl-3 whitespace-nowrap text-gray-500">{item.date || '—'}</td>
                    <td className="py-1.5 pl-3 text-gray-700 break-words">
                      {[item.round_code ? `روند ${item.round_code}` : null, item.course_title, item.subscriber_name, item.note].filter(Boolean).join(' · ') || '—'}
                      {item.hours ? ` · ${item.hours} ساعة` : ''}{item.automatic ? '' : ' · يدوي'}
                    </td>
                    <td className={`py-1.5 pl-3 font-bold whitespace-nowrap ${item.status === 'rejected' ? 'text-gray-400 line-through' : ''}`}>{money(item.amount, item.currency)}</td>
                    <td className="py-1.5 pl-3"><span className={`rounded-full px-2 py-0.5 font-bold ${STATUS[item.status]?.cls || ''}`}>{STATUS[item.status]?.label || item.status}</span></td>
                    <td className="py-1.5 whitespace-nowrap">
                      {canManage && item.status === 'pending' && (
                        <span className="inline-flex gap-1">
                          <button type="button" disabled={busy === item.id} onClick={() => onReview(item, 'approved')} title="اعتماد" className="rounded bg-emerald-600 p-1 text-white disabled:opacity-50"><Check size={12} /></button>
                          <button type="button" disabled={busy === item.id} onClick={() => onReview(item, 'rejected')} title="رفض" className="rounded bg-red-50 p-1 text-red-700 disabled:opacity-50"><X size={12} /></button>
                          <button type="button" disabled={busy === item.id} onClick={() => onRemove(item)} title="حذف" className="rounded bg-gray-100 p-1 text-gray-600 disabled:opacity-50"><Trash2 size={12} /></button>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
                {proposals.map(proposal => (
                  <tr key={`p-${proposal.paymentId}`} className="border-t border-violet-100 text-violet-800">
                    <td className="py-1.5 pl-3 whitespace-nowrap">{proposal.date}</td>
                    <td className="py-1.5 pl-3 break-words">{proposal.subscriberName || 'عميل'} · {proposal.courseTitle} · مقترح من نسبة المحاضر (لسه مش متسجل)</td>
                    <td className="py-1.5 pl-3 font-bold whitespace-nowrap">{money(proposal.amount, proposal.currency)}</td>
                    <td className="py-1.5 pl-3"><span className="rounded-full bg-violet-100 px-2 py-0.5 font-bold">مقترح</span></td>
                    <td className="py-1.5 whitespace-nowrap">
                      {canManage && (
                        <button type="button" disabled={busy === proposal.paymentId} onClick={() => onRecordProposal(proposal)}
                          className="rounded bg-violet-600 px-2 py-0.5 font-bold text-white disabled:opacity-50">تسجيل</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })}
    </div>
  );
}

/** Sets how a lecturer is paid — by the lecture or by the hour, or a share — sent for a second person's approval; also opened from «حسابات المحاضرين». */
export function RateModal({ instructor, notify, onClose, onSaved }: {
  instructor: Instructor; notify: Notify; onClose: () => void; onSaved: () => void | Promise<void>;
}) {
  const [form, setForm] = useState({
    pay_basis: (instructor.pay_basis || 'per_lecture') as Basis,
    lecture_rate: instructor.lecture_rate ?? '',
    lecture_rate_per_hour: instructor.lecture_rate_per_hour ?? '',
    lecture_hours: instructor.lecture_hours ?? '',
    revenue_share_pct: instructor.revenue_share_pct ?? '',
    retention_bonus_type: (instructor.retention_bonus_type || '') as '' | 'fixed' | 'percentage',
    retention_bonus_value: instructor.retention_bonus_value ?? '',
    currency: instructor.currency || 'EGP',
  });
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<typeof form>) => setForm(current => ({ ...current, ...patch }));
  const field = 'w-full rounded-xl border border-gray-200 px-3 py-2 text-sm';

  const save = async () => {
    setSaving(true);
    try {
      // The consultation and training rates live on the same row and go
      // through the same request: carried as they are.
      const current = await mysqlAdmin.adminGet<Record<string, unknown> | null>(`/admin/hr/instructors/${instructor.staff_id}/rates`);
      await mysqlAdmin.adminPut(`/admin/hr/instructors/${instructor.staff_id}/rates`, {
        consultation_rate_type: current?.consultation_rate_type || 'per_session',
        consultation_rate_value: current?.consultation_rate_value || 0,
        training_rate_per_hour: current?.training_rate_per_hour || 0,
        notes: current?.notes || null,
        ...form,
        lecture_rate_per_hour: form.pay_basis === 'per_hour' ? form.lecture_rate_per_hour : (current?.lecture_rate_per_hour || form.lecture_rate_per_hour || 0),
        retention_bonus_type: form.retention_bonus_type || null,
      });
      notify('success', 'اتبعت للاعتماد — بيتطبق بعد ما حد تاني يعتمده');
      await onSaved();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر حفظ طريقة الحساب');
    } finally { setSaving(false); }
  };

  return (
    <Modal open onClose={onClose} size="sm" title={`حساب ${instructor.name}`} subtitle="سعر واحد للمحاضر في كل الكورسات">
      <div className="space-y-3 text-sm" dir="rtl">
        <fieldset className="space-y-1.5">
          <legend className="mb-1 text-xs font-bold text-gray-700">بيتحاسب إزاي</legend>
          {(['per_lecture', 'per_hour', 'revenue_share'] as Basis[]).map(basis => (
            <label key={basis} className="flex items-center gap-2">
              <input id={`basis-${basis}`} type="radio" name="pay_basis" checked={form.pay_basis === basis} onChange={() => set({ pay_basis: basis })} />
              {BASIS_LABEL[basis]}
            </label>
          ))}
        </fieldset>
        {form.pay_basis === 'per_lecture' && (
          <label className="block text-xs font-bold text-gray-700">سعر المحاضرة
            <input id="rate-lecture" type="number" min="0" value={form.lecture_rate} onChange={e => set({ lecture_rate: e.target.value })} className={field} /></label>
        )}
        {form.pay_basis === 'per_hour' && (
          <div className="grid grid-cols-2 gap-2">
            <label className="block text-xs font-bold text-gray-700">سعر الساعة
              <input id="rate-hour" type="number" min="0" value={form.lecture_rate_per_hour} onChange={e => set({ lecture_rate_per_hour: e.target.value })} className={field} /></label>
            <label className="block text-xs font-bold text-gray-700">ساعات المحاضرة في الدقي
              <input id="rate-hours" type="number" min="0" step="0.5" value={form.lecture_hours} onChange={e => set({ lecture_hours: e.target.value })} placeholder="2" className={field} /></label>
          </div>
        )}
        {form.pay_basis === 'revenue_share' && (
          <label className="block text-xs font-bold text-gray-700">النسبة من كل دفعة للكورس (%)
            <input id="rate-share" type="number" min="0" max="100" value={form.revenue_share_pct} onChange={e => set({ revenue_share_pct: e.target.value })} className={field} /></label>
        )}
        <div className="grid grid-cols-2 gap-2">
          <label className="block text-xs font-bold text-gray-700">مكافأة التدوير
            <select id="retention-type" value={form.retention_bonus_type} onChange={e => set({ retention_bonus_type: e.target.value as typeof form.retention_bonus_type })} className={field}>
              <option value="">من غير</option><option value="fixed">مبلغ ثابت</option><option value="percentage">نسبة من الدفعة</option>
            </select></label>
          {form.retention_bonus_type && (
            <label className="block text-xs font-bold text-gray-700">{form.retention_bonus_type === 'percentage' ? 'النسبة (%)' : 'المبلغ'}
              <input id="retention-value" type="number" min="0" value={form.retention_bonus_value} onChange={e => set({ retention_bonus_value: e.target.value })} className={field} /></label>
          )}
        </div>
        <label className="block text-xs font-bold text-gray-700">العملة
          <select id="rate-currency" value={form.currency} onChange={e => set({ currency: e.target.value })} className={field}>
            <option value="EGP">ج.م</option><option value="SAR">ر.س</option><option value="USD">$</option>
          </select></label>
        <div className="flex gap-2 pt-1">
          <button type="button" onClick={onClose} className="flex-1 rounded-xl border border-gray-200 py-2.5 font-semibold text-gray-600">إلغاء</button>
          <button type="button" disabled={saving} onClick={() => { void save(); }}
            className="flex-1 rounded-xl bg-blue-600 py-2.5 font-bold text-white disabled:opacity-50">{saving ? 'جارٍ الإرسال…' : 'إرسال للاعتماد'}</button>
        </div>
      </div>
    </Modal>
  );
}

type AddKind = 'lecture' | 'consultation' | 'fixed';
const ADD_LABEL: Record<AddKind, string> = { lecture: 'محاضرة', consultation: 'استشارة', fixed: 'مبلغ يدوي (تعديل)' };

/** A lecture, a consultation or an amount added by hand, at the lecturer's rate where there is one; it waits for a second person's approval like any other. */
function AddItemModal({ lecturer, month, notify, onClose, onSaved }: {
  lecturer: Lecturer; month: string; notify: Notify; onClose: () => void; onSaved: () => void | Promise<void>;
}) {
  const consultationFixed = lecturer.consultation_rate_type !== 'percentage' && Number(lecturer.consultation_rate_value) > 0;
  const [kind, setKind] = useState<AddKind>(lectureAmount(lecturer, null) !== null ? 'lecture' : consultationFixed ? 'consultation' : 'fixed');
  const [date, setDate] = useState(cairoDateOnly().startsWith(month) ? cairoDateOnly() : `${month}-01`);
  const [hours, setHours] = useState(lecturer.pay_basis === 'per_hour' ? String(lecturer.lecture_hours || 3) : '1');
  const [typed, setTyped] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const byHour = (kind === 'lecture' && lecturer.pay_basis === 'per_hour') || (kind === 'consultation' && lecturer.consultation_rate_type === 'per_hour');
  const consultationAmount = !consultationFixed ? null
    : lecturer.consultation_rate_type === 'per_hour' ? Math.round(Number(lecturer.consultation_rate_value) * (Number(hours) || 1) * 100) / 100 : Number(lecturer.consultation_rate_value);
  const amount = kind === 'lecture' ? lectureAmount(lecturer, hours ? Number(hours) : null)
    : kind === 'consultation' ? consultationAmount
      : Number(typed) > 0 ? Number(typed) : null;
  const save = async () => {
    if (!amount) return;
    if (kind === 'fixed' && !note.trim()) { notify('error', 'اكتب سبب المبلغ'); return; }
    setSaving(true);
    try {
      await mysqlAdmin.adminPost('/admin/hr/instructor-fees', {
        staff_id: lecturer.staff_id, fee_type: kind, lecture_date: date, currency: lecturer.currency || 'EGP',
        fixed_amount: amount, hours: byHour ? Number(hours) : null,
        rate_per_hour: byHour ? (kind === 'lecture' ? lecturer.lecture_rate_per_hour : lecturer.consultation_rate_value) : null,
        note: note || `${ADD_LABEL[kind]} اتضافت يدوي`,
      });
      notify('success', 'البند اتسجل وبيستنى الاعتماد');
      await onSaved();
    } catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر تسجيل البند'); } finally { setSaving(false); }
  };
  const field = 'w-full rounded-xl border border-gray-200 px-3 py-2 text-sm';
  return (
    <Modal open onClose={onClose} size="sm" title={`بند لـ${lecturer.name}`} subtitle={describeRate(lecturer)}>
      <div className="space-y-3 text-sm" dir="rtl">
        <label className="block text-xs font-bold text-gray-700">النوع
          <select id="item-kind" value={kind} onChange={e => setKind(e.target.value as AddKind)} className={field}>
            <option value="lecture" disabled={lectureAmount(lecturer, null) === null}>{ADD_LABEL.lecture}{lectureAmount(lecturer, null) === null ? ' (مفيش سعر بالمحاضرة أو الساعة)' : ''}</option>
            <option value="consultation" disabled={!consultationFixed}>{ADD_LABEL.consultation}{consultationFixed ? '' : ' (مفيش سعر استشارة ثابت)'}</option>
            <option value="fixed">{ADD_LABEL.fixed}</option>
          </select></label>
        <label className="block text-xs font-bold text-gray-700">التاريخ
          <input id="item-date" type="date" value={date} onChange={e => setDate(e.target.value)} className={field} /></label>
        {byHour && (
          <label className="block text-xs font-bold text-gray-700">عدد الساعات
            <input id="item-hours" type="number" min="0.5" step="0.5" value={hours} onChange={e => setHours(e.target.value)} className={field} /></label>
        )}
        {kind === 'fixed' && (
          <label className="block text-xs font-bold text-gray-700">المبلغ
            <input id="item-amount" type="number" min="0" value={typed} onChange={e => setTyped(e.target.value)} className={field} /></label>
        )}
        <label className="block text-xs font-bold text-gray-700">{kind === 'fixed' ? 'السبب (لازم)' : 'ملاحظة (الكورس، المكان، العميل…)'}
          <input id="item-note" value={note} onChange={e => setNote(e.target.value)} className={field} /></label>
        <p className="rounded-lg bg-blue-50 px-3 py-2 text-xs font-bold text-blue-800">المستحق: {money(amount, lecturer.currency || 'EGP')}</p>
        <div className="flex gap-2 pt-1">
          <button type="button" onClick={onClose} className="flex-1 rounded-xl border border-gray-200 py-2.5 font-semibold text-gray-600">إلغاء</button>
          <button type="button" disabled={saving || !amount} onClick={() => { void save(); }}
            className="flex-1 rounded-xl bg-blue-600 py-2.5 font-bold text-white disabled:opacity-50">{saving ? 'جارٍ الحفظ…' : 'تسجيل'}</button>
        </div>
      </div>
    </Modal>
  );
}
