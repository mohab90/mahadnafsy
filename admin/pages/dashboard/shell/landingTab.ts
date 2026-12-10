// The screen /dashboard opens on for a job (hooks/useStaffRoleRedirects.ts). Kept free of React so the api tests run it.
import type { TabKey } from '../navigation';

/** The screen a job opens on at /dashboard; every other job opens on the employee's own page («staff_home», which needs no permission). */
export function landingTabOf(role: string | null | undefined): TabKey {
  if (role === 'reception_daqqi' || role === 'daqqi_manager') return 'daqqi_schedule';
  if (role === 'reception_tagamoa' || role === 'tagamoa_manager') return 'tagamoa_schedule';
  if (role === 'online_manager') return 'online_clients';
  if (role === 'sales_collection_manager') return 'leads';
  return 'staff_home';
}

/**
 * The landing screen, and only one the account may open: a job's screen its grid does not grant falls back to the employee's own page, so /dashboard never
 * opens on «غير مصرح بالوصول» (10 Dec 2026, the owner, previewing an employee's account).
 */
export function landingTabFor(role: string | null | undefined, canOpenTab: (tab: string) => boolean): TabKey {
  const landing = landingTabOf(role);
  return landing === 'staff_home' || canOpenTab(landing) ? landing : 'staff_home';
}
