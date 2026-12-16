import { ArrowRight, Phone, Mail, ChevronRight, Trash2, MessageSquare, Trophy } from 'lucide-react';
import { toDialable } from '../../../shared/links/whatsappLink';
import { roleLabel } from '../../constants/permissions';
import { ROLE_LABELS } from './staffProfileConstants';
import type { StaffMember } from '../../types';
import { fmtMoney as fmtMoneyEgp, fmtNum, type StaffProfileData } from './types';

/** "منضم منذ سنة و3 شهور" — tenure, shown next to the name. */
export const getTenure = (joinedAt: string) => {
  const ms = Date.now() - new Date(joinedAt).getTime();
  if (!Number.isFinite(ms) || ms < 0) return '';
  const months = ms / (30.44 * 86400000);
  if (months < 1) return `منضم منذ ${Math.max(1, Math.round(ms / 86400000))} يوم`;
  if (months < 12) return `منضم منذ ${Math.round(months)} شهر`;
  const years = Math.floor(months / 12);
  const rest = Math.round(months % 12);
  return `منضم منذ ${years} سنة${rest > 0 ? ` و${rest} شهر` : ''}`;
};

type Props = {
  staff: StaffMember;
  profile: StaffProfileData | null;
  commissionPct: number;
  /** Shown only to whoever may remove the employee (never the employee themself). */
  canDelete: boolean;
  deleting: boolean;
  onBack: () => void;
  onList: () => void;
  onMessage: () => void;
  onDelete: () => void;
};

/** Hero header — identity, standing and quick actions in one band. */
export default function StaffProfileHero({ staff, profile, commissionPct, canDelete, deleting, onBack, onList, onMessage, onDelete }: Props) {
  return (
    <div className="relative overflow-hidden bg-gradient-to-l from-slate-900 via-indigo-900 to-violet-800 text-white">
      {/* soft light blooms so the band reads as a designed surface, not a block */}
      <div className="pointer-events-none absolute -top-24 right-10 h-64 w-64 rounded-full bg-violet-500/30 blur-[90px]" />
      <div className="pointer-events-none absolute -bottom-28 left-0 h-64 w-64 rounded-full bg-indigo-400/25 blur-[90px]" />

      <div className="relative z-10 mx-auto max-w-6xl px-4 md:px-8 pt-5 pb-6">
        <nav className="mb-4 flex items-center gap-1 text-xs text-white/50">
          <button onClick={onBack}
            className="mr-1 grid h-7 w-7 place-items-center rounded-full bg-white/10 text-white/80 transition hover:bg-white/20"
            title="رجوع">
            <ArrowRight size={15} />
          </button>
          <button onClick={onList} className="transition hover:text-white">الموظفون</button>
          <ChevronRight size={12} className="opacity-40" />
          <span className="truncate font-medium text-white/80">{staff.name}</span>
        </nav>

        <div className="flex flex-wrap items-start justify-between gap-5">
          <div className="flex min-w-0 items-center gap-4">
            {staff.image ? (
              <img src={staff.image} alt={staff.name}
                className="h-20 w-20 shrink-0 rounded-2xl object-cover ring-4 ring-white/15 shadow-xl" />
            ) : (
              <div className="grid h-20 w-20 shrink-0 place-items-center rounded-2xl bg-white/15 text-3xl font-black ring-4 ring-white/10 shadow-xl">
                {staff.name.charAt(0)}
              </div>
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-2xl font-black tracking-tight">{staff.name}</h1>
                {staff.status === 'inactive' && (
                  <span className="rounded-full bg-red-500/25 px-2 py-0.5 text-[11px] font-bold text-red-200">غير نشط</span>
                )}
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded-lg bg-white/15 px-2 py-1 font-bold">{ROLE_LABELS[staff.role] ?? roleLabel(staff.role)}</span>
                {staff.joinedAt && <span className="text-white/60">{getTenure(staff.joinedAt)}</span>}
                {commissionPct ? <span className="text-white/60">· عمولة {commissionPct}%</span> : null}
              </div>
              {/* Headline stats, so the band answers "how is this person doing?" */}
              {profile && (
                <div className="mt-3 flex flex-wrap gap-4 text-xs">
                  <span><b className="text-base font-black">{fmtMoneyEgp(profile.lifetime.revenue)}</b><span className="text-white/50"> إيراد كلي</span></span>
                  <span><b className="text-base font-black">{fmtNum(profile.lifetime.bookings)}</b><span className="text-white/50"> حجز</span></span>
                  <span><b className="text-base font-black">{fmtNum(profile.today.calls)}</b><span className="text-white/50"> مكالمة اليوم</span></span>
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-col items-end gap-3">
            {profile?.rank.position && (
              <div className="rounded-2xl bg-white/10 px-4 py-2.5 text-center backdrop-blur-sm ring-1 ring-white/15"
                title={`ترتيبه ${profile.rank.position} من ${profile.rank.outOf} على إيراد الشهر الحالي`}>
                <div className="flex items-center justify-center gap-1.5 text-amber-300">
                  <Trophy size={14} />
                  <span className="text-xl font-black leading-none">#{profile.rank.position}</span>
                </div>
                <p className="mt-1 text-[10px] font-bold text-white/60">من {profile.rank.outOf} في الفريق</p>
              </div>
            )}
            <div className="flex items-center gap-2">
              {staff.phone && (
                <a href={`https://wa.me/${toDialable(staff.phone)}`} target="_blank" rel="noopener noreferrer"
                  className="grid h-9 w-9 place-items-center rounded-full bg-emerald-500/90 text-white transition hover:bg-emerald-400" title="واتساب">
                  <Phone size={16} />
                </a>
              )}
              {staff.email && (
                <a href={`mailto:${staff.email}`}
                  className="grid h-9 w-9 place-items-center rounded-full bg-sky-500/90 text-white transition hover:bg-sky-400" title="البريد الإلكتروني">
                  <Mail size={16} />
                </a>
              )}
              <button onClick={onMessage}
                className="flex h-9 items-center gap-1.5 rounded-full bg-white px-3 text-xs font-bold text-indigo-800 transition hover:bg-indigo-50"
                title="مراسلة الموظف">
                <MessageSquare size={14} /> رسالة
              </button>
              {canDelete && (
                <button onClick={onDelete} disabled={deleting}
                  className="flex h-9 items-center gap-1.5 rounded-full bg-red-500/20 px-3 text-xs font-bold text-red-200 transition hover:bg-red-500/30 disabled:opacity-50"
                  title="حذف الموظف">
                  <Trash2 size={14} /> {deleting ? 'جارٍ...' : 'حذف'}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
