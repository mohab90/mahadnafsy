// The dashboard's rules that are a question with an answer: which part of the menu a branch's staff see, whether a tab may open, whose payments the payments
// screen reads, and what a screen loads when it opens. Pure, so each is tested with the values the lab and the production log showed.
import { fullCrmDataTabs, fullLeadTabs, fullSubscriberTabs } from '../dashboardTabGroups';
import { listsForTab } from '../tabSiteLists';
import { staffSkipsSiteLists } from '../staffListTabs';
import type { SiteList } from '../../../context/site-data-hooks/siteLists';

type MenuGroup = { key: string };
type PhysicalBranch = 'DAQQI' | 'TAGAMOA' | string | null | undefined;

/** The Tagamoa section shows once the branch is on (الإعدادات ← الفروع), and a branch's own staff see their branch's section only. */
export function menuGroupsForBranch<G extends MenuGroup>(groups: readonly G[], tagamoaOn: boolean, ownBranch: PhysicalBranch): G[] {
  return groups.filter(group => {
    if (group.key === 'tagamoa') return tagamoaOn && ownBranch !== 'DAQQI';
    if (group.key === 'daqqi') return ownBranch !== 'TAGAMOA';
    return true;
  });
}

/**
 * Which entries stand outside the groups, and the groups without them (24 Nov 2026, the owner): for the manager job the standalone entries the account may
 * open go first and leave their group; for every other account nothing stands outside and the groups are unchanged («قاعدة العملاء» stays in «الأونلاين»).
 */
export function placeTopLevel<I extends { key: string }, G extends { items: I[] }>(
  groups: readonly G[], topLevel: readonly I[], role: string | null | undefined, topLevelRole: string, mayOpen: (key: string) => boolean,
): { groups: G[]; topLevel: I[] } {
  if (String(role || '').toLowerCase() !== topLevelRole) return { groups: [...groups], topLevel: [] };
  const outside = topLevel.filter(item => mayOpen(item.key));
  const keys = new Set(outside.map(item => item.key));
  const inside = groups.map(group => ({ ...group, items: group.items.filter(item => !keys.has(item.key)) })).filter(group => group.items.length > 0);
  return { groups: inside, topLevel: outside };
}

/**
 * A tagamoa_* address draws the Dokki screen for the Tagamoa branch, so the gate sees a Dokki name; a Dokki employee asking for Tagamoa's is refused here, before
 * the screen asks Tagamoa's data (which the server refuses them: the lab's role sweep, 7 Nov 2026).
 */
export const mayOpenInBranch = (gateAllows: boolean, ownBranchRole: PhysicalBranch, shownBranch: PhysicalBranch): boolean =>
  gateAllows && !(ownBranchRole === 'DAQQI' && shownBranch === 'TAGAMOA');

/**
 * «حساب هنا شايف: قيد المراجعة 0، مؤكدة 500، التحويلات 0»: an employee's payments screen was the 500 newest payments of THEIR clients, every one marked paid,
 * so a pending payment never showed and 500 was only the size of the list. Whoever confirms transfers reads the institute's real list on that screen, with
 * its real statuses, like the administration.
 */
export function readsOwnPayments(args: { usesStaffScopedData: boolean; confirmsTransfers: boolean; activeTab: string; isOnlineManager: boolean }): boolean {
  return args.usesStaffScopedData && !(args.confirmsTransfers && args.activeTab === 'orders' && !args.isOnlineManager);
}

export type LoadPlan = { full: 'crm' | 'leads' | 'subscribers' | null; lists: readonly SiteList[] };

/** The screens that read a whole table: both tables, the leads only, the clients only (dashboardTabGroups.ts). Passed in by the tests. */
type TableGroups = { crm: ReadonlySet<string>; leads: ReadonlySet<string>; subscribers: ReadonlySet<string> };
const TABLE_GROUPS: TableGroups = { crm: fullCrmDataTabs, leads: fullLeadTabs, subscribers: fullSubscriberTabs };

/**
 * What a screen loads when it opens. A whole table is asked for only by an account that may read it: the accountant opens «الاشتراكات المتكررة» (view_financial)
 * and the full load of the clients answered 403 twice and surfaced as «مفيش عندك صلاحية» (5 Nov 2026). Such an account sees the screen without the rows it may
 * not read. «عملائي» for an employee reads a page at a time from the server: no full list, in the context or out of it. Then the lists the screen reads that no
 * longer come with the panel (tabSiteLists.ts); an employee's version of a screen that pages from the server does not read the lists the administration's does.
 */
export function loadPlanForTab(args: {
  activeTab: string; clientsArePaged: boolean; mayReadLeads: boolean; mayReadClients: boolean; usesStaffScopedData: boolean; readsOwnPayments: boolean;
}, groups: TableGroups = TABLE_GROUPS): LoadPlan {
  const { activeTab, clientsArePaged, mayReadLeads, mayReadClients, usesStaffScopedData } = args;
  let full: LoadPlan['full'] = null;
  if (groups.crm.has(activeTab)) { if (mayReadLeads && mayReadClients) full = 'crm'; }
  else if (groups.leads.has(activeTab)) { if (mayReadLeads) full = 'leads'; }
  else if (groups.subscribers.has(activeTab) && !clientsArePaged) { if (mayReadClients) full = 'subscribers'; }
  const skipped = args.readsOwnPayments ? staffSkipsSiteLists(activeTab) : (usesStaffScopedData ? staffSkipsSiteLists(activeTab).filter(list => list !== 'orders') : []);
  const wanted = listsForTab(activeTab);
  return { full, lists: skipped.length ? wanted.filter(list => !skipped.includes(list)) : wanted };
}
