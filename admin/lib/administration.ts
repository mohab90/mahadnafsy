/**
 * The administration — the owner and the ADMIN and MANAGER accounts — the server's own rule (api/lib/administration.js). «الادارة فقط اللى بتوافق علي طلب
 * الاسترداد ومن الادارة دي حساب حازم» (owner, 2 Dec 2026).
 */
export function isAdministration(isAdmin: boolean, staff: { role?: string | null } | null | undefined): boolean {
  if (isAdmin) return true;
  const role = String(staff?.role || '').toLowerCase();
  return role === 'admin' || role === 'manager';
}

/** Whoever may open a refund request for their own clients: customer service, the desks that take money (sales, collection, the Dokki desk), and the administration. */
export function mayFileRefund(isAdmin: boolean, permissions: unknown): boolean {
  if (isAdmin || permissions === '*') return true;
  return Array.isArray(permissions) && ['approve_refunds', 'manage_inbox', 'manage_payments'].some(key => permissions.includes(key));
}
