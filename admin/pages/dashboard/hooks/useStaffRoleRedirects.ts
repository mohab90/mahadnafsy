import { useEffect, useRef } from 'react';
import type { StaffMember } from '../../../types';
import type { TabKey } from '../navigation';
import { useAccess } from '../../../hooks/useAccess';
import { landingTabFor } from '../shell/landingTab';

type UseStaffRoleRedirectsArgs = {
  isAdmin: boolean;
  currentStaff: StaffMember | null;
  urlTab?: string;
  setActiveTabState: (tab: TabKey) => void;
};

export function useStaffRoleRedirects({
  isAdmin,
  currentStaff,
  urlTab,
  setActiveTabState,
}: UseStaffRoleRedirectsArgs) {
  const role = currentStaff?.role;
  // Read through a ref: the permissions refreshing must not send the employee back to the landing screen mid-work (the effect is keyed on who, not on what they hold).
  const { canOpenTab } = useAccess();
  const canOpen = useRef(canOpenTab);
  canOpen.current = canOpenTab;

  useEffect(() => {
    if (isAdmin || !currentStaff || urlTab) return;
    setActiveTabState(landingTabFor(role, tab => canOpen.current(tab)));
    // Keyed on currentStaff?.id, not the whole object. This picks the landing
    // tab for whoever is signed in; depending on the object would re-run it on
    // every SiteData refresh and yank staff back to their default tab mid-work.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin, currentStaff?.id, role, urlTab, setActiveTabState]);
}
