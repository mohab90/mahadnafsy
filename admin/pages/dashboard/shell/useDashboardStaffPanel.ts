// What an employee's frame keeps from the server besides the lists: the bell (the in-app notifications), the count of payment proofs waiting, the presence beat,
// the employee's own data (the Dokki rounds, the team, the content), the follow-ups due and the online manager's figures, and the badges made from them.
import type { DaqqiRound, StaffMember } from '../../../types';
import { useNotificationsBell } from '../useNotificationsBell';
import { useStaffOwnData } from '../useStaffOwnData';
import { useOnlineManagerSummary } from '../useOnlineManagerSummary';
import { useDashboardBadges } from '../useDashboardBadges';
import { useDashboardFigures } from './useDashboardFigures';
import { useDueFollowups } from './useDueFollowups';
import { useScreenPresence } from './useScreenPresence';

type Args = {
  isAdmin: boolean;
  isOnlineManager: boolean;
  authUser: unknown;
  currentStaff: StaffMember | null | undefined;
  staffSelf: StaffMember | null | undefined;
  activeTab: string;
  onProfilePage: boolean;
  mayViewLeads: boolean;
  bulkSetDaqqiRounds: (rounds: DaqqiRound[]) => void;
  mergeContent: (values: Record<string, string>) => void;
};

export function useDashboardStaffPanel({ isAdmin, isOnlineManager, authUser, currentStaff, staffSelf, activeTab, onProfilePage, mayViewLeads, bulkSetDaqqiRounds, mergeContent }: Args) {
  // -- In-app Notifications Bell --------------------------------------------
  const {
    notifRows, setNotifRows,
    notifUnread, setNotifUnread,
    notifOpen, setNotifOpen,
    notifRef, notifError, refreshNotifs,
  } = useNotificationsBell(Boolean(authUser));

  // The payment proofs waiting (useDashboardFigures.ts).
  const { pendingProofsCount } = useDashboardFigures({ isAdmin });

  // «مين فاتح السيستم دلوقتي»: the panel says it is open, with the screen on show, once a minute while the tab is in front (and when it comes back to the
  // front), and at once when the screen changes — which counts, on the server, as something the employee did. Nothing else is sent: no address, no device.
  useScreenPresence(activeTab, Boolean(authUser) && !onProfilePage);

  // -- Own-data for non-admin staff: the Dokki rounds, the team and the content (no lists of clients or leads) ----
  const {
    salesOwnDaqqiRounds, setSalesOwnDaqqiRounds,
    onlineTeamMembers,
    salesDataLoading,
    fetchSalesData, fetchSalesDataIfStale,
  } = useStaffOwnData({
    isAdmin,
    isOnlineManager,
    permissions: (authUser as { permissions?: string[] | '*' | null } | null | undefined)?.permissions,
    staffSelf,
    currentStaff,
    setStaffScopedRounds: bulkSetDaqqiRounds,
    mergeContent,
  });
  // The bell's count, for every employee: one COUNT from the server, in the session's own scope, where it used
  // to be the leads loaded on every screen (the 500 newest for an admin, all of them for an employee) to count
  // their follow-ups. Refreshed every two minutes and after a write anywhere (crmChanged).
  // Only for a role that may see leads: the count is refused (403) to the others.
  // Not for the owner and the admin (29 Nov 2026): follow-ups are the reps' work, and a count of everyone's on the administration's bell was noise.
  const countsOwnFollowups = !!currentStaff && mayViewLeads && !isAdmin;
  const dueFollowups = useDueFollowups(countsOwnFollowups);
  // The online manager's badges and panels: the server counts and lists them (useOnlineManagerSummary).
  const onlineManagerSummary = useOnlineManagerSummary(isOnlineManager);
  const {
    staffNotifBadge,
    onlineMgrFollowupBadge,
    onlineMgrNewEventsBadge,
  } = useDashboardBadges({
    currentStaff,
    isOnlineManager,
    dueFollowups,
    onlineManagerSummary,
  });

  return {
    notifRows, setNotifRows, notifUnread, setNotifUnread, notifOpen, setNotifOpen, notifRef, notifError, refreshNotifs,
    pendingProofsCount, salesOwnDaqqiRounds, setSalesOwnDaqqiRounds, onlineTeamMembers, salesDataLoading, fetchSalesData, fetchSalesDataIfStale,
    onlineManagerSummary, staffNotifBadge, onlineMgrFollowupBadge, onlineMgrNewEventsBadge,
  };
}
