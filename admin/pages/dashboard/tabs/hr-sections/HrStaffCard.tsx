// «طور كارت الموظف خليه يظهر اي تفاصيل عنه اقوى من كدا»: the directory card
// carries what HR looks a person up for — how to reach them, where and since
// when they work, their fingerprint number and pay, this month's attendance —
// before opening the full file.
import { CalendarDays, ChevronLeft, Eye, Fingerprint, Mail, MapPin, MessageSquare, Pencil, Phone, TrendingDown, TrendingUp, Wallet } from 'lucide-react';
import type { StaffMember } from '../../../../types';
import { BRANCH_LABELS_AR, normalizeBranch } from '../../../../constants/branches';
import { ROLE_COLORS } from './hrLabels';
import { fmtMoney } from './hrFormat';
import { cdnImg } from '../../../../../shared/img';
import { roleLabel } from '../../../../constants/permissions';
import { phoneShown } from '../../../../../shared/phoneDisplay';
import { waLink } from '../../../../../shared/links/whatsappLink';
import { serviceLengthLabel } from '../../../../../shared/serviceLength';
import { phoneProblem } from '../../../../../shared/contactCheck';

export type StaffBasics = { id: string; branchId?: string | null; baseSalary?: number | null; biometricNo?: string };
export type StaffMonth = {
  id: string; department_name?: string | null; present_days?: number; absent_days?: number;
  late_days?: number; leave_days?: number; deduction_days?: number | string;
};
/** One employee's line of GET /api/admin/hr/performance-board: what their job is judged by against their own target, and today's attendance. */
export type StaffBoardRow = {
  metric: { label: string; unit: 'egp' | 'count' };
  target: number; actual: number; pct: number | null; trendPct: number | null; status: 'ahead' | 'on_track' | 'behind' | null; rank: number | null;
  /** How many of the same team are ranked (api/lib/staffTargetBoard.js): the rank is within the team, not the whole board. */
  rankOf?: number | null;
  today: { status: string; checkIn: string | null } | null;
  /** The month's leads and how many converted (api/lib/leadFunnel.js): the same «معدل التحويل» the employee's own home shows. */
  extras?: { leads?: number; converted?: number; conversionRate?: number | null };
};
const STATUS = {
  ahead: { label: 'متقدم', badge: 'bg-emerald-100 text-emerald-700', bar: 'bg-emerald-500' },
  on_track: { label: 'على المسار', badge: 'bg-sky-100 text-sky-700', bar: 'bg-sky-500' },
  behind: { label: 'متأخر', badge: 'bg-rose-100 text-rose-700', bar: 'bg-rose-500' },
} as const;
/** Today's line of the attendance log, in words: [text, tone]. */
function todayChip(today: StaffBoardRow['today'] | undefined): [string, string] {
  if (!today) return ['لسه ماسجّلش النهارده', 'bg-gray-100 text-gray-500'];
  const at = today.checkIn || '';
  if (today.status === 'ABSENT') return ['غايب النهارده', 'bg-red-50 text-red-700'];
  if (today.status === 'LATE') return [`حضر متأخر ${at}`.trim(), 'bg-amber-50 text-amber-700'];
  if (today.status === 'PRESENT') return [`حاضر ${at}`.trim(), 'bg-emerald-50 text-emerald-700'];
  if (today.status.includes('LEAVE')) return ['في إجازة', 'bg-sky-50 text-sky-700'];
  return ['إجازة أسبوعية', 'bg-sky-50 text-sky-700'];
}

const n = (value: unknown) => (Number(value) || 0).toLocaleString('ar-EG-u-nu-latn');
const branchLabel = (branchId?: string | null) => {
  const key = normalizeBranch(String(branchId || '').replace(/^branch-/, ''));
  return key ? BRANCH_LABELS_AR[key] : null;
};

/**
 * «بيانات ناقصة» (17 Dec 2026 live test of the HR cards: employees with no branch, fingerprint number or salary, and a phone «23456»). What an
 * employee's record lacks for payroll, attendance and reaching them; the data is the owner's to correct, the card only says what is missing.
 * Branch, salary and fingerprint are read from the HR basics, so they are judged only once those have loaded.
 */
export function missingStaffData({ phone, branchId, salary, biometricNo, basicsKnown, payKnown = true }: {
  phone?: string | null; branchId?: string | null; salary?: number | null; biometricNo?: string | null; basicsKnown: boolean;
  /** Whether this reader is shown the pay at all: a salary hidden from them is not a missing one. */
  payKnown?: boolean;
}): string[] {
  const gaps: string[] = [];
  if (!String(phone || '').trim() || phoneProblem(phone)) gaps.push('موبايل');
  if (basicsKnown) {
    // «branch-other» is what a save with no branch chosen files an employee under (routes/staff.js): no branch.
    if (!branchLabel(branchId) || /^(branch-)?other$/i.test(String(branchId || ''))) gaps.push('فرع');
    if (payKnown && !(Number(salary) > 0)) gaps.push('مرتب');
    if (!String(biometricNo || '').trim()) gaps.push('رقم بصمة');
  }
  return gaps;
}

export default function HrStaffCard({ member, basics, month, board, showPay, onOpen, onEdit, onPay, onMessage, onPreview }: {
  member: StaffMember;
  basics?: StaffBasics;
  month?: StaffMonth;
  board?: StaffBoardRow;
  showPay: boolean;
  onOpen: () => void;
  onEdit: () => void;
  /** «صرف»: pay this employee's approved salary out of a cash box (only for whoever holds the financial permission). */
  onPay?: () => void;
  /** «رسالة»: a note to this employee (manage_hr). */
  onMessage?: () => void;
  /** «معاينة الحساب»: open the panel as this employee, read-only (the owner only, never on one's own card). */
  onPreview?: () => void;
}) {
  const active = member.status === 'active';
  const branch = branchLabel(basics?.branchId);
  const service = serviceLengthLabel(member.joinedAt) || null;
  const st = board?.status ? STATUS[board.status] : null;
  const [todayText, todayTone] = todayChip(board?.today);
  const figure = (value: number) => (board?.metric.unit === 'egp' ? fmtMoney(value) : n(value));
  const salary = basics?.baseSalary ?? member.salary ?? null;
  const gaps = missingStaffData({ phone: member.phone, branchId: basics?.branchId, salary, biometricNo: basics?.biometricNo, basicsKnown: Boolean(basics), payKnown: showPay });

  return (
    <article data-touch className={`flex flex-col overflow-hidden rounded-2xl border bg-white transition-shadow hover:shadow-lg hover:shadow-slate-200/60 ${active ? 'border-gray-200' : 'border-amber-200'}`}>
      <header className="flex items-start gap-3 p-4 pb-3">
        {member.image ? (
          <img src={cdnImg(member.image, 120)} loading="lazy" decoding="async" alt="" className={`h-12 w-12 shrink-0 rounded-full object-cover ring-2 ${active ? 'ring-emerald-200' : 'ring-gray-200 grayscale'}`} />
        ) : (
          <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-lg font-black text-white ring-2 ${active ? 'bg-slate-600 ring-emerald-200' : 'bg-gray-400 ring-gray-200'}`}>{member.name.charAt(0)}</span>
        )}
        <div className="min-w-0 flex-1">
          <button type="button" onClick={onOpen} className="block w-full truncate text-right font-extrabold text-gray-900 hover:text-indigo-700">{member.name}</button>
          <p className="truncate text-xs text-gray-500">{[member.specialization, member.department || month?.department_name].filter(Boolean).join(' · ') || ' '}</p>
          <div className="mt-1 flex flex-wrap items-center gap-1">
            <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${ROLE_COLORS[member.role] || 'bg-gray-100 text-gray-600'}`}>{roleLabel(member.role)}</span>
            <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${active ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
              <span className={`h-1.5 w-1.5 rounded-full ${active ? 'bg-emerald-500' : 'bg-amber-500'}`} />{active ? 'نشط' : 'غير نشط'}
            </span>
            {active && <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${todayTone}`}>{todayText}</span>}
            {gaps.length > 0 && (
              <span title={`ناقص: ${gaps.join('، ')}`} className="rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-bold text-red-700 ring-1 ring-red-200">
                بيانات ناقصة: {gaps.join('، ')}
              </span>
            )}
          </div>
        </div>
        {onPay && (
          <button type="button" onClick={onPay} title="صرف المرتب من خزنة" aria-label={`صرف مرتب ${member.name}`}
            className="shrink-0 rounded-lg bg-red-50 px-2 py-1 text-[11px] font-extrabold text-red-700 hover:bg-red-100">صرف</button>
        )}
        <button type="button" onClick={onEdit} title="تعديل بيانات الموظف" aria-label={`تعديل بيانات ${member.name}`}
          className="shrink-0 rounded-lg p-1.5 text-gray-400 hover:bg-slate-100 hover:text-slate-700"><Pencil size={14} /></button>
      </header>

      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 border-t border-gray-100 px-4 py-3 text-xs">
        <div className="col-span-2 flex min-w-0 items-center gap-1.5 text-gray-700">
          <Phone size={12} className="shrink-0 text-gray-400" />
          {member.phone ? (
            <>
              <span dir="ltr" className="select-all tabular-nums">{phoneShown(member.phone)}</span>
              {/* The customers' wa.me builder (shared/links/whatsappLink.ts): a number kept as 1019386248 went to wa.me/1019386248, without
                  Egypt's 20 (17 Dec 2026 live test). A number WhatsApp cannot take gets no button. */}
              {waLink(member.phone) && (
                <a href={waLink(member.phone) || undefined} target="_blank" rel="noreferrer" className="mr-auto rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 hover:bg-emerald-100">واتساب</a>
              )}
            </>
          ) : <span className="text-gray-400">بدون موبايل</span>}
        </div>
        <div className="col-span-2 flex min-w-0 items-center gap-1.5 text-gray-700">
          <Mail size={12} className="shrink-0 text-gray-400" />
          <span dir="ltr" className="truncate">{member.email || '—'}</span>
        </div>
        <div className="flex min-w-0 items-center gap-1.5 text-gray-700"><MapPin size={12} className="shrink-0 text-gray-400" /><span className="truncate">{branch || 'بدون فرع'}</span></div>
        <div className="flex min-w-0 items-center gap-1.5 text-gray-700">
          <Fingerprint size={12} className="shrink-0 text-gray-400" />
          {basics?.biometricNo ? <span className="tabular-nums">بصمة #{basics.biometricNo}</span> : <span className="text-amber-600">بدون رقم بصمة</span>}
        </div>
        <div className="flex min-w-0 items-center gap-1.5 text-gray-700">
          <CalendarDays size={12} className="shrink-0 text-gray-400" />
          {member.joinedAt ? <span className="truncate" title={member.joinedAt.slice(0, 10)}>من {member.joinedAt.slice(0, 10)}{service ? ` · ${service}` : ''}</span> : <span className="text-amber-600">بدون تاريخ تعيين</span>}
        </div>
        {showPay && (
          <div className="flex min-w-0 items-center gap-1.5 text-gray-700">
            <Wallet size={12} className="shrink-0 text-gray-400" />
            {salary ? <span className="tabular-nums">{fmtMoney(salary)}</span> : <span className="text-amber-600">بدون مرتب أساسي</span>}
          </div>
        )}
      </dl>

      {month && (
        <div className="grid grid-cols-4 gap-1 px-4 pb-3 text-center">
          {[
            ['حضور', month.present_days, 'text-emerald-700 bg-emerald-50'],
            ['غياب', month.absent_days, Number(month.absent_days) ? 'text-red-700 bg-red-50' : 'text-gray-400 bg-gray-50'],
            ['تأخير', month.late_days, Number(month.late_days) ? 'text-amber-700 bg-amber-50' : 'text-gray-400 bg-gray-50'],
            ['إجازة', month.leave_days, 'text-sky-700 bg-sky-50'],
          ].map(([label, value, tone]) => (
            <div key={label as string} className={`rounded-lg px-1 py-1.5 ${tone}`}>
              <div className="text-sm font-black tabular-nums">{n(value)}</div>
              <div className="text-[10px]">{label as string}</div>
            </div>
          ))}
        </div>
      )}

      {board && (
        <div className="px-4 pb-3">
          <div className="mb-1 flex items-center justify-between gap-2 text-[10px]">
            <span className="truncate text-gray-500">{board.metric.label}{board.rank ? ` · رقم ${board.rank}${board.rankOf ? ` من ${board.rankOf}` : ''}` : ''}</span>
            {st && <span className={`shrink-0 rounded-full px-2 py-0.5 font-extrabold ${st.badge}`}>{st.label}</span>}
          </div>
          <div className="flex items-baseline justify-between text-[11px]">
            <span className="font-black tabular-nums text-gray-800">{figure(board.actual)}</span>
            <span className="tabular-nums text-gray-400">{board.target > 0 ? `من ${figure(board.target)}` : 'من غير تارجت'}</span>
          </div>
          {board.pct !== null && (
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-gray-100">
              <div className={`h-full rounded-full ${st?.bar || 'bg-slate-500'}`} style={{ width: `${Math.min(board.pct, 100)}%` }} />
            </div>
          )}
          <div className="mt-1 flex items-center justify-between text-[10px] text-gray-400">
            <span>{board.pct === null ? '' : `${board.pct}٪ من التارجت`}</span>
            {board.extras?.conversionRate != null && (
              <span title="من الليدز اللي اتوزعت عليه الشهر ده، كام اتحوّل — نفس الرقم في الصفحة الرئيسية بتاعته">تحويل {board.extras.conversionRate}٪ ({board.extras.converted ?? 0} من {board.extras.leads ?? 0} ليد)</span>
            )}
            {board.trendPct !== null && board.trendPct !== 0 && (
              <span className={`inline-flex items-center gap-0.5 font-bold ${board.trendPct > 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                {board.trendPct > 0 ? <TrendingUp size={11} /> : <TrendingDown size={11} />}{Math.abs(board.trendPct)}٪ عن الشهر اللي فات
              </span>
            )}
          </div>
        </div>
      )}

      <footer className="mt-auto flex flex-wrap items-center gap-1.5 border-t border-gray-100 bg-gray-50/70 px-4 py-2 text-[11px]">
        {onMessage && (
          <button type="button" onClick={onMessage} aria-label={`رسالة إلى ${member.name}`} className="flex items-center gap-1 rounded-lg bg-indigo-50 px-2 py-1 font-bold text-indigo-700 hover:bg-indigo-100"><MessageSquare size={12} /> رسالة</button>
        )}
        {onPreview && (
          <button type="button" onClick={onPreview} aria-label={`معاينة حساب ${member.name}`} className="flex items-center gap-1 rounded-lg bg-amber-50 px-2 py-1 font-bold text-amber-700 hover:bg-amber-100"><Eye size={12} /> معاينة الحساب</button>
        )}
        <button type="button" onClick={onOpen} className="mr-auto flex items-center gap-0.5 font-bold text-indigo-600 hover:text-indigo-800">الملف <ChevronLeft size={12} /></button>
      </footer>
    </article>
  );
}
