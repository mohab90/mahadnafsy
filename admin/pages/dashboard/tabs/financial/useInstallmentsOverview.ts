import { useEffect, useState } from 'react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { CRM_CHANGED_EVENT } from '../../../../lib/crmChanged';
import type { SubscriberItem } from '../../../../types';

export const INSTALLMENTS_PAGE = 25;

export interface InstallmentsSummary {
  byCurrency: Array<{ currency: string; entries: number; outstanding: number; overdueEntries: number; overdue: number }>;
  plans: number;
  clients: number;
}
/** The owner's «متأخر» (api/lib/unpaidClients.js): clients who owe and paid nothing for `days` days — the figure «تقرير التقادم» shows. Null when it could not be read. */
export type LateOwing = { clients: number; egp: number; days: number } | null;
interface Answer { summary: InstallmentsSummary; late?: LateOwing; rows: SubscriberItem[]; total: number }

/** What the three cards and the pager need: the outstanding and the overdue in pounds (each currency converted by the rate it is given), the overdue entries, and the pages of the list. */
export function installmentFigures(summary: InstallmentsSummary | null, toEGP: (amount: number, currency: string) => number, total: number) {
  const byCurrency = summary?.byCurrency ?? [];
  const sum = (pick: (row: InstallmentsSummary['byCurrency'][number]) => number) => byCurrency.reduce((all, row) => all + toEGP(pick(row), row.currency), 0);
  return {
    totalOutstanding: sum(row => row.outstanding),
    totalOverdue: sum(row => row.overdue),
    overdueCount: byCurrency.reduce((all, row) => all + row.overdueEntries, 0),
    pages: Math.max(1, Math.ceil(total / INSTALLMENTS_PAGE)),
  };
}

const normalize = (row: SubscriberItem): SubscriberItem => ({ ...row, enrolledCourseIds: Array.isArray(row.enrolledCourseIds) ? row.enrolledCourseIds : [] });
const path = (branch: string | undefined, limit: number, offset: number) =>
  `/admin/finance/installments?limit=${limit}&offset=${offset}${branch ? `&branch=${encodeURIComponent(branch)}` : ''}`;

/**
 * «الأقساط»: what is owed, counted by the database over every client with a plan (api/lib/installmentsOverview.js), and the clients one page at a time.
 * It used to add up the plans of the first 500 clients the browser held. `page` is 0-based; asked again after any write (lib/crmChanged.ts).
 */
export type InstallmentsOverview = { summary: InstallmentsSummary | null; late?: LateOwing; rows: SubscriberItem[]; total: number; loading: boolean; failed: boolean };

export function useInstallmentsOverview(branch: string | undefined, page: number): InstallmentsOverview {
  const [state, setState] = useState<InstallmentsOverview>({ summary: null, rows: [], total: 0, loading: true, failed: false });
  const [stamp, setStamp] = useState(0);
  useEffect(() => {
    let current = true;
    setState(held => ({ ...held, loading: true, failed: false }));
    mysqlAdmin.adminGet<Answer>(path(branch, INSTALLMENTS_PAGE, page * INSTALLMENTS_PAGE))
      .then(answer => { if (current) setState({ summary: answer.summary, late: answer.late ?? null, rows: answer.rows.map(normalize), total: answer.total, loading: false, failed: false }); })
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
