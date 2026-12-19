import { isWorkingStaff } from '../../../../lib/workingStaff';
// «مركز الأونلاين والتحصيل»: the rules the screen draws from — the teams (the browser's staff list joined with the server's), what each person did in the period, the
// targets, the way money is written, and the targets' save plan. Pure, so each is tested (api/tests/onlineTeamModelPinned.test.js).

export type TimeRange = 'today' | '7d' | '30d' | 'month' | 'all';
export type SubTab = 'overview' | 'online' | 'collection' | 'targets' | 'load';
export interface StaffTargets { [staffId: string]: number }

/** What GET /api/admin/online-team-summary adds up for the period. */
export type OnlineTeamSummary = {
  range: string;
  paid: { total: number; count: number };
  activeClients: number;
  overdue: { count: number; byCurrency: Record<string, number> };
  team?: { collection: { id: string; name: string }[]; online: { id: string; name: string }[] };
  weekly: Array<{ day: string; value: number }>;
  collectionWeekly: Array<{ day: string; value: number }>;
  staff: Record<string, {
    subs: number; csSubs: number; paymentsCount: number; revenue: number; collected: number;
    overdueCount: number; overdueByCurrency: Record<string, number>;
  }>;
};

/** A member of a team as the screen needs them (the staff list's own rows are wider). */
export type TeamMember = { id: string; name: string; role?: string; status?: string; phone?: string; joinedAt?: string; commissionRate?: number };

export const RANGE_OPTIONS: { key: TimeRange; label: string }[] = [
  { key: 'today', label: 'اليوم' },
  { key: '7d', label: '7 أيام' },
  { key: 'month', label: 'الشهر' },
  { key: '30d', label: '30 يوم' },
  { key: 'all', label: 'الكل' },
];

export const MOTIVATE_ONLINE = [
  'كل عميل راضٍ هو إنجاز حقيقي 💪',
  'خدمتك للعملاء تبني المعهد حجرة حجرة',
  'الاستجابة السريعة تفرق مع كل عميل',
  'اليوم فرصة جديدة لمساعدة عملاء أكثر',
];
export const MOTIVATE_COLLECTION = [
  'كل قسط محصل هو نجاح للفريق كله 🎯',
  'المتابعة الجيدة هي سر التحصيل المثالي',
  'ثقتهم بك تزيد باستمرارك معهم',
  'التنظيم والتركيز يحققان النتائج',
];
/** The line of the day: the same for everyone on the same weekday. */
export const motivationOf = (lines: string[], day: number): string => lines[((day % lines.length) + lines.length) % lines.length];

/** A share of a total, whole percent, never above 100; nothing of nothing is zero. */
export function pct(val: number, total: number): number {
  return total === 0 ? 0 : Math.min(100, Math.round((val / total) * 100));
}

/** A figure for a tile: millions as «م», thousands as «ك», the rest as it is. */
export function fmtMoney(n: number): string {
  return n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}م` : n >= 1000 ? `${(n / 1000).toFixed(1)}ك` : String(n);
}

export type CurrencyAmounts = Record<'EGP' | 'SAR' | 'USD', number>;
export const emptyCurrencyAmounts = (): CurrencyAmounts => ({ EGP: 0, SAR: 0, USD: 0 });
/** Currencies are never added into one figure; an amount of a currency the institute does not use is left out. */
export const addCurrencyAmount = (amounts: CurrencyAmounts, currency: unknown, amount: unknown) => {
  const code = String(currency || 'EGP').toUpperCase() as keyof CurrencyAmounts;
  if (code in amounts) amounts[code] += Number(amount) || 0;
};
export const formatCurrencyAmounts = (amounts: CurrencyAmounts): string =>
  (Object.entries(amounts) as [keyof CurrencyAmounts, number][])
    .filter(([, amount]) => amount > 0)
    .map(([currency, amount]) => `${fmtMoney(amount)} ${currency}`)
    .join(' · ') || '—';

/** The overdue amounts of a summary (or of one person), a currency each, with the three always present. */
export const overdueAmounts = (byCurrency: Record<string, number> | undefined): CurrencyAmounts => ({ ...emptyCurrencyAmounts(), ...byCurrency });

/**
 * A team: the browser's staff list (empty for the roles that cannot read it, and its role and status spellings vary) joined with the members the server names
 * (18 Nov 2026) — each person once, active ones only.
 */
export function teamOf<S extends { id: string; role?: string | null; status?: string | null; isTest?: boolean | null }>(
  staffMembers: S[], role: string, named?: { id: string; name: string }[],
): S[] {
  // Never a stopped or test account (lib/workingStaff.ts), whether it came from the staff list or the server's names.
  const have = staffMembers.filter(s => String(s.role || '').toLowerCase() === role && isWorkingStaff(s));
  const ids = new Set(have.map(s => s.id));
  const leftOut = new Set(staffMembers.filter(s => !isWorkingStaff(s)).map(s => s.id));
  return [...have, ...(named || []).filter(member => !ids.has(member.id) && !leftOut.has(member.id)).map(member => ({ id: member.id, name: member.name, role, status: 'active' }) as unknown as S)];
}

/** The two figures a week's chart draws: the day without its year, and the amount. */
export const chartData = (days: Array<{ day: string; value: number }> | undefined) => (days ?? []).map(d => ({ label: d.day.slice(5), value: d.value }));

export type OnlineStat<S> = { staff: S; paymentsCount: number; revenue: number; subsCount: number; target: number };
/** Each online-team member's period: their payments, revenue and clients, the target they hold, the most clients first. */
export function onlineStatsOf<S extends { id: string }>(team: S[], summary: OnlineTeamSummary | null, targets: StaffTargets): OnlineStat<S>[] {
  return team.map(s => {
    const mine = summary?.staff[s.id];
    return { staff: s, paymentsCount: mine?.paymentsCount ?? 0, revenue: mine?.revenue ?? 0, subsCount: mine?.subs ?? 0, target: targets[s.id] || 0 };
  }).sort((a, b) => b.subsCount - a.subsCount);
}

export type CollectionStat<S> = {
  staff: S; subsCount: number; overdueCount: number; overdueByCurrency: CurrencyAmounts; collected: number; target: number; commissionEarned: number;
};
/**
 * Each collection officer's period: what they collected against their target, what is overdue on their clients, and the commission that follows —
 * only once a target is set — the most collected first.
 */
export function collectionStatsOf<S extends { id: string; commissionRate?: number | null }>(team: S[], summary: OnlineTeamSummary | null, targets: StaffTargets): CollectionStat<S>[] {
  return team.map(s => {
    const mine = summary?.staff[s.id];
    const collected = mine?.collected ?? 0;
    const target = targets[s.id] || 0;
    const commissionEarned = target > 0 ? Math.round(collected * ((s.commissionRate || 0) / 100)) : 0;
    return {
      staff: s, subsCount: mine?.csSubs ?? 0, overdueCount: mine?.overdueCount ?? 0, overdueByCurrency: overdueAmounts(mine?.overdueByCurrency),
      collected, target, commissionEarned,
    };
  }).sort((a, b) => b.collected - a.collected);
}

/** The month's targets from the server's rows: a collection officer's is their revenue target, anyone else's their leads target. */
export function targetsFromRows(rows: Array<Record<string, unknown>>, roleOf: (staffId: string) => string | undefined): StaffTargets {
  const next: StaffTargets = {};
  rows.forEach(row => {
    const staffId = String(row.staffId || '');
    next[staffId] = Number(isCollectionJob(roleOf(staffId)) ? row.revenueTarget : row.leadsTarget) || 0;
  });
  return next;
}

export type TargetSave = { staff: { id: string; name?: string }; body: { staffId: string; period: string; leadsTarget?: number; revenueTarget?: number } };
/** The saves an edit needs: one per person whose target changed, the online team's as a leads target and the collection team's as a revenue target. */
export function pendingTargetSaves<S extends { id: string; name?: string }>(online: S[], collection: S[], editing: StaffTargets, saved: StaffTargets, period: string): TargetSave[] {
  return [
    ...online.map(s => ({ staff: s, body: { staffId: s.id, period, leadsTarget: editing[s.id] || 0 } })),
    ...collection.map(s => ({ staff: s, body: { staffId: s.id, period, revenueTarget: editing[s.id] || 0 } })),
  ].filter(({ staff }) => (editing[staff.id] || 0) !== (saved[staff.id] || 0));
}

/** What the table shows after the saves settled: every target that landed is applied, every one that failed keeps its old figure, and who failed is named. */
export function settleTargetSaves(pending: TargetSave[], results: PromiseSettledResult<unknown>[], editing: StaffTargets, saved: StaffTargets): { next: StaffTargets; failed: string[] } {
  const next: StaffTargets = { ...saved };
  const failed: string[] = [];
  results.forEach((result, i) => {
    const { staff } = pending[i];
    if (result.status === 'fulfilled') next[staff.id] = editing[staff.id] || 0;
    else failed.push(staff.name || staff.id);
  });
  return { next, failed };
}

/** The colour of a share of a target: done, on the way, behind. */
export const progressTone = (progress: number): 'done' | 'ok' | 'behind' => (progress >= 100 ? 'done' : progress >= 60 ? 'ok' : 'behind');

/** The medal of a rank, from the first; after the third, the number. */
export const medal = (i: number): string => (i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `${i + 1}.`);import { isCollectionJob } from '../../../../constants/permissions';

