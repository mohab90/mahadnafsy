import { cairoStamp } from '../../../../../shared/cairoDate';
import { BRANCH_LABELS_AR } from '../../../../../shared/branchLabels';

// The support inbox's vocabulary and its rules of «waiting» and «overdue» (they were the first 90 lines of the 920-line screen).
export type InboxSource = 'ticket' | 'contact';
export type InboxStatus = 'open' | 'pending' | 'done' | 'closed';

/** Who raised it: the client (the site, their dashboard, the assistant, a rating), or an employee — an internal case. */
export type InboxOrigin = 'client' | 'staff';

export type InboxItem = {
  id: string;
  source: InboxSource;
  origin: InboxOrigin;
  title: string;
  person: string;
  phone?: string;
  email?: string;
  clientCode?: string;
  subscriberId?: string;
  /** A website enquiry whose phone or email matches a client: that client, for the employee to confirm before it is tied to the file. */
  suggestedSubscriberId?: string;
  suggestedClient?: string;
  rootCause?: string;
  nextContactAt?: string;
  detail?: string;
  status: InboxStatus;
  category?: string;
  priority: string;
  department?: string;
  assignedTo?: string;
  assigneeName?: string;
  branch?: string;
  raisedBy?: string;
  fromWebsite?: boolean;
  sla?: string;
  escalated: boolean;
  /** The refund request this problem was handed to, once «تحويل لاسترداد» was used. */
  refundRequestId?: string;
  /** Where the refund it became stands: PENDING / HANDLING while the money has not gone back. */
  refundStatus?: string;
  /** «مهم جدا» or «متكررة» — what the administration was told it is. */
  escalationKind?: string;
  replies: number;
  resolution?: string;
  createdAt?: string;
};

export const STATUS_META: Record<InboxStatus, { label: string; cls: string }> = {
  open: { label: 'جديدة', cls: 'bg-amber-100 text-amber-800' },
  pending: { label: 'تحت المتابعة', cls: 'bg-blue-100 text-blue-800' },
  done: { label: 'اتحلت', cls: 'bg-emerald-100 text-emerald-800' },
  closed: { label: 'مقفولة', cls: 'bg-slate-100 text-slate-600' },
};
export const CATEGORY_LABEL: Record<string, string> = {
  client_problem: 'مشكلة عميل', complaint: 'شكوى', technical: 'مشكلة تقنية', course_access: 'وصول للكورس',
  billing: 'مدفوعات', refund: 'استرداد', certificate: 'شهادات', consultation: 'استشارة',
  sales_inquiry: 'استفسار مبيعات', hr_inquiry: 'موارد بشرية', general: 'عام',
};
export const BRANCH_LABEL: Record<string, string> = { ...BRANCH_LABELS_AR, ONLINE: 'أونلاين' };
export const CONTACT_SUBJECT: Record<string, string> = {
  general: 'استفسار عام', courses: 'الكورسات', course: 'الكورسات', prices: 'الأسعار', payment: 'الدفع', complaint: 'شكوى', consultation: 'استشارة', partnership: 'تعاون',
};
export const PRIORITY_META: Record<string, { label: string; cls: string }> = {
  urgent: { label: 'عاجلة', cls: 'text-red-700' },
  high: { label: 'عالية', cls: 'text-orange-700' },
  medium: { label: 'متوسطة', cls: 'text-slate-600' },
  low: { label: 'منخفضة', cls: 'text-slate-400' },
};

export function mapStatus(raw?: string): InboxStatus {
  const value = String(raw || '').toLowerCase();
  if (['resolved', 'replied', 'done'].includes(value)) return 'done';
  if (value === 'closed') return 'closed';
  if (['in_progress', 'inprogress', 'pending', 'read'].includes(value)) return 'pending';
  return 'open';
}

export function fmtDate(value?: string) {
  if (!value) return '';
  return cairoStamp(value) || String(value).slice(0, 16);
}

export const ageHours = (item: InboxItem) =>
  item.createdAt ? Math.max(0, (Date.now() - new Date(item.createdAt).getTime()) / 3600000) : 0;
export const isWaiting = (item: InboxItem) => item.status === 'open' || item.status === 'pending';
// The ticket's own SLA (api/lib/ticketRouting.js) when it has one; a website
// message has none, so a full day unanswered is late.
export const isOverdue = (item: InboxItem) => isWaiting(item) && (item.sla ? item.sla === 'overdue' : ageHours(item) > 24);
export const waitedFor = (item: InboxItem) => {
  const hours = Math.round(ageHours(item));
  const minutes = Math.round(ageHours(item) * 60);
  return minutes < 5 ? 'وصلت دلوقتي' : minutes < 60 ? `مستنية ${minutes} دقيقة` : hours < 24 ? `مستنية ${hours} ساعة` : `مستنية ${Math.round(hours / 24)} يوم`;
};

export type TicketReply = { id: string; text: string; author: string; isStaff: boolean; at: string; internal: boolean };
/** A row of ticket_replies as the server sends it; an internal note never reached the client. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the server's row, in its own column names
export const replyOf = (r: any): TicketReply => ({
  id: String(r.id),
  text: r.body || '',
  author: r.author_name || (String(r.author_type || '').toUpperCase() === 'CLIENT' ? 'العميل' : 'خدمة العملاء'),
  isStaff: String(r.author_type || '').toUpperCase() !== 'CLIENT',
  at: r.created_at || '',
  internal: Number(r.is_internal) === 1,
});
export type TimelineRow = { event_type: string; actor_name?: string; to_value?: string; detail?: string; created_at: string };
export type CannedResponse = { id: string; title: string; body: string; category: string };
export const EVENT_LABEL: Record<string, string> = {
  created: 'اتفتحت', routed: 'اتوجهت', assigned: 'اتسلمت', replied: 'رد', status_changed: 'الحالة اتغيرت',
  escalated: 'اتصعدت للإدارة', converted: 'اتحولت من رسالة', priority_changed: 'الأولوية اتغيرت', archived: 'اتحذفت', note: 'ملاحظة', contacted: 'تواصل مع العميل',
  client_linked: 'اتربطت بملف العميل', client_dismissed: 'العميل المقترح مش هو',
};

