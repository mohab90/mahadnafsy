// The small figure the frame keeps for the screens beside it: the payment proofs waiting (the menu's badge). The customers online and the books' revenue it
// also kept fed only «نظرة عامة», deleted on 18 Nov 2026.
import { useEffect, useState } from 'react';
import { mysqlAdmin } from '../../../lib/mysqlapi';

/** The count of payment proofs still PENDING from the server's counts (an absent or non-numeric answer is zero). */
export const pendingProofsFrom = (counts: { byStatus?: { PENDING?: unknown } } | null | undefined): number => Number(counts?.byStatus?.PENDING) || 0;

export function useDashboardFigures({ isAdmin }: { isAdmin: boolean }) {
  const [pendingProofsCount, setPendingProofsCount] = useState(0);
  // Fetch pending payment proofs count once on mount (for sidebar badge)
  useEffect(() => {
    if (!isAdmin) return;
    mysqlAdmin.countPaymentProofs().then(counts => { setPendingProofsCount(pendingProofsFrom(counts)); }).catch(() => {});
  }, [isAdmin]);

  return { pendingProofsCount };
}
