import { Fragment, useCallback, useEffect, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronLeft, GraduationCap, Loader2, Pencil } from 'lucide-react';
import { cairoMonthOnly } from '../../../../../shared/cairoDate';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { fmtMoney } from '../hr-sections/hrFormat';
import { RateModal, type Instructor } from '../hr-sections/HrInstructorPayPanel';

type Notify = (type: 'success' | 'error' | 'info', message: string) => void;
type Line = { id: string; type: string; date: string; courseTitle: string; roundCode: string; hours: number | null; basis: string; rate: number | null; fee: number; currency: string; status: string; subscriberName: string; note: string };
type Proposal = { date: string; subscriberName: string; courseTitle: string; amount: number; currency: string };
type Missing = { roundCode: string; courseTitle: string; week: string; date: string };
type Lecturer = {
  staffId: string | null; name: string; role: string | null;
  rotation?: { clients: number; rotated: number; ratePercent: number };
  rate: { basis: string; lectureRate: number | null; perHour: number | null; lectureHours?: number | null; trainingPerHour: number | null; revenueSharePct: number | null; retentionType: string | null; retentionValue: number | null; currency: string } | null;
  lectures: Line[]; retention: Line[]; retentionProposed: Proposal[]; missing: Missing[]; warnings: { code: string; text: string }[];
  totals: { lectures: number; retention: number; total: number; approved: number; pending: number; paid: number; retentionProposed: number; hours: number };
};
type Answer = { lecturers: Lecturer[]; totals: { lectures: number; retention: number; total: number; approved: number; pending: number; paid: number; retentionProposed: number }; automaticRetention: boolean };

const STATUS: Record<string, { label: string; cls: string }> = {
  pending: { label: 'مستني الاعتماد', cls: 'bg-amber-100 text-amber-800' },
  approved: { label: 'معتمد', cls: 'bg-emerald-100 text-emerald-800' },
  included_in_payroll: { label: 'في المسير', cls: 'bg-sky-100 text-sky-800' },
  paid: { label: 'اتصرف', cls: 'bg-gray-200 text-gray-700' },
  rejected: { label: 'مرفوض', cls: 'bg-red-100 text-red-700' },
};
const money = (value: number, currency = 'EGP') => (currency === 'EGP' ? fmtMoney(value) : `${value.toLocaleString('ar-EG-u-nu-latn')} ${currency}`);
const rateText = (rate: Lecturer['rate']) => {
  if (!rate) return 'مفيش سعر';
  const parts: string[] = [];
  if (rate.trainingPerHour) parts.push(`${fmtMoney(rate.trainingPerHour)} ساعة تدريب`);
  if (rate.basis === 'per_lecture' && rate.lectureRate) parts.push(`${fmtMoney(rate.lectureRate)} للمحاضرة`);
  else if (rate.basis === 'per_hour' && rate.perHour) parts.push(`${fmtMoney(rate.perHour)} للساعة`);
  else if (rate.basis === 'revenue_share') parts.push(`نسبة ${rate.revenueSharePct ?? 0}% من الإيراد`);
  if (rate.retentionType && rate.retentionValue) parts.push(`تدوير ${rate.retentionType === 'percentage' ? `${rate.retentionValue}%` : fmtMoney(rate.retentionValue)}`);
  return parts.join(' · ') || '—';
};

/** The branch's lecturer accounts for a month; `failed` is a refused or lost answer, said on the screen. */
export function useLecturerAccounts(month: string, branch: string | undefined, notify: Notify) {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    const [year, monthNumber] = month.split('-').map(Number);
    setLoading(true); setFailed(false);
    try {
      setAnswer(await mysqlAdmin.adminGet<Answer>(`/admin/dokki/lecturer-accounts?month=${monthNumber}&year=${year}${branch ? `&branch=${encodeURIComponent(branch)}` : ''}`));
    } catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر تحميل حسابات المحاضرين'); setAnswer(null); setFailed(true); } finally { setLoading(false); }
  }, [month, branch, notify]);
  useEffect(() => { void load(); }, [load]);
  return { answer, loading, failed, reload: load };
}

/** The lecturer's rate as the HR rate form takes it. */
const asInstructor = (lecturer: Lecturer): Instructor => ({
  staff_id: lecturer.staffId || '', name: lecturer.name, role: lecturer.role || undefined,
  pay_basis: (lecturer.rate?.basis as Instructor['pay_basis']) || null, lecture_rate: lecturer.rate?.lectureRate ?? null, lecture_rate_per_hour: lecturer.rate?.perHour ?? null,
  lecture_hours: lecturer.rate?.lectureHours ?? null, revenue_share_pct: lecturer.rate?.revenueSharePct ?? null,
  retention_bonus_type: (lecturer.rate?.retentionType as Instructor['retention_bonus_type']) || null, retention_bonus_value: lecturer.rate?.retentionValue ?? null,
  currency: lecturer.rate?.currency || 'EGP', pending_rate_change: 0,
});

/**
 * «حسابات المحاضرين» (محاسبة الدقي): every lecturer of the branch for a month — each lecture with its date, course and round, hours, the basis and rate it was paid by,
 * the fee and its status; the retention («تدوير») lines and their total; the totals; and a warning row for a lecturer who teaches here but has no rate set or whose held
 * weeks produced no fee. The rate is set from here or from HR (one form, one approval); approval of fees stays in HR («المحاضرين»), the figures are the same fees (api/lib/lecturerAccounts.js).
 */
export default function LecturerAccountsPanel({ notify, branch, useAccounts = useLecturerAccounts, initialOpen = '' }: { notify: Notify; branch?: string; useAccounts?: typeof useLecturerAccounts; initialOpen?: string }) {
  const [month, setMonth] = useState(cairoMonthOnly());
  const [open, setOpen] = useState<string>(initialOpen);
  const { answer, loading, failed, reload } = useAccounts(month, branch, notify) as ReturnType<typeof useLecturerAccounts> & { reload?: () => Promise<void> };
  // «اعملي مساحه ادخل سعر المحاضر بالساعه او بالمحاضرة» (4 Dec 2026): the rate is set from here too, through HR's own form and its second approval.
  const [editing, setEditing] = useState<Lecturer | null>(null);

  const cell = 'px-3 py-2 align-top';
  return (
    <section className="space-y-3 rounded-2xl border border-gray-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-extrabold text-gray-900"><GraduationCap size={16} className="text-indigo-600" /> حسابات المحاضرين</h3>
        <input type="month" value={month} onChange={event => event.target.value && setMonth(event.target.value)} className="rounded-xl border border-gray-200 px-3 py-1.5 text-sm" />
      </div>
      <p className="text-xs text-gray-500">كل محاضرة اتعقدت بسعر المحاضر ومعاها الساعات والأساس، ومكافآت التدوير. سعر المحاضر (بالمحاضرة أو بالساعة) بيتحدد من زرار «حدد السعر» جنب اسمه ويتبعت للاعتماد. اعتماد الأجور وصرفها من الموارد البشرية والحسابات — نفس أرقام «الموارد البشرية ← المحاضرين».</p>
      {loading && <p className="flex items-center gap-2 text-xs text-gray-500"><Loader2 size={13} className="animate-spin" /> بنحمّل…</p>}
      {failed && !loading && <p role="alert" className="rounded-xl bg-red-50 px-3 py-6 text-center text-xs font-bold text-red-700">تعذر تحميل حسابات المحاضرين — غيّر الشهر أو حدّث الصفحة وحاول تاني.</p>}
      {answer && (
        <>
          <div className="flex flex-wrap gap-2 text-xs">
            <span className="rounded-full bg-gray-100 px-2.5 py-1">{answer.lecturers.length} محاضر</span>
            <span className="rounded-full bg-indigo-50 px-2.5 py-1 text-indigo-800">محاضرات {money(answer.totals.lectures)}</span>
            <span className="rounded-full bg-violet-50 px-2.5 py-1 text-violet-800">تدوير {money(answer.totals.retention)}{answer.totals.retentionProposed > 0 ? ` (+ ${money(answer.totals.retentionProposed)} مقترح)` : ''}</span>
            <span className="rounded-full bg-emerald-50 px-2.5 py-1 font-bold text-emerald-800">الإجمالي {money(answer.totals.total)}</span>
            <span className="rounded-full bg-amber-50 px-2.5 py-1 text-amber-800">مستني الاعتماد {money(answer.totals.pending)}</span>
          </div>
          {answer.lecturers.length === 0 ? <p className="rounded-xl bg-gray-50 px-3 py-6 text-center text-xs text-gray-500">مفيش محاضرات اتعلّمت اتعقدت في الشهر ده في الفرع.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead><tr className="border-b border-gray-200 text-gray-500"><th /><th className={cell}>المحاضر</th><th className={cell}>السعر</th><th className={cell}>محاضرات</th><th className={cell}>الساعات</th><th className={cell}>أجر المحاضرات</th><th className={cell}>تدوير</th><th className={cell}>الإجمالي</th><th className={cell}>معتمد</th><th className={cell}>مستني</th></tr></thead>
                <tbody>
                  {answer.lecturers.map(lecturer => {
                    const key = lecturer.staffId || lecturer.name;
                    const expanded = open === key;
                    return (
                      <Fragment key={key}>
                        <tr className="cursor-pointer border-b border-gray-100 hover:bg-slate-50" onClick={() => setOpen(expanded ? '' : key)}>
                          <td className={cell}>{expanded ? <ChevronDown size={14} /> : <ChevronLeft size={14} />}</td>
                          <td className={`${cell} font-bold text-gray-900`}>{lecturer.name}{lecturer.warnings.length > 0 && <AlertTriangle size={12} className="mr-1 inline text-amber-600" />}
                            {lecturer.rotation && lecturer.rotation.clients > 0 && <span className="mt-0.5 block text-[10px] font-semibold text-violet-700" title="من عملاء الرواندات بتاعته، كام واحد دفع لكورس تاني">نسبة التدوير {lecturer.rotation.ratePercent}% ({lecturer.rotation.rotated} من {lecturer.rotation.clients})</span>}</td>
                          <td className={cell}>{rateText(lecturer.rate)}
                            {lecturer.staffId && <button type="button" onClick={event => { event.stopPropagation(); setEditing(lecturer); }} className="mr-1 inline-flex items-center gap-0.5 rounded-md bg-indigo-50 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700 hover:bg-indigo-100"><Pencil size={10} /> {lecturer.rate ? 'تعديل السعر' : 'حدد السعر'}</button>}</td>
                          <td className={`${cell} tabular-nums`}>{lecturer.lectures.length}</td>
                          <td className={`${cell} tabular-nums`}>{lecturer.totals.hours || '—'}</td>
                          <td className={`${cell} tabular-nums`}>{money(lecturer.totals.lectures)}</td>
                          <td className={`${cell} tabular-nums`}>{money(lecturer.totals.retention)}{lecturer.totals.retentionProposed > 0 && <span className="block text-[10px] text-violet-700">+ {money(lecturer.totals.retentionProposed)} مقترح</span>}</td>
                          <td className={`${cell} font-bold tabular-nums`}>{money(lecturer.totals.total)}</td>
                          <td className={`${cell} tabular-nums text-emerald-700`}>{money(lecturer.totals.approved)}</td>
                          <td className={`${cell} tabular-nums text-amber-700`}>{money(lecturer.totals.pending)}</td>
                        </tr>
                        {lecturer.warnings.length > 0 && (
                          <tr className="bg-amber-50">
                            <td />
                            <td colSpan={9} className="px-3 py-2 text-amber-900">
                              {lecturer.warnings.map(warning => <p key={warning.code} className="flex items-start gap-1.5 font-bold"><AlertTriangle size={12} className="mt-0.5 shrink-0" />{warning.text}</p>)}
                              {lecturer.missing.length > 0 && (
                                <p className="mt-1 font-normal">محاضرات من غير أجر: {lecturer.missing.map(entry => `روند ${entry.roundCode}${entry.courseTitle ? ` (${entry.courseTitle})` : ''} أسبوع ${entry.week}`).join(' — ')}</p>
                              )}
                            </td>
                          </tr>
                        )}
                        {expanded && (
                          <tr className="bg-gray-50">
                            <td />
                            <td colSpan={9} className="space-y-3 px-3 py-3">
                              <table className="w-full text-right text-[11px]">
                                <thead><tr className="text-gray-500"><th className="py-1">التاريخ</th><th>الكورس / الروند</th><th>الساعات</th><th>الأساس</th><th>السعر</th><th>الأجر</th><th>الحالة</th></tr></thead>
                                <tbody>
                                  {lecturer.lectures.length === 0 && <tr><td colSpan={7} className="py-2 text-gray-400">مفيش محاضرات متسجلة لها أجر.</td></tr>}
                                  {lecturer.lectures.map(line => (
                                    <tr key={line.id} className="border-t border-gray-200">
                                      <td className="py-1.5 tabular-nums">{line.date}</td><td>{line.courseTitle}{line.roundCode ? ` — روند ${line.roundCode}` : ''}{line.note && !line.roundCode ? ` — ${line.note}` : ''}</td>
                                      <td className="tabular-nums">{line.hours ?? '—'}</td><td>{line.basis}</td><td className="tabular-nums">{line.rate !== null ? money(line.rate, line.currency) : '—'}</td>
                                      <td className="font-bold tabular-nums">{money(line.fee, line.currency)}</td>
                                      <td><span className={`rounded-full px-2 py-0.5 font-bold ${STATUS[line.status]?.cls || ''}`}>{STATUS[line.status]?.label || line.status}</span></td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                              {(lecturer.retention.length > 0 || lecturer.retentionProposed.length > 0) && (
                                <div>
                                  <p className="mb-1 text-[11px] font-extrabold text-violet-800">مكافآت التدوير — إجمالي {money(lecturer.totals.retention)}</p>
                                  <ul className="space-y-1 text-[11px]">
                                    {lecturer.retention.map(line => <li key={line.id}>{line.date} — {line.subscriberName || 'عميل'} — {line.courseTitle} — <b>{money(line.fee, line.currency)}</b> <span className={`rounded-full px-2 py-0.5 font-bold ${STATUS[line.status]?.cls || ''}`}>{STATUS[line.status]?.label || line.status}</span></li>)}
                                    {lecturer.retentionProposed.map((line, index) => <li key={`p${index}`} className="text-violet-700">{line.date} — {line.subscriberName || 'عميل'} — {line.courseTitle} — <b>{money(line.amount, line.currency)}</b> مقترح (محسوب من نسبة المحاضر، لسه مش متسجل)</li>)}
                                  </ul>
                                </div>
                              )}
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      {editing && <RateModal instructor={asInstructor(editing)} notify={notify} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await reload?.(); }} />}
    </section>
  );
}
