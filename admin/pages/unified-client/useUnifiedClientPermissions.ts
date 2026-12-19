import { isCollectionJob } from '../../constants/permissions';
import type { StaffMember } from '../../types';
import { hasPermission, type PermissionKey, type RoleKey } from '../../constants/permissions';
import { useCanDelete } from '../../hooks/useCanDelete';
import { correctsAnyPayment } from '../../lib/paymentCorrectors';

/**
 * What this screen's viewer may do to a client's record.
 *
 * `currentStaff` comes from the context, which resolves it once: the staff list
 * first, and GET /api/staff/me when that list is empty — which it is for the
 * ten roles out of sixteen that do not hold view_staff. This hook used to fetch
 * /staff/me itself, one of three components doing so on the same page load.
 */
export function useUnifiedClientPermissions(params: {
  isAdmin: boolean;
  currentStaff: StaffMember | null;
}) {
  const { isAdmin, currentStaff } = params;

  // Customer service runs the clients' pages with the online manager's hands «عاوز هنا يبقى عندها نفس التحكم بتاع المدير في الصفحات اللي بتظهرلها ماعدا المسح» (2 Nov 2026): the login, the stop / activate button, the
  // edit tab. Deleting stays with the owner's list (canDelete below), and so do the corrections of a recorded payment.
  const isCustomerService = String(currentStaff?.role || '').toLowerCase() === 'support';
  const isOnlineManager = currentStaff?.role === 'online_manager' || isCustomerService;
  const isCollectionManager = isCollectionJob(currentStaff?.role) || currentStaff?.role === 'manager';

  // Read the permission the server checks, not a list of role names. This was
  // three hardcoded roles against a route requiring manage_courses, so the
  // collection manager saw «كامل / محدود / عدد الفيديوهات» and every click came
  // back «Permission denied». Both sides say manage_financial now.
  //
  // Never collection, whatever its grid holds: «زر صلاحية الكورسات وتفاصيل
  // الكورسات مينفعش يظهر للتحصيل ابدا» — and the routes refuse the role.
  const canManageCourseAccess = isAdmin || isCustomerService || (currentStaff?.role !== 'collection' && hasPermission(currentStaff ? {
    role: currentStaff.role as RoleKey,
    permissions: currentStaff.permissions as PermissionKey[] | undefined,
  } : null, 'manage_financial'));

  // «زر صلاحيه الكورسات وتفاصيل الكورسات لازم يكون مقفول عند موظفين التحصيل»:
  // the table hid the button, and the client page still opened the whole
  // courses tab — prices, access, locking — to collection.
  const canSeeCourses = String(currentStaff?.role || '').toLowerCase() !== 'collection';

  // «تغيير او مسح دفعه او تغيير كورس لازم يكون من المدير فقط», and since 3 Dec 2026 the accountant too (lib/paymentCorrectors.ts, the server's line).
  const canCorrectPayments = correctsAnyPayment(isAdmin, currentStaff);

  // The receipts list is GET /api/admin/payment-proofs, view_financial — every
  // sales rep who opened a client asked for it and was refused (35 on 7 Oct).
  const canSeeProofs = isAdmin || hasPermission(currentStaff ? {
    role: currentStaff.role as RoleKey,
    permissions: currentStaff.permissions as PermissionKey[] | undefined,
  } : null, 'view_financial');

  // «بيانات الشهادة»: the English name, national id and course dates — customer service and the accounts by permission, and the sales and collection reps
  // on their own or nobody's clients (api/lib/certificateDataAccess.js; the server answers for a client of another rep).
  const canEditCertificateData = isAdmin || ['sales', 'collection', 'sales_collection'].includes(String(currentStaff?.role || '').toLowerCase())
    || ['manage_certificates', 'manage_financial'].some(permission => hasPermission(currentStaff ? {
    role: currentStaff.role as RoleKey,
    permissions: currentStaff.permissions as PermissionKey[] | undefined,
  } : null, permission as PermissionKey));

  // Deleting the client, or a note on them, is the owner's list's alone:
  // «شيل من صلاحيات اي شخص غير المدير وليد وحازم ومهاب الحذف اي ما كان» (12 Oct 2026).
  const canDelete = useCanDelete();

  return {
    currentStaff,
    isCustomerService,
    canCorrectPayments, canSeeProofs, canDelete, canEditCertificateData,
    isOnlineManager,
    isCollectionManager,
    canManageCourseAccess,
    canSeeCourses,
  };
}
