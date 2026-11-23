// What a permission box opens, assembled from the real mapping: the menu entries that name it in TAB_PERMISSION_MAP, the server operations that name it in
// their guards (permissionRoutes.generated.ts, written by tools/gen-permission-routes.mjs), and the written notes (permissionNotes.ts).
import type { StaffPermission } from '../types';
import { DASHBOARD_MENU_GROUPS, TOP_LEVEL_MENU_ITEMS } from '../pages/dashboard/navigation';
import { TAB_PERMISSION_MAP } from '../pages/dashboard/tabPermissionMap';
import { PERMISSION_NOTES } from './permissionNotes';
import { PERMISSION_ROUTE_COUNTS } from './permissionRoutes.generated';

const MENU_LABEL: Record<string, string> = Object.fromEntries(
  [...TOP_LEVEL_MENU_ITEMS, ...DASHBOARD_MENU_GROUPS.flatMap(group => group.items)].map(item => [item.key, item.label]),
);

/** The tabs whose gate names this permission, alone or among several. */
export function tabsOpenedBy(key: string): string[] {
  return Object.entries(TAB_PERMISSION_MAP)
    .filter(([, gate]) => gate === key || (Array.isArray(gate) && (gate as string[]).includes(key)))
    .map(([tab]) => tab);
}

export type PermissionDetail = {
  /** Menu entries this box opens (it opens them alone, or one of several boxes does). */
  screens: string[];
  /** Screens inside other screens, with no entry of their own in the menu. */
  insideScreens: number;
  does: string;
  doesNot?: string;
  reads: number;
  writes: number;
};

export function describePermission(key: StaffPermission): PermissionDetail {
  const tabs = tabsOpenedBy(key);
  const note = PERMISSION_NOTES[key];
  const counts = PERMISSION_ROUTE_COUNTS[key] || { read: 0, write: 0 };
  return {
    screens: tabs.filter(tab => MENU_LABEL[tab]).map(tab => MENU_LABEL[tab]),
    insideScreens: tabs.filter(tab => !MENU_LABEL[tab]).length,
    does: note?.does || '',
    doesNot: note?.doesNot,
    reads: counts.read,
    writes: counts.write,
  };
}
