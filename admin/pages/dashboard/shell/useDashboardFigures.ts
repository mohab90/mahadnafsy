// The small figures the frame keeps up to date for the screens beside it: the payment proofs waiting (the menu's badge), the customers online now (the
// overview), and the books' own revenue. Each is one call to the server, refreshed on a timer while the tab is in view.
import { useCallback, useEffect, useState } from 'react';
import { mysqlAdmin } from '../../../lib/mysqlapi';
import { useVisibleInterval } from '../../../../shared/useVisibleInterval';
import { useFinancialScope } from '../../../hooks/useAggregateFinance';

export type OnlineUser = { uid: string; email?: string; displayName?: string; lastActiveAt: string };
export type BooksRevenue = { totalEgp: number; monthEgp: number; todayEgp: number; payments?: number };

/** What the presence endpoint answers, as the overview panel draws it. */
export const onlineUsersFrom = (rows: { uid: string; name?: string; email?: string; lastActiveAt: string }[]): OnlineUser[] =>
  rows.map(u => ({ uid: u.uid, email: u.email, displayName: u.name, lastActiveAt: u.lastActiveAt }));

/** The count of payment proofs still PENDING from the server's counts (an absent or non-numeric answer is zero). */
export const pendingProofsFrom = (counts: { byStatus?: { PENDING?: unknown } } | null | undefined): number => Number(counts?.byStatus?.PENDING) || 0;

export function useDashboardFigures({ isAdmin, signedIn, overviewShown }: { isAdmin: boolean; signedIn: boolean; overviewShown: boolean }) {
  const [pendingProofsCount, setPendingProofsCount] = useState(0);
  // Fetch pending payment proofs count once on mount (for sidebar badge)
  useEffect(() => {
    if (!isAdmin) return;
    mysqlAdmin.countPaymentProofs().then(counts => { setPendingProofsCount(pendingProofsFrom(counts)); }).catch(() => {});
  }, [isAdmin]);

  // «عملاء متصلون الآن»: fed by the customers' heartbeat (/api/me/heartbeat). It
  // was declared and never filled, so the panel always said nobody was online.
  const [onlineUsers, setOnlineUsers] = useState<OnlineUser[]>([]);
  useVisibleInterval(() => {
    mysqlAdmin.getOnlineUsers().then(rows => {
      setOnlineUsers(onlineUsersFrom(rows as { uid: string; name?: string; email?: string; lastActiveAt: string }[]));
    }).catch(() => { /* presence store down: the panel keeps its last answer */ });
  }, 60000, isAdmin && overviewShown);

  // The books' own revenue (the browser's sum only sees the newest 500 orders and
  // payments). Refreshed on a slow timer while the tab is in view; a failure
  // leaves the browser's figure on screen, as before.
  const [booksRevenue, setBooksRevenue] = useState<BooksRevenue | null>(null);
  // GET /api/admin/overview/revenue is refused (403) to an account whose data scope is none — HR — so it is not asked every five minutes on every screen.
  const financialScope = useFinancialScope();
  const refreshBooksRevenue = useCallback(() => {
    if (!signedIn || financialScope === 'none') return;
    mysqlAdmin.getOverviewRevenue().then(setBooksRevenue).catch(() => { /* keep the local figure */ });
  }, [signedIn, financialScope]);
  useVisibleInterval(refreshBooksRevenue, 5 * 60 * 1000);

  return { pendingProofsCount, onlineUsers, booksRevenue };
}
