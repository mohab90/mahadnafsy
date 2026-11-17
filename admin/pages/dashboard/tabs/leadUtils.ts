import type { LeadItem, LeadStatus } from '../../../types';
import { cairoDay } from '../../../../shared/cairoDate';
import { isOpenLeadStatus } from '../../../../shared/leadStatuses';
import { BRANCH_LABELS_AR } from '../../../../shared/branchLabels';

/**
 * How long a lead has gone without a follow-up, in tiers.
 *
 * The top tier was labelled «فاسد». That is a verdict, not a measurement: it
 * sits beside a real person's name, it tells the rep nothing about what to do,
 * and it hid the only fact that matters — how long it has actually been. The
 * tiers now say the number of days, which is what is being measured.
 *
 * The thresholds are data, not constants. setStaleDays() lets the institute
 * change them without a release; everything below reads whatever is current, so
 * the badge on a row and the "متأخرة" filter can never disagree about what late
 * means.
 */
export const DEFAULT_STALE_DAYS: readonly number[] = [7, 15, 30, 90];

let staleDays: number[] = [...DEFAULT_STALE_DAYS];

/** Four ascending day thresholds. Anything invalid falls back to the default. */
export function setStaleDays(days: unknown): void {
  const parsed = (Array.isArray(days) ? days : String(days ?? '').split(','))
    .map(value => Math.floor(Number(value)))
    .filter(value => Number.isFinite(value) && value > 0);
  const ascending = parsed.length === 4 && parsed.every((d, i) => i === 0 || d > parsed[i - 1]);
  staleDays = ascending ? parsed : [...DEFAULT_STALE_DAYS];
  rebuildTiers();
}

export function getStaleDays(): number[] {
  return [...staleDays];
}

/** 0 = followed up recently; 1..4 = past the first, second, third, fourth threshold. */
export function getRottenLevel(lead: LeadItem): 0 | 1 | 2 | 3 | 4 {
  if (!isOpenLeadStatus(lead.status)) return 0;
  const comms = lead.communications || [];
  const lastComm = comms.length
    ? communicationsNewestFirst(comms)[0]
    : null;
  const refDate = lastComm ? cairoDay(lastComm.date) : (lead.createdAt ? cairoDay(lead.createdAt) : null);
  if (!refDate) return 0;
  // Whole calendar days on the Cairo clock. Measured from UTC midnight of the
  // Cairo day it read a day short from midnight to 3 a.m. Cairo time, and a
  // lead went stale three hours later than the server's table said.
  const days = Math.round((Date.parse(cairoDay(Date.now())) - Date.parse(refDate)) / 86_400_000);
  for (let tier = staleDays.length; tier >= 1; tier--) {
    if (days >= staleDays[tier - 1]) return tier as 1 | 2 | 3 | 4;
  }
  return 0;
}

const TIER_STYLES = [
  { bar: '', badge: '', row: '' },
  { bar: 'bg-yellow-400', badge: 'bg-yellow-100 text-yellow-800 border-yellow-300', row: 'border-r-[3px] border-r-yellow-400' },
  { bar: 'bg-orange-500', badge: 'bg-orange-100 text-orange-800 border-orange-300', row: 'border-r-[3px] border-r-orange-500' },
  { bar: 'bg-red-500', badge: 'bg-red-100 text-red-800 border-red-300', row: 'border-r-[3px] border-r-red-500' },
  { bar: 'bg-red-700', badge: 'bg-red-200 text-red-900 border-red-400', row: 'border-r-[3px] border-r-red-700' },
];

/**
 * Whether the «7 يوم+ / 15 / 30 / 90» badge and the coloured edge show beside
 * a lead. Off for now — «امسح جزء 7 ايام و15 يوم و30 و90 يوم اللى بتظهر جمب
 * الداتا لما بنتاخر في المتابعه موقتا». The «متأخرة» filter still reads the same
 * tiers; turning this back on is this one line.
 */
export const STALE_BADGES_SHOWN = false;

/** Mutated in place, never replaced: the call sites import the array itself. */
export const ROTTEN_CFG: { label: string; bar: string; badge: string; row: string }[] = [];

function rebuildTiers() {
  ROTTEN_CFG.length = 0;
  ROTTEN_CFG.push({ label: '', ...TIER_STYLES[0] });
  staleDays.forEach((day, index) => {
    ROTTEN_CFG.push({ label: `${day} يوم+`, ...TIER_STYLES[index + 1] });
  });
}
rebuildTiers();

// IMPORTANT: Keep this in sync with calcLeadScoreServer() in api/server.js.
export function calcLeadScore(lead: LeadItem): number {
  let score = 0;
  const statusScore: Partial<Record<LeadStatus, number>> = {
    new: 5, contacted: 15, interested: 35, interested_booking: 35, interested_followup: 35,
    postpone_month: 10, no_answer: 8, no_answer_wa: 8, no_answer_nowa: 8,
    wrong_number: 0, with_colleague: 10,
    not_interested: 0, not_interested_hidden: 0,
    closed: 50, converted: 100, lost: 0, other: 2,
  };
  score += statusScore[lead.status] ?? 0;
  const interest = normalizeInterestLevel(lead.interestLevel);
  if (interest === 'high') score += 30;
  else if (interest === 'medium') score += 15;
  else score += 5;
  score += Math.min((lead.communications?.length || 0) * 5, 25);
  if (lead.nextFollowUpDate) score += 5;
  if ((lead.interestedCourseIds?.length || 0) > 0) score += 10;

  if (isOpenLeadStatus(lead.status)) {
    const now = Date.now();
    const comms = lead.communications ?? [];
    const lastContactMs = comms.length
      ? Math.max(...comms.map(c => new Date(cairoDay(c.date) ?? '').getTime()).filter(n => !isNaN(n)))
      : NaN;
    if (!isNaN(lastContactMs)) {
      const daysSinceContact = Math.floor((now - lastContactMs) / 86400000);
      if (daysSinceContact > 7) score -= Math.min((daysSinceContact - 7) * 2, 30);
    } else if (lead.createdAt) {
      const daysSinceCreated = Math.floor((now - new Date(lead.createdAt.replace(/\//g, '-').replace(' ', 'T')).getTime()) / 86400000);
      if (daysSinceCreated > 14) score -= Math.min((daysSinceCreated - 14) * 1, 20);
    }
  }

  return Math.min(Math.max(score, 0), 100);
}

export const STATUS_CFG: Record<LeadStatus, { label: string; color: string; colColor: string }> = {
  new: { label: 'جديد', color: 'bg-blue-100 text-blue-800 border-blue-200', colColor: 'border-t-blue-500' },
  contacted: { label: 'تم التواصل', color: 'bg-yellow-100 text-yellow-800 border-yellow-200', colColor: 'border-t-yellow-500' },
  interested: { label: 'مهتم', color: 'bg-emerald-100 text-emerald-800 border-emerald-200', colColor: 'border-t-emerald-500' },
  interested_booking: { label: 'مهتم بالحجز', color: 'bg-teal-100 text-teal-800 border-teal-200', colColor: 'border-t-teal-500' },
  interested_followup: { label: 'مهتم ومتابعة', color: 'bg-cyan-100 text-cyan-800 border-cyan-200', colColor: 'border-t-cyan-500' },
  postpone_month: { label: 'هيأجل أكثر من شهر', color: 'bg-orange-100 text-orange-800 border-orange-200', colColor: 'border-t-orange-500' },
  no_answer: { label: 'لا يرد', color: 'bg-gray-100 text-gray-700 border-gray-200', colColor: 'border-t-gray-400' },
  no_answer_wa: { label: 'لا يرد / واتس أرسل', color: 'bg-slate-100 text-slate-700 border-slate-200', colColor: 'border-t-slate-400' },
  no_answer_nowa: { label: 'لا يرد / مفيش واتس', color: 'bg-slate-200 text-slate-700 border-slate-300', colColor: 'border-t-slate-500' },
  wrong_number: { label: 'الرقم غلط / مقفول', color: 'bg-zinc-100 text-zinc-700 border-zinc-200', colColor: 'border-t-zinc-400' },
  with_colleague: { label: 'مع زميل آخر', color: 'bg-indigo-100 text-indigo-700 border-indigo-200', colColor: 'border-t-indigo-400' },
  not_interested: { label: 'غير مهتم', color: 'bg-red-100 text-red-700 border-red-200', colColor: 'border-t-red-400' },
  not_interested_hidden: { label: 'غير مهتم / مخفي', color: 'bg-rose-100 text-rose-700 border-rose-200', colColor: 'border-t-rose-400' },
  closed: { label: 'مغلق', color: 'bg-violet-100 text-violet-700 border-violet-200', colColor: 'border-t-violet-500' },
  converted: { label: 'تحول لمشترك', color: 'bg-green-100 text-green-800 border-green-200', colColor: 'border-t-green-500' },
  lost: { label: 'مفقود', color: 'bg-red-50 text-red-400 border-red-100', colColor: 'border-t-red-300' },
  other: { label: 'أخرى', color: 'bg-gray-50 text-gray-500 border-gray-100', colColor: 'border-t-gray-300' },
};

export const PIPELINE_COLS: LeadStatus[] = [
  'new',
  'interested_booking',
  'interested_followup',
  'no_answer_wa',
  'no_answer_nowa',
  'not_interested',
];

export const IL_LABEL: Record<string, string> = {
  high: 'عالي',
  medium: 'متوسط',
  low: 'منخفض',
};

/**
 * leads.interest_level is enum('LOW','MEDIUM','HIGH') and reaches the browser
 * as the enum spells it, while crm_json's copy is lowercase. Both mean the same
 * thing, so both resolve here.
 */
export const normalizeInterestLevel = (value?: string | null): string =>
  String(value || '').trim().toLowerCase();

/**
 * The statuses that mean someone showed real interest. Mirrors
 * INTERESTED_LEAD_STATUSES in api/lib/leadStatuses.js.
 *
 * The marketing funnel used to ask for ['interested','converted'] and the
 * contact step for ['contacted','interested','converted','lost'] — four of the
 * seventeen statuses this desk actually records. A lead at interested_booking,
 * about to buy, counted in neither step, so the funnel showed a contact-rate
 * collapse that was an artifact of the array literal.
 */
const INTERESTED_STATUSES = new Set([
  'interested', 'interested_booking', 'interested_followup',
]);

/** Interested, or already bought. */
export const isInterestedStatus = (status?: string | null): boolean => {
  const value = String(status || '').toLowerCase();
  return INTERESTED_STATUSES.has(value) || value === 'converted';
};

/**
 * Whether anyone has actually reached this lead. Everything except a lead
 * nobody has touched — which is the honest reading of a status that has moved
 * off 'new', whatever it moved to.
 */
export const isContactedStatus = (status?: string | null): boolean => {
  const value = String(status || '').toLowerCase();
  return Boolean(value) && value !== 'new';
};

/** The Arabic label for either spelling; empty for an unset level. */
export const interestLevelLabel = (value?: string | null): string =>
  IL_LABEL[normalizeInterestLevel(value)] || '';

export const BRANCH_ENUM_LABELS: Record<string, string> = BRANCH_LABELS_AR;

export const PIE_COLORS = ['#6366f1', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#06b6d4', '#84cc16', '#f97316'];

export const PRESET_TAGS = ['VIP', 'اهتمام قوي', 'مرجأ', 'متابعة عاجلة', 'دفع جزئي', 'ضعيف الاهتمام', 'طالب', 'خارج مصر'];

export function getScoreBreakdown(lead: LeadItem) {
  const statusScore: Partial<Record<LeadStatus, number>> = {
    new: 5, contacted: 15, interested: 35, no_answer: 8, not_interested: 0, closed: 50, converted: 100, lost: 0,
  };
  const ilScore = normalizeInterestLevel(lead.interestLevel) === 'high' ? 30 : normalizeInterestLevel(lead.interestLevel) === 'medium' ? 15 : 5;
  const commScore = Math.min((lead.communications?.length || 0) * 5, 25);
  return [
    { label: 'حالة الليد', pts: statusScore[lead.status] ?? 0, max: 50 },
    { label: 'مستوى الاهتمام', pts: ilScore, max: 30, tip: lead.interestLevel !== 'high' ? `ارفعه لعالي +${30 - ilScore}` : '' },
    { label: 'تواصلات', pts: commScore, max: 25, tip: commScore < 25 ? `سجل تواصل إضافي +${25 - commScore}` : '' },
    { label: 'موعد متابعة', pts: lead.nextFollowUpDate ? 5 : 0, max: 5, tip: !lead.nextFollowUpDate ? 'أضف موعد +5' : '' },
    { label: 'كورسات مهتم بها', pts: (lead.interestedCourseIds?.length || 0) > 0 ? 10 : 0, max: 10, tip: !(lead.interestedCourseIds?.length) ? 'أضف كورس +10' : '' },
  ];
}

export const COMM_ICON: Record<string, string> = {
  call: 'هاتف',
  whatsapp: 'واتساب',
  email: 'إيميل',
  meeting: 'اجتماع',
  note: 'ملاحظة',
  payment_followup: 'متابعة دفع',
  new_course_sale: 'بيع كورس',
  certificate: 'شهادة',
};

export const COMM_LABEL: Record<string, string> = {
  call: 'مكالمة',
  whatsapp: 'واتساب',
  email: 'إيميل',
  meeting: 'اجتماع',
  note: 'ملاحظة',
  payment_followup: 'متابعة دفع',
  new_course_sale: 'بيع كورس',
  certificate: 'شهادة',
};

export function getLeadBranchRaw(lead: LeadItem): string {
  if (lead.branch) return lead.branch;
  if (lead.rawBranch) return lead.rawBranch;
  if (lead.notes) {
    const m = /الفرع:\s*([^|]+)/.exec(lead.notes);
    if (m) return m[1].trim();
  }
  return '';
}

/** A lead's contacts, newest first. The server sends them oldest first (a tie on the date keeps the order they were saved in), so a tie is reversed before the sort: contacts logged in the same minute used to show the oldest as the latest. */
export const communicationsNewestFirst = <T extends { date: string }>(list: readonly T[] | undefined | null): T[] =>
  [...(list || [])].reverse().sort((a, b) => b.date.localeCompare(a.date));
