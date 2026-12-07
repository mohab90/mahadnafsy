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
  /** What the money was for (migration 476): COURSE, CERTIFICATE, CONSULTATION or OTHER. */
  refund_type?: string | null;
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

// What a refund was for, in words: the course's name when it was for a course, else its kind (7 Dec 2026).
const REFUND_KIND: Record<string, string> = { CERTIFICATE: 'استرداد شهادة', CONSULTATION: 'استرداد استشارة', OTHER: 'استرداد أخرى (كتاب، كارنيه، غيره)' };
export const refundFor = (row: RefundRow) => REFUND_KIND[String(row.refund_type || '').toUpperCase()] || row.course_title || 'مش مربوط بكورس';
