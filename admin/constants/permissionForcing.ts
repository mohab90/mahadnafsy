// Boxes the job decides, whatever the saved grid says — the same rules api/constants/permissions.js hasPermission and resolvePermissions apply. The permission
// screen draws them locked, with the reason, instead of letting a tick or an untick silently come back. api/tests/permissionForcing.test.js pins this table
// to the server's own answers, so it cannot drift.
import type { StaffPermission } from '../types';
import { CLIENT_DB_ROLES } from './permissions';

export type Forcing = { on: StaffPermission[]; off: StaffPermission[]; reason: string };

const BRANCH_MANAGER: Forcing = {
  on: ['branch_hr', 'branch_books'],
  off: ['view_hr', 'manage_hr', 'view_financial', 'confirm_transfers', 'view_consultations', 'manage_consultations', 'view_activity'],
  reason: 'مدير الفرع: موارد بشرية وحسابات فرعه دايمًا مفتوحة، وموارد المعهد كله وحسابات المعهد وتأكيد التحويلات والاستشارات (أونلاين بس) وسجل النشاط مقفولة عليه.',
};
const LECTURER: Forcing = {
  on: ['use_lecturer_portal'],
  off: ['view_courses', 'manage_courses', 'manage_lectures', 'manage_instructors', 'manage_bundles', 'manage_discounts', 'manage_content', 'manage_payments'],
  reason: 'حساب المحاضر هو بوابته فقط: بوابة المحاضر مفتوحة دايمًا، والكورسات والمحتوى والمدفوعات مقفولة عليه. اللي محتاج أكتر يتغيّر له الدور.',
};

/** The job's forced boxes, by role (lower-case). The admin role holds every box and is handled by `holdsEverything`. */
export const FORCED_BY_ROLE: Record<string, Forcing> = {
  daqqi_manager: BRANCH_MANAGER,
  tagamoa_manager: BRANCH_MANAGER,
  support: { on: ['confirm_transfers'], off: [], reason: 'خدمة العملاء بتأكد التحويلات بحكم الوظيفة، فالمربع ده دايمًا مفتوح.' },
  instructor: LECTURER,
  trainer: LECTURER,
  consultant: LECTURER,
  expert: LECTURER,
};

export const CLIENT_DB_REASON = 'قاعدة العملاء للإدارة وخدمة العملاء بس (قرار المالك ٢٤ نوفمبر)، فالمربع ده مقفول على أي وظيفة تانية.';

export const ACTIVITY_REASON = 'سجل النشاط للإدارة بس (حازم والإدارة، قرار المالك ٣ ديسمبر)، فالمربع ده بيتحدد بالوظيفة.';

export const ADMIN_ROLE_REASON ='حساب الأدمن بيحمل كل الصلاحيات دايمًا — القائمة هنا مالهاش أثر عليه.';

/** 'on' or 'off' when the job fixes this box for the role, with the reason; null when the grid decides. */
export function forcedState(role: string | null | undefined, key: string): { state: 'on' | 'off'; reason: string } | null {
  const r = String(role || '').toLowerCase();
  if (r === 'admin') return { state: 'on', reason: ADMIN_ROLE_REASON };
  if (key === 'view_client_db' && !CLIENT_DB_ROLES.includes(r)) return { state: 'off', reason: CLIENT_DB_REASON };
  if (key === 'view_activity') return { state: r === 'manager' ? 'on' : 'off', reason: ACTIVITY_REASON };
  const rule = FORCED_BY_ROLE[r];
  if (!rule) return null;
  if ((rule.on as string[]).includes(key)) return { state: 'on', reason: rule.reason };
  if ((rule.off as string[]).includes(key)) return { state: 'off', reason: rule.reason };
  return null;
}

/** A list as the account holds it: the job's forced boxes on, its refused ones off. */
export function applyForcing(role: string | null | undefined, list: readonly string[]): string[] {
  const r = String(role || '').toLowerCase();
  const allowed = CLIENT_DB_ROLES.includes(r) ? [...list] : list.filter(key => key !== 'view_client_db');
  const rule = FORCED_BY_ROLE[r];
  if (!rule) return allowed;
  const kept = allowed.filter(key => !(rule.off as string[]).includes(key));
  return [...new Set([...kept, ...rule.on])];
}
