import { useCallback, useEffect, useState } from 'react';
import { mysqlAdmin } from '../../../lib/mysqlapi';
import { useVisibleInterval } from '../../../../shared/useVisibleInterval';
import { CRM_CHANGED_EVENT } from '../../../lib/crmChanged';

/**
 * The bell's count of follow-ups due, for every employee who may see leads: one COUNT from the server, in the session's own scope. Refreshed every two minutes and after a write anywhere
 * (crmChanged). Only for a role that may see leads: the count is refused (403) to the others.
 */
export function useDueFollowups(enabled: boolean): number | null {
  const [dueFollowups, setDueFollowups] = useState<number | null>(null);
  const refreshDueFollowups = useCallback(() => {
    mysqlAdmin.getDueFollowups().then(res => setDueFollowups(Number(res?.due) || 0)).catch(() => { /* keep the last count */ });
  }, []);
  useVisibleInterval(refreshDueFollowups, 2 * 60 * 1000, enabled);
  useEffect(() => {
    if (!enabled) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onChanged = () => { clearTimeout(timer); timer = setTimeout(refreshDueFollowups, 300); };
    window.addEventListener(CRM_CHANGED_EVENT, onChanged);
    return () => { clearTimeout(timer); window.removeEventListener(CRM_CHANGED_EVENT, onChanged); };
  }, [enabled, refreshDueFollowups]);
  return dueFollowups;
}
