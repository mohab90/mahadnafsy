import { useCallback, useState } from 'react';
import { CalendarOff } from 'lucide-react';
import { useSiteData } from '../../../context/SiteDataContext';
import { hasPermission, type PermissionKey, type RoleKey } from '../../../constants/permissions';
import { isLecturerRole } from '../../../../shared/staffDepartment';
import HrRequestsInbox from './hr-sections/HrRequestsInbox';
import HrLeavesPanel from './hr-sections/HrLeavesPanel';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

/**
 * «الطلبات والإجازات»: what waits for HR (leaves and salary advances) and the leaves themselves, in one place of its own under الموارد البشرية — it was a section inside the HR
 * system, behind a second row of tabs. Its menu entry carries the count of what is waiting (HrRequestsBadge); /dashboard/hr/requests and /dashboard/hr/leaves open this page.
 */
export default function HrRequestsTab({ notify }: { notify: NotifyFn }) {
  const { staffMembers, isAdmin, currentStaff } = useSiteData();
  // Deciding a request is manage_hr on the server; view_hr alone reads the list.
  const canManage = isAdmin || Boolean(currentStaff && hasPermission({ role: currentStaff.role as RoleKey, permissions: currentStaff.permissions as PermissionKey[] | undefined }, 'manage_hr'));
  const [, setPending] = useState(0);
  // One cue for both panels: a leave decided in the inbox leaves the panel below it, and one recorded below shows in the inbox (U14).
  const [version, setVersion] = useState(0);
  const changed = useCallback(() => setVersion(current => current + 1), []);
  const staff = (staffMembers || []).filter(member => !isLecturerRole(member.role));
  return (
    <div className="space-y-5" dir="rtl">
      <HrRequestsInbox notify={notify} canManage={canManage} onCount={setPending} version={version} onChanged={changed} />
      <div className="flex items-center gap-2 pt-1 text-sm font-extrabold text-gray-700"><CalendarOff size={16} /> الإجازات</div>
      <HrLeavesPanel notify={notify} staff={staff} version={version} onChanged={changed} />
    </div>
  );
}
