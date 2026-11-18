import { branchLabels, normBranchKey } from '../../../../unified-client/constants';

export interface RefundRow {
  id: string;
  subscriber_id: string;
  subscriber_name?: string;
  subscriber_email?: string;
  subscriber_phone?: string;
  client_code?: string;
  subscriber_branch?: string;
  assigned_sales_name?: string;
  assigned_cs_name?: string;
  payment_id?: string | null;
  amount: number | string;
  refunded_amount?: number | string | null;
  currency: string;
  reason?: string;
  status: string;
  admin_note?: string;
  admin_notes?: string;
  decision_note?: string;
  created_at: string;
  booking_date?: string;
  resolved_at?: string;
  refunded_at?: string;
  handler_name?: string;
  escalated_at?: string;
  escalated_by_name?: string;
  blamed_staff_name?: string;
  blame_note?: string;
  course_title?: string;
  course_item?: string | null;
  course_total?: number | string;
  paid_total?: number | string;
  attended_count?: number;
  /** The last contact about it since it was asked for, from the client's contact log. */
  last_contact?: { outcome?: string | null; notes?: string | null; at?: string; by?: string | null; type?: string } | null;
  contacts_count?: number;
  /** Set when the request was opened from a customer-service problem («تحويل لاسترداد»). */
  ticket_id?: string | null;
  ticket_code?: string | null;
  has_ticket_history?: boolean;
}

export const normalizeStatus = (status?: string) => String(status || '').toUpperCase();
export const num = (value: unknown) => Number(value ?? 0) || 0;
export const money = (value: unknown, currency = 'EGP') => `${num(value).toLocaleString('ar-EG-u-nu-latn')} ${currency}`;
export const day = (value?: string) => (value ? String(value).slice(0, 10) : '—');
export const branchName = (branch?: string) => (branch ? branchLabels[normBranchKey(branch)] || branch : '—');
export const ownerOf = (row: RefundRow) => row.handler_name || row.assigned_cs_name || '';
// «واللي في الادارة»: raised to management, whatever its status.

export type RefundFilters = { statusFilter: string; courseFilter: string; branchFilter: string; ownerFilter: string; salesFilter: string; search: string };

/** The rows the table lists: by status tab (or «مرفوعة للإدارة»), course, branch, owner, salesperson and the words typed. */
export function filterRefunds(rows: RefundRow[], filters: RefundFilters): RefundRow[] {
  const { statusFilter, courseFilter, branchFilter, ownerFilter, salesFilter } = filters;
  const q = filters.search.trim().toLowerCase();
  return rows.filter(row => {
    if (statusFilter === 'ESCALATED' ? !row.escalated_at : statusFilter !== 'ALL' && normalizeStatus(row.status) !== statusFilter) return false;
    if (courseFilter && (row.course_title || '') !== courseFilter) return false;
    if (branchFilter && normBranchKey(row.subscriber_branch) !== branchFilter) return false;
    if (ownerFilter && ownerOf(row) !== ownerFilter) return false;
    if (salesFilter && (row.assigned_sales_name || '') !== salesFilter) return false;
    if (!q) return true;
    return [row.subscriber_name, row.subscriber_email, row.subscriber_phone, row.client_code, row.course_title]
      .some(field => String(field || '').toLowerCase().includes(q));
  });
}

/** How many requests each status tab holds. */
export function refundCounts(rows: RefundRow[]): Record<string, number> {
  const out: Record<string, number> = { ALL: rows.length, ESCALATED: rows.filter(r => r.escalated_at).length };
  rows.forEach(r => { const s = normalizeStatus(r.status); out[s] = (out[s] || 0) + 1; });
  return out;
}

/** The values the course, branch, owner and salesperson filters offer. */
export function refundOptions(rows: RefundRow[]) {
  const distinct = (pick: (row: RefundRow) => string) => [...new Set(rows.map(pick).filter(Boolean))].sort();
  return {
    course: distinct(row => row.course_title || ''),
    branch: distinct(row => normBranchKey(row.subscriber_branch)),
    owner: distinct(ownerOf),
    sales: distinct(row => row.assigned_sales_name || ''),
  };
}
