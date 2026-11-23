// What the signed-in account may open and do: one rule over the server's permission table (lib/access.ts) for the gate, the menu and the role bars,
// the employee's role as named questions, and whose lists the screens read. The questions with an answer are in dashboardRules.ts.
import { useCallback, useMemo } from 'react';
import { DASHBOARD_MENU_GROUPS, TOP_LEVEL_MENU_ITEMS, type TabKey } from '../navigation';
import { useCurrentStaff } from '../hooks/useCurrentStaff';
import { useAccess } from '../../../hooks/useAccess';
import { visibleMenu } from '../../../lib/access';
import { useBranches } from '../../../hooks/useBranches';
import type { StaffMember, StaffPermission } from '../../../types';
import { menuGroupsForBranch, mayOpenInBranch, readsOwnPayments } from './dashboardRules';

type Args = {
  currentStaff: StaffMember | null;
  isAdmin: boolean;
  staffSelf: unknown;
  activeTab: TabKey;
  physicalBranch: string | null | undefined;
  ownBranchRole: string | null | undefined;
};

export function useDashboardAccess({ currentStaff, isAdmin, staffSelf, activeTab, physicalBranch, ownBranchRole }: Args) {
  // What this account may open and do — one rule over the server's permission table (lib/access.ts).
  const access = useAccess();
  const roles = useCurrentStaff({ currentStaff });
  const branchesFromTable = useBranches();

  // Any non-admin staff member needs their own scoped data (not in SiteDataContext)
  // Server handles scoping via DATA_SCOPE — no need to enumerate roles here
  const isNonAdminStaff = !isAdmin && !!staffSelf;
  const usesStaffScopedData = isNonAdminStaff || roles.isOnlineManager;
  const confirmsTransfers = access.can('confirm_transfers') || access.can('manage_financial');
  const ownPayments = readsOwnPayments({ usesStaffScopedData, confirmsTransfers, activeTab, isOnlineManager: roles.isOnlineManager });

  // One rule for the gate, the menu and the role bars (lib/access.ts), over the permissions the server resolved for
  // this account (/api/auth/me): the menu used to ask the browser's copy of the role defaults by itself.
  const { can: accessCan } = access;
  const hasPermission = useCallback((perm: StaffPermission): boolean => accessCan(perm), [accessCan]);
  const canOpenTab = useCallback((tab: string) => mayOpenInBranch(access.canOpenTab(tab), ownBranchRole, physicalBranch), [access, ownBranchRole, physicalBranch]);

  const tagamoaOn = branchesFromTable.some(branch => String(branch.id).toUpperCase() === 'TAGAMOA');
  const visibleMenuGroups = useMemo(() => {
    const groups = menuGroupsForBranch(DASHBOARD_MENU_GROUPS, tagamoaOn, ownBranchRole);
    // Only what the viewer may open, by the gate's own rule (lib/access.ts visibleMenu).
    return visibleMenu(groups, access.viewer);
  }, [access.viewer, tagamoaOn, ownBranchRole]);

  // The entries that stand outside every group (navigation.tsx TOP_LEVEL_MENU_ITEMS), for the account that may open them.
  const topLevelItems = useMemo(() => TOP_LEVEL_MENU_ITEMS.filter(item => canOpenTab(item.key)), [canOpenTab]);

  return {
    access, ...roles, branchesFromTable, isNonAdminStaff, usesStaffScopedData, readsOwnPayments: ownPayments,
    hasPermission, canOpenTab, ownBranch: ownBranchRole, visibleMenuGroups, topLevelItems,
  };
}
