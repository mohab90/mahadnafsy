import { useCallback, useEffect, useState } from 'react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { CRM_CHANGED_EVENT } from '../../../../lib/crmChanged';

/**
 * How many payments wait for review — the badge on «مراجعة المدفوعات» — counted by the server (GET /api/admin/payments/review), for every branch or for the
 * one named ('daqqi' | 'tagamoa'). The books used to count them in the first 500 clients' payment lists. Asked again after any write (lib/crmChanged.ts).
 */
export function usePendingReviewCount(branch: string | undefined) {
  const [pendingReview, setPendingReview] = useState(0);
  const load = useCallback(() => {
    mysqlAdmin.adminGet<{ total?: number }>(`/admin/payments/review?status=pending&limit=1${branch ? `&branch=${encodeURIComponent(branch)}` : ''}${branch === 'daqqi' ? '&desk=1' : ''}`)
      .then(answer => setPendingReview(Number(answer.total) || 0))
      .catch(() => { /* the badge keeps its last value */ });
  }, [branch]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onChanged = () => { clearTimeout(timer); timer = setTimeout(load, 400); };
    window.addEventListener(CRM_CHANGED_EVENT, onChanged);
    return () => { clearTimeout(timer); window.removeEventListener(CRM_CHANGED_EVENT, onChanged); };
  }, [load]);
  return pendingReview;
}
