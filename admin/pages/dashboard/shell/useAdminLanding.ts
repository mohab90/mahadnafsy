// /dashboard names no tab: for the owner and the administrators it opens the first screen of their menu («لوحة الإدارة»), not the deleted «نظرة عامة».
// Staff keep their role's own landing (hooks/useStaffRoleRedirects.ts: the Dokki desk on its schedule, the online manager on its clients…): from 19 Nov
// this effect ran for them too, raced that landing and opened another screen — the Dokki manager could not get past the sign-in.
import { useEffect } from 'react';
import { isTabKey, type TabKey } from '../navigation';

type Args = {
  isAdmin: boolean;
  urlTab: string | undefined;
  onProfilePage: boolean;
  firstMenuTab: string | undefined;
  setActiveTab: (tab: TabKey) => void;
};

export function useAdminLanding({ isAdmin, urlTab, onProfilePage, firstMenuTab, setActiveTab }: Args): void {
  useEffect(() => {
    if (!isAdmin || urlTab || onProfilePage || !firstMenuTab || !isTabKey(firstMenuTab)) return;
    setActiveTab(firstMenuTab);
  // When the menu is known, and whenever the address is /dashboard again: a later change of the menu cannot move a screen the person chose (the address then names it).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin, firstMenuTab, urlTab]);
}
