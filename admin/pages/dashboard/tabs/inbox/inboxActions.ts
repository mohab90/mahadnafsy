// «المشاكل والتذاكر»: what the screen asks the server for, how it reads the answer, which buttons a row gets, and the words and body of the actions that ask a question first.
// Pure, so each is tested (api/tests/customerInboxActionsPinned.test.js).
import type { InboxItem, InboxOrigin } from './inboxModel';

export const ARCHIVE_PAGE = 50;

type Counts = { active: number; archived: number };
export type OriginTotals = { client: Counts; staff: Counts };

/**
 * The query of GET /admin/cs/inbox: the department, the branch queue and the kind (a clients' problem or an internal case) when set. The archive adds its page (fifty at a time,
 * from the page number) and its search; the active list is never paged or searched on the server.
 */
export function inboxQuery(args: { department: string; branchQueue: string; kind: '' | InboxOrigin; archived: boolean; pageNo: number; archiveQ: string }): string {
  const params = new URLSearchParams();
  if (args.department) params.set('department', args.department);
  if (args.branchQueue) params.set('branch', args.branchQueue);
  if (args.kind) params.set('origin', args.kind);
  if (args.archived) {
    params.set('archive', '1');
    params.set('limit', String(ARCHIVE_PAGE));
    params.set('offset', String(args.pageNo * ARCHIVE_PAGE));
    if (args.archiveQ) params.set('q', args.archiveQ);
  }
  return params.toString();
}

type InboxAnswer = { tickets?: unknown; contacts?: unknown; archiveCount?: unknown; originCounts?: OriginTotals } | null | undefined;
/**
 * The answer as the screen holds it: no list is an empty list; the website's answered messages are one list and not a paged one, so they come only with the archive's first page;
 * what is waiting is counted only from the active list (so the tab's badge stays right while the archive is open).
 */
export function readInbox(inbox: InboxAnswer, archived: boolean, pageNo: number) {
  const tickets = Array.isArray(inbox?.tickets) ? (inbox.tickets as unknown[]) : [];
  const contacts = Array.isArray(inbox?.contacts) && (!archived || pageNo === 0) ? (inbox.contacts as unknown[]) : [];
  return {
    tickets,
    contacts,
    archiveCount: Number(inbox?.archiveCount) || 0,
    originCounts: inbox?.originCounts ?? null,
    activeCount: archived ? null : tickets.length + (Array.isArray(inbox?.contacts) ? inbox.contacts.length : 0),
  };
}

export type RowButtons = {
  /** «رد» for a client's ticket, «فتح» for anything else. */
  openLabel: 'رد' | 'فتح';
  take: boolean; resolve: boolean; escalate: boolean; refund: boolean; reopen: boolean; profile: boolean;
  convert: boolean; markReplied: boolean;
};

/**
 * The buttons of one row. A ticket that is still open can be taken (unless it is already mine, or nobody is signed in), solved, escalated (once) and, when it belongs to a client,
 * turned into a refund; a solved or closed one can only be reopened. A website message can be turned into a ticket and marked answered. (Deleting is the administration's, asked beside the button.)
 */
export function rowButtons(item: Pick<InboxItem, 'source' | 'status' | 'origin' | 'assignedTo' | 'escalated' | 'subscriberId' | 'clientCode'>, who: { staffId: string | null }): RowButtons {
  const ticket = item.source === 'ticket';
  const closed = item.status === 'done' || item.status === 'closed';
  const mine = !!who.staffId && item.assignedTo === who.staffId;
  return {
    openLabel: ticket && item.origin !== 'staff' ? 'رد' : 'فتح',
    take: ticket && !closed && !mine && !!who.staffId,
    resolve: ticket && !closed,
    escalate: ticket && !closed && !item.escalated,
    refund: ticket && !closed && !!item.subscriberId,
    reopen: ticket && closed,
    profile: ticket && !!item.clientCode,
    convert: !ticket,
    markReplied: !ticket && item.status !== 'done',
  };
}

/** The question asked before a problem is solved or closed: how it was solved, or why it is closed without a solution. */
export function resolveDialog(status: 'resolved' | 'closed') {
  const solved = status === 'resolved';
  return {
    title: solved ? 'اتحلت إزاي؟' : 'سبب القفل',
    message: solved
      ? 'اكتب المشكلة اتحلت إزاي — بيتسجل على التذكرة وفي ملف العميل.'
      : 'ليه بتتقفل من غير حل؟ — بيتسجل على التذكرة وفي ملف العميل.',
    placeholder: solved ? 'الحل' : 'السبب',
    confirmLabel: solved ? 'اتحلت' : 'قفل',
  };
}

/** A closing with no reason is refused; a solving with no words is allowed. */
export const closeReasonError = (status: 'resolved' | 'closed', reason: string): string | null => (status === 'closed' && !reason.trim() ? 'سبب القفل مطلوب' : null);

/** The body of the status change: the status, and the reason only when there is one. */
export const resolveBody = (status: 'resolved' | 'closed', reason: string) => ({ status, ...(reason ? { closed_reason: reason } : {}) });

export const resolveOk = (status: 'resolved' | 'closed'): string => (status === 'resolved' ? 'اتسجلت إنها اتحلت' : 'اتقفلت');

/** The line after handing a problem over: to a colleague by name, or taking the owner off. */
export const assignOk = (staffId: string, pickedName?: string): string => (staffId ? `اتحولت لـ${pickedName || 'الزميل'}` : 'اتشال المسئول');
