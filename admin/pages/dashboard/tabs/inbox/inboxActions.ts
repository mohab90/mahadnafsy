// «المشاكل والتذاكر»: what the screen asks the server for, how it reads the answer, which buttons a row gets, and the words and body of the actions that ask a question first.
// Pure, so each is tested (api/tests/customerInboxActionsPinned.test.js).
import type { InboxItem, InboxOrigin } from './inboxModel';

export const INBOX_PAGE = 50;

type Counts = { active: number; archived: number };
export type OriginTotals = { client: Counts; staff: Counts };
/** What is waiting, late and under follow-up over EVERY ticket in view (and the website's messages), counted by the database. */
export type InboxTotals = { waiting: number; pending: number; overdue: number; oldestHours: number };
export type InboxView = 'waiting' | 'overdue' | 'pending';
export type InboxFilterArgs = {
  department: string; branchQueue: string; kind: '' | InboxOrigin; archived: boolean; pageNo: number;
  view: InboxView; source: 'all' | 'ticket' | 'contact'; category: string; priority: string;
  /** «mine», «none» or a staff id; empty for everyone. */
  owner: string; search: string;
};

/**
 * The query of GET /admin/cs/inbox: one page (fifty at a time, from the page number) of the work in hand or of the archive, narrowed on the server by the department, the branch queue,
 * the kind, the tile (waiting, late, under follow-up), the source, the type, the priority, the owner and the words typed. Nothing is filtered or counted in the browser.
 */
export function inboxQuery(args: InboxFilterArgs): string {
  const params = new URLSearchParams();
  if (args.department) params.set('department', args.department);
  if (args.branchQueue) params.set('branch', args.branchQueue);
  if (args.kind) params.set('origin', args.kind);
  if (args.archived) params.set('archive', '1');
  else if (args.view !== 'waiting') params.set('view', args.view);
  params.set('limit', String(INBOX_PAGE));
  params.set('offset', String(args.pageNo * INBOX_PAGE));
  if (args.source !== 'all') params.set('source', args.source);
  if (args.category) params.set('category', args.category);
  if (args.priority) params.set('priority', args.priority);
  if (args.owner) params.set('assignee', args.owner);
  if (args.search) params.set('q', args.search);
  return params.toString();
}

type InboxAnswer = {
  tickets?: unknown; contacts?: unknown; contactsTotal?: unknown; total?: unknown; archiveCount?: unknown; originCounts?: OriginTotals;
  counts?: Partial<InboxTotals>; websiteMessages?: Partial<Counts>; filterOptions?: { owners?: unknown; categories?: unknown };
} | null | undefined;
/** The answer as the screen holds it: no list is an empty list, no figure is NaN, and every figure is the server's. */
export function readInbox(inbox: InboxAnswer) {
  const owners = Array.isArray(inbox?.filterOptions?.owners) ? (inbox.filterOptions.owners as Array<{ id: unknown; name: unknown }>) : [];
  const categories = Array.isArray(inbox?.filterOptions?.categories) ? (inbox.filterOptions.categories as unknown[]) : [];
  return {
    tickets: Array.isArray(inbox?.tickets) ? (inbox.tickets as unknown[]) : [],
    contacts: Array.isArray(inbox?.contacts) ? (inbox.contacts as unknown[]) : [],
    contactsTotal: Number(inbox?.contactsTotal) || 0,
    /** Every ticket the filters match, for the pager. */
    total: Number(inbox?.total) || 0,
    archiveCount: Number(inbox?.archiveCount) || 0,
    originCounts: inbox?.originCounts ?? null,
    counts: {
      waiting: Number(inbox?.counts?.waiting) || 0, pending: Number(inbox?.counts?.pending) || 0,
      overdue: Number(inbox?.counts?.overdue) || 0, oldestHours: Number(inbox?.counts?.oldestHours) || 0,
    } as InboxTotals,
    websiteMessages: { active: Number(inbox?.websiteMessages?.active) || 0, archived: Number(inbox?.websiteMessages?.archived) || 0 },
    owners: owners.map((owner): [string, string] => [String(owner.id), String(owner.name || 'موظف')]),
    categories: categories.map(String),
  };
}

/** «١–٥٠ من ٢٠٠٨»: the first and last row of the page asked for, and the total. */
export const pageRange = (pageNo: number, total: number) => ({ from: total ? pageNo * INBOX_PAGE + 1 : 0, to: Math.min(total, (pageNo + 1) * INBOX_PAGE), hasNext: (pageNo + 1) * INBOX_PAGE < total });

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
