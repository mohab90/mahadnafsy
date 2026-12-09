import type { DaqqiRound, DaqqiRoundAttendee } from '../../../../types';

// What «العملاء الأونلاين» / «عملاء الدقي» (OnlineClientsTab) decides apart from drawing.

// Kept here so the URL parser and the tab strip agree on what a valid view is; an unknown ?view= falls back to 'active' rather than rendering an empty table.
export type OnlineViewTab = 'active' | 'no_subscription' | 'real-local' | 'real-saudi' | 'real-intl' | 'finished' | 'paused' | 'refunded' | 'old_data' | 'old_local' | 'booked2024' | 'booked2025';
export const ONLINE_VIEW_TABS: OnlineViewTab[] = ['active', 'no_subscription', 'real-local', 'real-saudi', 'real-intl', 'finished', 'paused', 'refunded', 'old_data', 'old_local', 'booked2024', 'booked2025'];

/** The view the address names, or the active clients. */
export const viewTabFromUrl = (raw: string | null): OnlineViewTab =>
  (raw && (ONLINE_VIEW_TABS as string[]).includes(raw) ? (raw as OnlineViewTab) : 'active');

/** «تحمل صفوف أقل بكتير» (19 Nov 2026): 50 rows a page, not 100 — half the download and half the drawing; a card layout shows 24. */
export const pageSizeFor = (layout: 'cards' | 'table') => (layout === 'cards' ? 24 : 50);

export type HousingInfo = { roundId: string; roundCode: string; receptionId: string; receptionName: string };

/**
 * subscriberId → the round the client follows. The client follows the round: whoever is the round's reception is the person responsible for the client
 * in it. A client in several rounds follows the latest booking, a running round over a finished one — the first round in the list used to win, whatever its age.
 */
export function buildHousingMap(rounds: DaqqiRound[] | null | undefined): Map<string, HousingInfo> {
  const housingMap = new Map<string, HousingInfo>();
  const chosen = new Map<string, { bookedAt: string; live: boolean }>();
  (rounds ?? []).forEach((round: DaqqiRound) => {
    (round.attendees ?? []).forEach((att: DaqqiRoundAttendee) => {
      const bookedAt = String(att.bookedAt || '');
      const live = round.status !== 'finished';
      const held = chosen.get(att.subscriberId);
      if (held && (held.live && !live || (held.live === live && held.bookedAt >= bookedAt))) return;
      chosen.set(att.subscriberId, { bookedAt, live });
      housingMap.set(att.subscriberId, {
        roundId: round.id,
        roundCode: round.code || round.id.slice(0, 6),
        receptionId: round.receptionId,
        receptionName: round.receptionName,
      });
    });
  });
  return housingMap;
}

export interface DistributionEntry { staffId: string; count: string }
export const BLANK_DISTRIBUTION: DistributionEntry[] = [{ staffId: '', count: '' }];

/**
 * The old-data distribution: the entries in order, each taking the next `count` of the clients nobody holds (never more than are left); an entry
 * without a person or a count, or when nothing is left, takes none.
 */
export function planDistribution<T>(plan: DistributionEntry[], unassigned: T[]): Array<{ staffId: string; clients: T[] }> {
  const out: Array<{ staffId: string; clients: T[] }> = [];
  let offset = 0;
  for (const entry of plan) {
    if (!entry.staffId || !entry.count) continue;
    const n = Math.min(Number(entry.count) || 0, unassigned.length - offset);
    if (n <= 0) continue;
    out.push({ staffId: entry.staffId, clients: unassigned.slice(offset, offset + n) });
    offset += n;
  }
  return out;
}
