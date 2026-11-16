import { useCallback, useEffect, useState } from 'react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { CRM_CHANGED_EVENT } from '../../../../lib/crmChanged';
import type { SubscriberItem } from '../../../../types';

export const INSTALLMENTS_PAGE = 25;

export interface InstallmentsSummary {
  byCurrency: Array<{ currency: string; entries: number; outstanding: number; overdueEntries: number; overdue: number }>;
  plans: number;
  clients: number;
}
interface Answer { summary: InstallmentsSummary; rows: SubscriberItem[]; total: number }

const normalize = (row: SubscriberItem): SubscriberItem => ({ ...row, enrolledCourseIds: Array.isArray(row.enrolledCourseIds) ? row.enrolledCourseIds : [] });
const path = (branch: string | undefined, limit: number, offset: number) =>
  `/admin/finance/installments?limit=${limit}&offset=${offset}${branch ? `&branch=${encodeURIComponent(branch)}` : ''}`;

/**
 * «الأقساط»: what is owed, counted by the database over every client with a plan (api/lib/installmentsOverview.js), and the clients one page at a time.
 * It used to add up the plans of the first 500 clients the browser held. `page` is 0-based; asked again after any write (lib/crmChanged.ts).
 */
export function useInstallmentsOverview(branch: string | undefined, page: number) {
  const [state, setState] = useState<{ summary: InstallmentsSummary | null; rows: SubscriberItem[]; total: number; loading: boolean; failed: boolean }>(
    { summary: null, rows: [], total: 0, loading: true, failed: false });
  const [stamp, setStamp] = useState(0);
  useEffect(() => {
    let current = true;
    setState(held => ({ ...held, loading: true, failed: false }));
    mysqlAdmin.adminGet<Answer>(path(branch, INSTALLMENTS_PAGE, page * INSTALLMENTS_PAGE))
      .then(answer => { if (current) setState({ summary: answer.summary, rows: answer.rows.map(normalize), total: answer.total, loading: false, failed: false }); })
      .catch(() => { if (current) setState(held => ({ ...held, loading: false, failed: true })); });
    return () => { current = false; };
  }, [branch, page, stamp]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onChanged = () => { clearTimeout(timer); timer = setTimeout(() => setStamp(value => value + 1), 400); };
    window.addEventListener(CRM_CHANGED_EVENT, onChanged);
    return () => { clearTimeout(timer); window.removeEventListener(CRM_CHANGED_EVENT, onChanged); };
  }, []);
  return state;
}

/** Every client with a plan, a page at a time, for the debts file — it throws when a page cannot be read, so no file is made of part of the list. */
export async function fetchAllInstallmentClients(branch: string | undefined): Promise<SubscriberItem[]> {
  const all: SubscriberItem[] = [];
  for (let offset = 0; ; offset += 100) {
    const answer = await mysqlAdmin.adminGet<Answer>(path(branch, 100, offset));
    all.push(...answer.rows.map(normalize));
    if (offset + 100 >= answer.total || !answer.rows.length) return all;
  }
}
