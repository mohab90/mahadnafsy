import { CONTACT_SUBJECT, mapStatus, type InboxItem } from './inboxModel';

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
      suggestedSubscriberId: row.subscriber_id ? '' : (row.suggested_subscriber_id || ''),
      suggestedClient: row.suggested_client || '',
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
      refundStatus: row.refund_status || '',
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
