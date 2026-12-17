// Who may correct a payment (its course, amount, method…): the same line as the server's (api/lib/paymentCorrections.js canCorrectPayments).
// The management only — the owner, ADMIN and MANAGER (17 Dec 2026, the owner: «تعديل الفواتير بعد رفعها صلاحيه الادارة فقط»). The accounts, the Dokki manager
// and whoever had «تصحيح الدفعات» ticked ask the management instead.
import type { PermissionKey } from '../constants/permissions';

const ANY = new Set(['admin', 'manager']);

type Corrector = { role?: unknown; permissions?: PermissionKey[]; canDelete?: boolean } | null | undefined;

const roleOf = (role: unknown) => String(role || '').toLowerCase();

/** Any payment, whatever its branch. */
export function correctsAnyPayment(isAdmin: boolean, staff: Corrector): boolean {
  return Boolean(isAdmin || ANY.has(roleOf(staff?.role)));
}

/** This payment: the same management, wherever it was taken. */
export function correctsPayment(isAdmin: boolean, staff: Corrector, _branch?: unknown): boolean {
  return correctsAnyPayment(isAdmin, staff);
}
