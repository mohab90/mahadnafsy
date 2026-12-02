import type { StaffMember } from '../types';

// Who a payment can be put down to — one rule for every list that offers it (2 Dec 2026 live test: lecturers and the test accounts were offered as the
// employee who brought a payment, and a payment put down to them counted in their reports and commission).
//
// An active employee who is not a test account (staff.is_test) and whose job is not teaching: an instructor, trainer, consultant or expert takes no payments.

const TEACHING_ROLES = new Set(['instructor', 'trainer', 'lecturer', 'consultant', 'expert']);

export function takesPayments(member: Pick<StaffMember, 'status' | 'role'> & { isTest?: boolean }): boolean {
  return member.status !== 'inactive' && !member.isTest && !TEACHING_ROLES.has(String(member.role || '').toLowerCase());
}
