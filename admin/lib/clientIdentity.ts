// Who may change an existing client's name, phone and second phone: customer service and the administration (1 Dec 2026, api/lib/clientIdentityRight.js refuses the rest).
import { useSiteData } from '../context/SiteDataContext';

export const IDENTITY_LOCKED_TEXT = 'بيتعدل من خدمة العملاء أو الإدارة بس';
const ROLES = new Set(['support', 'admin', 'manager', 'online_manager', 'daqqi_manager', 'sales_collection_manager']);

export function useCanEditClientIdentity(): boolean {
  const { isAdmin, currentStaff } = useSiteData();
  return isAdmin || ROLES.has(String(currentStaff?.role || '').toLowerCase());
}
