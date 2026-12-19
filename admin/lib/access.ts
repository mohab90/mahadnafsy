/**
 * What the signed-in account may open — one rule for the menu, the role bars, the tab gate and the
 * «ملخص الوصول» preview.
 *
 * Three answers to that question had grown apart (22 Oct 2026):
 *   - the menu filtered the browser's own copy of the role defaults with a bare `includes`, so it ignored the
 *     full-access roles, the branch managers' HR rule, the delete list and the inbox / «واتسابي» job rule — an
 *     admin-role employee off the delete list was offered «أرشيف العملاء» and refused it, a collection officer's
 *     grid offered the shared inbox the gate refuses them;
 *   - the tab gate asked constants/permissions.ts hasPermission, the same browser copy, which never applies the
 *     role overrides the owner saves in الإعدادات (the server does: api/lib/rbacOverrides.js);
 *   - the role bars and the access preview were hand-written lists nothing checked at render time — the online
 *     manager's «الأكاديمية» menu offered six screens their role cannot open.
 *
 * Now every one of them asks canOpenTab below, and the permissions it reads are the server's: /api/auth/me answers
 * the account's permission table resolved (role defaults, the owner's overrides, the account's own grid — api/
 * constants/permissions.js resolvePermissions). The browser's copy is only the fallback while that has not answered.
 * The server still refuses every request on its own; this decides what is offered.
 */
import { FULL_ACCESS_ROLES, ROLE_DATA_SCOPE, resolvePermissions, type PermissionKey, type RoleKey } from '../constants/permissions';
import { broadKey } from '../constants/finePermissions';
import { TAB_PERMISSION_MAP } from '../pages/dashboard/dashboardShared';
import type { TabKey } from '../pages/dashboard/navigation';
import { branchOfRole } from './physicalBranch';

export interface Viewer {
  /** The server's administrator (/api/auth/me isAdmin): every screen. */
  isAdmin: boolean;
  role: string;
  /** The account's permission table as the server resolved it: '*' or the list. */
  permissions: readonly string[] | '*';
  /** False for an account off the owner's delete list (/api/auth/me canDelete). */
  canDelete: boolean;
  /** The data scope the server applies to the account (all, branch:…, assigned_sales, …): the staff row's own, else the role's default. */
  dataScope: string;
}

/** The viewer, from what /api/auth/me said and — until it has — the staff record's own grid and role. */
export function viewerOf({ isAdmin, role, serverPermissions, staffPermissions, canDelete, dataScope }: {
  isAdmin: boolean;
  role?: string | null;
  serverPermissions?: readonly string[] | '*' | null;
  staffPermissions?: readonly string[] | null;
  canDelete?: boolean | null;
  dataScope?: string | null;
}): Viewer {
  const roleKey = String(role || '').toLowerCase();
  const permissions = serverPermissions === '*' || Array.isArray(serverPermissions)
    ? serverPermissions
    : roleKey
      ? resolvePermissions({ role: roleKey as RoleKey, permissions: staffPermissions as PermissionKey[] | null | undefined })
      : [];
  const scope = isAdmin ? 'all' : String(dataScope || (ROLE_DATA_SCOPE as Record<string, string>)[roleKey] || 'none');
  // The server tells a manager whose grid was saved the list, not '*': he holds what it says, like every other job (api/constants/permissions.js isGridBound).
  const gridBound = isAdmin && Array.isArray(serverPermissions);
  return { isAdmin: isAdmin && !gridBound, role: roleKey, permissions, canDelete: canDelete !== false, dataScope: scope };
}

const BRANCH_HR_ROLES = ['daqqi_manager', 'tagamoa_manager'];
// «حساب نور مسئول الموارد البشرية ليه بيظهره المساعد وليه يظهرله صفحه سجل النشاط شيلهم منه فورا ومن اي حد غير حازم والادارة» (the owner, 3 Dec 2026):
// the AI assistant and the activity log are the administration's — the ADMIN and MANAGER jobs (Hazem's) and the owner. The server holds the same line.
const ADMINISTRATION_JOBS = new Set(['admin', 'manager']);
const ADMINISTRATION_TABS = new Set(['ask_ai', 'activity', 'admin_reports']);
const AGGREGATE_ONLY_TABS = new Set(['recurring_expenses']);

/** Whether the viewer holds `permission` — api/constants/permissions.js hasPermission, with the owner's delete list. */
export function can(viewer: Viewer, permission: string): boolean {
  // «شيل من صلاحيات اي شخص غير المدير وليد وحازم ومهاب الحذف» (12 Oct 2026): before every other rule.
  if (permission.startsWith('delete_') && !viewer.canDelete) return false;
  if (viewer.isAdmin) return true;
  // The activity log is the administration's only (3 Dec 2026, api/constants/permissions.js ADMINISTRATION_ONLY_KEYS).
  if (permission === 'view_activity' || permission === 'correct_payments') return ADMINISTRATION_JOBS.has(viewer.role);
  if ((permission === 'manage_ai_settings' || permission === 'delete_leads') && !ADMINISTRATION_JOBS.has(viewer.role)) return false;
  if (FULL_ACCESS_ROLES.includes(viewer.role as RoleKey) && viewer.permissions === '*') return true;
  // A branch's own HR and books are a branch manager's whatever their grid says, and nobody else's (api/constants/permissions.js BRANCH_ONLY_KEYS).
  if (permission === 'branch_hr' || permission === 'branch_books') return BRANCH_HR_ROLES.includes(viewer.role);
  if (BRANCH_HR_ROLES.includes(viewer.role)) {
    const broad = broadKey(permission);
    if (broad === 'view_hr' || broad === 'manage_hr') return false;
    // The accounts and the approval of transfers are not a branch manager's (22 Nov 2026); his branch's books are (branch_books).
    if (broad === 'view_financial' || permission === 'confirm_transfers') return false;
  }
  return viewer.permissions === '*' || viewer.permissions.includes(permission);
}

/** «واتسابي» is every employee's; the shared inbox goes by its own permission only (api/constants/permissions.js canUseChannel). */
function canUseChannel(viewer: Viewer, channel: 'inbox' | 'whatsapp'): boolean {
  return channel === 'inbox' ? can(viewer, 'use_team_inbox') : true;
}

/**
 * Whether the viewer may open `tab`: the job rule for the two message screens, else TAB_PERMISSION_MAP — null is
 * the person's own page, a list is any one of them, and a tab nobody mapped stays closed.
 */
export function canOpenTab(viewer: Viewer, tab: string): boolean {
  if (viewer.isAdmin) return true;
  if (ADMINISTRATION_TABS.has(tab)) return ADMINISTRATION_JOBS.has(viewer.role);
  if (tab === 'team_inbox' || tab === 'whatsapp_web') return canUseChannel(viewer, tab === 'team_inbox' ? 'inbox' : 'whatsapp');
  // Screens whose route answers only the company's or a branch's books (api/lib/financialScope.js: an account that sees its own clients gets a 403): the collection desk
  // holds view_financial and was offered «المصروفات المتكررة», which refused it.
  if (AGGREGATE_ONLY_TABS.has(tab) && !(viewer.dataScope === 'all' || viewer.dataScope.startsWith('branch:'))) return false;
  // A Dokki employee is confined to Dokki: Tagamoa's screens ask for Tagamoa's data, which the server refuses them (lab sweep of 7 Nov 2026: seven refusals for the Dokki desk).
  if (tab.startsWith('tagamoa_') && branchOfRole(viewer.role) === 'DAQQI') return false;
  // The online team's page is not a branch desk's: the server refuses it the summary (api/routes/admin/stafflists.js notABranchDesk; 6 Dec 2026, X1).
  if (tab === 'online_hub' && viewer.dataScope.startsWith('branch:')) return false;
  const required = TAB_PERMISSION_MAP[tab as TabKey];
  if (required === null) return true;
  if (Array.isArray(required)) return required.some(permission => can(viewer, permission));
  return required !== undefined && can(viewer, required);
}

/** The menu groups with only the screens the viewer may open, and no empty group. */
export function visibleMenu<G extends { items: Array<{ key: string; supersededBy?: string }> }>(groups: readonly G[], viewer: Viewer): G[] {
  // An entry that a newer screen replaced is not offered to whoever may open the newer one.
  const current = (item: { key: string; supersededBy?: string }) => !item.supersededBy || !canOpenTab(viewer, item.supersededBy);
  return groups
    .map(group => ({ ...group, items: group.items.filter(item => current(item) && (viewer.isAdmin || canOpenTab(viewer, item.key))) }))
    .filter(group => group.items.length > 0);
}
