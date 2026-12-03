// Who may correct a payment (its course, amount, method…): the same line as the server's (api/lib/paymentCorrections.js canCorrectPayments, correctedBranchOf).
// The owner, ADMIN, MANAGER and the ACCOUNTANT any payment; the Dokki manager the receipts of the Dokki box only (3 Dec 2026).
const ANY = new Set(['admin', 'manager', 'accountant']);
const OWN_BRANCH: Record<string, string> = { daqqi_manager: 'daqqi' };

const roleOf = (role: unknown) => String(role || '').toLowerCase();
const branchKey = (branch: unknown) => String(branch || '').toLowerCase().replace(/^branch-/, '').replace(/[-\s]+/g, '_');

/** Any payment, whatever its branch. */
export function correctsAnyPayment(isAdmin: boolean, role: unknown): boolean {
  return isAdmin || ANY.has(roleOf(role));
}

/** This payment: a branch manager only when it was taken in its own branch. */
export function correctsPayment(isAdmin: boolean, role: unknown, branch: unknown): boolean {
  if (correctsAnyPayment(isAdmin, role)) return true;
  const own = OWN_BRANCH[roleOf(role)];
  return Boolean(own && branchKey(branch) === own);
}
