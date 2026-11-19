import { CONTACT_SUBJECT, mapStatus, ageHours, isWaiting, isOverdue, type InboxItem, type InboxSource, type InboxStatus } from './inboxModel';

/* eslint-disable @typescript-eslint/no-explicit-any -- the rows are the server's, in its own column names */

/** The support tickets and the website's «مشكلة تقنية» messages not yet made a ticket, as one list of items. */
export function inboxItemsOf(tickets: any[], contacts: any[]): InboxItem[] {
  return [

    ...tickets.map((row): InboxItem => ({
      id: String(row.id),
      source: 'ticket',
      origin: row.origin === 'staff' ? 'staff' : 'client',
      title: row.subject || 'تذكرة',
      person: row.subscriber_name || row.subscriber_email || 'عميل',
      // A visitor with no client file wrote their number in the enquiry itself.
      phone: row.subscriber_phone || (String(row.body || '').match(/رقم الهاتف:\s*([+\d][\d\s-]{6,})/)?.[1] || '').trim(),
      email: row.subscriber_email || '',
      clientCode: row.client_code || '',
      subscriberId: row.subscriber_id || '',
      rootCause: row.root_cause || '',
      nextContactAt: row.next_contact_at ? String(row.next_contact_at).slice(0, 10) : '',
      branch: row.branch || '',
      raisedBy: row.raised_by_name || '',
      fromWebsite: ['web', 'web_contact', 'user_dashboard', 'ai_assistant'].includes(String(row.channel || '')),
      detail: row.body || '',
      status: mapStatus(row.status),
      category: row.category,
      priority: String(row.priority || 'medium'),
      department: row.department,
      assignedTo: row.assigned_to || '',
      assigneeName: row.assignee_name || '',
      sla: row.sla,
      escalated: !!row.escalated_at,
      escalationKind: row.escalation_kind || '',
      refundRequestId: row.refund_request_id || '',
      replies: Number(row.reply_count || 0),
      resolution: row.resolution_note || '',
      createdAt: row.created_at,
    })),
    ...contacts.map((row): InboxItem => ({
      id: String(row.id),
      source: 'contact',
      origin: 'client',
      title: row.subject && row.subject !== 'technical' ? `رسالة من الموقع — ${CONTACT_SUBJECT[row.subject] || row.subject}` : 'رسالة «مشكلة تقنية» من الموقع',
      fromWebsite: true,
      person: row.subscriber_name || 'زائر',
      phone: row.phone || '',
      email: row.subscriber_email || '',
      detail: row.preview || '',
      status: mapStatus(row.status),
      priority: String(row.priority || 'medium'),
      escalated: false,
      replies: 0,
      createdAt: row.created_at,
    })),
  ];
}

/** The figures over the tabs of the inbox: how many are waiting, overdue, in each status, and how long the longest wait is. */
export function inboxCounts(items: InboxItem[]) {
  return {
    waiting: items.filter(isWaiting).length,
    overdue: items.filter(isOverdue).length,
    open: items.filter(item => item.status === 'open').length,
    pending: items.filter(item => item.status === 'pending').length,
    done: items.filter(item => item.status === 'done').length,
    closed: items.filter(item => item.status === 'closed').length,
    all: items.length,
    oldestHours: Math.round(Math.max(0, ...items.filter(isWaiting).map(ageHours))),
  };
}

export type InboxFilters = {
  view: 'waiting' | 'overdue' | 'all' | InboxStatus;
  archived: boolean;
  sourceFilter: 'all' | InboxSource;
  categoryFilter: string;
  priorityFilter: string;
  ownerFilter: string;
  query: string;
  /** The signed-in employee's id, for «ليا». */
  mineId: string;
};

/** The items the screen lists: by tab, source, category, priority, owner and the words typed; waiting first and the longest-waiting at the top (the archive keeps the server's order). */
export function filterInbox(items: InboxItem[], filters: InboxFilters): InboxItem[] {
  const { view, archived, sourceFilter, categoryFilter, priorityFilter, ownerFilter, mineId } = filters;
  const q = filters.query.trim().toLowerCase();
  const kept = items.filter(item => {
    // The archive is every solved or closed problem, as the server ordered it (latest solved first).
    if (!archived && (view === 'waiting' ? !isWaiting(item) : view === 'overdue' ? !isOverdue(item) : view !== 'all' && item.status !== view)) return false;
    if (sourceFilter !== 'all' && item.source !== sourceFilter) return false;
    if (categoryFilter && item.category !== categoryFilter) return false;
    if (priorityFilter && item.priority !== priorityFilter) return false;
    if (ownerFilter === 'mine' ? item.assignedTo !== mineId : ownerFilter === 'none' ? !!item.assignedTo : ownerFilter && item.assignedTo !== ownerFilter) return false;
    if (!q) return true;
    return [item.title, item.person, item.phone, item.email, item.clientCode, item.detail]
      .some(value => String(value || '').toLowerCase().includes(q));
  });
  if (archived) return kept;
  // Waiting first, the longest-waiting at the top: reading down is the order to work in.
  return kept.sort((a, b) => (Number(isWaiting(b)) - Number(isWaiting(a))) || (ageHours(b) - ageHours(a)));
}

/** The employees who hold a problem, by name. */
export function ownersOf(items: InboxItem[]): [string, string][] {
  const seen = new Map<string, string>();
  items.forEach(item => { if (item.assignedTo) seen.set(item.assignedTo, item.assigneeName || 'موظف'); });
  return [...seen.entries()].sort((a, b) => a[1].localeCompare(b[1], 'ar'));
}

export const categoriesOf = (items: InboxItem[]): string[] => [...new Set(items.map(item => item.category).filter(Boolean) as string[])];
