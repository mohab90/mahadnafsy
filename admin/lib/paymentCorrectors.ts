// Who may correct a payment (its course, amount, method…): the same line as the server's (api/lib/paymentCorrections.js canCorrectPayments, correctedBranchOf).
// The owner, ADMIN, MANAGER and the ACCOUNTANT any payment; the Dokki manager the receipts of the Dokki box only (3 Dec 2026); and since 9 Dec 2026 whoever
// the owner ticks «تصحيح الدفعات» (correct_payments) for.
import { hasPermission, type PermissionKey, type RoleKey } from '../constants/permissions';

const ANY = new Set(['admin', 'manager', 'accountant']);
const OWN_BRANCH: Record<string, string> = { daqqi_manager: 'daqqi' };

type Corrector = { role?: unknown; permissions?: PermissionKey[]; canDelete?: boolean } | null | undefined;

const roleOf = (role: unknown) => String(role || '').toLowerCase();
const branchKey = (branch: unknown) => String(branch || '').toLowerCase().replace(/^branch-/, '').replace(/[-\s]+/g, '_');

/** Any payment, whatever its branch. */
export function correctsAnyPayment(isAdmin: boolean, staff: Corrector): boolean {
  if (isAdmin || ANY.has(roleOf(staff?.role))) return true;
  return Boolean(staff && hasPermission({ ...staff, role: roleOf(staff.role) as RoleKey }, 'correct_payments'));
}

/** This payment: a branch manager only when it was taken in its own branch. */
export function correctsPayment(isAdmin: boolean, staff: Corrector, branch: unknown): boolean {
  if (correctsAnyPayment(isAdmin, staff)) return true;
  const own = OWN_BRANCH[roleOf(staff?.role)];
  return Boolean(own && branchKey(branch) === own);
}
