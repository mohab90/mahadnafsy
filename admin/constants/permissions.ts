/**
 * MASTER PERMISSIONS CONSTANTS — Frontend
 * ─────────────────────────────────────────────────────────────────────────────
 * Single source of truth for ALL role/permission logic in the admin panel.
 * Dashboard.tsx, StaffProfile.tsx and any other page MUST import from here.
 * The data — jobs, keys, each job's defaults, scopes — is api/constants/permissions.js, read through permissionModel.generated.ts (tools/gen-permission-model.mjs).
 */

import * as GENERATED from './permissionModel.generated';
import { broadKey, expandGrid, FINE_LABELS, withPartsAfter } from './finePermissions';

// ── 1. ROLES ──────────────────────────────────────────────────────────────────
export const ROLES = GENERATED.ROLES;

export type RoleKey = typeof ROLES[keyof typeof ROLES];

// ── 2. ROLE LABELS (Arabic) ───────────────────────────────────────────────────
export const ROLE_LABELS: Record<RoleKey, string> = {
  admin:                    'مسؤول النظام',
  manager:                  'مدير عام',
  online_manager:           'مدير الأونلاين',
  sales_collection_manager: 'مدير المبيعات والتحصيل',
  sales:                    'مسئول مبيعات',
  collection:               'مسئول تحصيل',
  sales_collection:         'سيلز وتحصيل',
  support:                  'خدمة عملاء',
  daqqi_manager:            'مدير الدقي',
  reception_daqqi:          'ريسبشن الدقي',
  tagamoa_manager:          'مدير التجمع',
  reception_tagamoa:        'ريسبشن التجمع',
  hr:                       'موارد بشرية',
  marketing_manager:        'مسئول تسويق',
  accountant:               'محاسب',
  consultant:               'مستشار',
  expert:                   'خبير',
  trainer:                  'مدرب',
  instructor:               'محاضر',
  other:                    'موظف',
};

/** A staff role as people read it. The stored role is lower-case on the staff row and upper-case in some HR and branch payloads; a role nobody named reads «موظف», never its code. */
/** A job that works as a sales rep / as a collection officer — the combined job is both (api/constants/permissions.js isSalesJob, isCollectionJob). */
export const isSalesJob = (role: unknown): boolean => ['sales', 'sales_collection'].includes(String(role || '').toLowerCase());
export const isCollectionJob = (role: unknown): boolean => ['collection', 'sales_collection'].includes(String(role || '').toLowerCase());

export function roleLabel(role: unknown): string {
  const key = String(role ?? '').trim().toLowerCase();
  if (key === 'owner') return 'المالك';
  return ROLE_LABELS[key as RoleKey] || ROLE_LABELS.other;
}

// ── 3. PERMISSIONS ────────────────────────────────────────────────────────────
/** The jobs that get the lecturer's portal (mirrors api/lib/lecturerPortal.js LECTURER_ROLES): where they land after signing in. */
export const LECTURER_ROLES: readonly string[] = GENERATED.LECTURER_ROLES_DATA;

export const PERMISSIONS = GENERATED.PERMISSIONS;

export type PermissionKey = typeof PERMISSIONS[keyof typeof PERMISSIONS];

// ── 4. PERMISSION LABELS (Arabic) ─────────────────────────────────────────────
export const PERMISSION_LABELS: Record<PermissionKey, string> = {
  ...FINE_LABELS,
  view_dashboard:          'عرض الداشبورد',
  view_leads:              'عرض الليدات (قراءة)',
  manage_leads:            'إدارة الليدات (تعديل)',
  delete_leads:            'حذف الليدات',
  export_leads:            'تصدير الليدات',
  view_subscribers:        'عرض عملاء الأونلاين (قراءة)',
  manage_subscribers:      'إدارة عملاء الأونلاين (تعديل)',
  delete_subscribers:      'حذف عملاء الأونلاين',
  export_subscribers:      'تصدير عملاء الأونلاين',
  view_courses:            'عرض الكورسات',
  manage_courses:          'إدارة الكورسات',
  manage_lectures:         'إدارة المحاضرات',
  manage_instructors:      'إدارة المحاضرين',
  manage_bundles:          'إدارة المسارات',
  manage_testimonials:     'إدارة التقييمات',
  manage_discounts:        'إدارة الخصومات',
  view_consultations:      'عرض الاستشارات',
  manage_consultations:    'إدارة الاستشارات',
  use_lecturer_portal:     'بوابة المحاضر (لايفاتي ومواعيدي وأرباحي)',
  view_community:          'عرض المجتمع',
  manage_community:        'إدارة المجتمع',
  view_staff:              'عرض فريق العمل',
  manage_staff:            'إدارة فريق العمل',
  view_hr:                 'عرض الموارد البشرية',
  manage_hr:               'إدارة الموارد البشرية',
  view_perf_sales:         'أداء فريق المبيعات فقط (بدون تفاصيل القسم)',
  view_perf_online:        'أداء فريق الأونلاين فقط (بدون تفاصيل القسم)',
  view_perf_daqqi:         'أداء فريق الدقي فقط (بدون تفاصيل القسم)',
  view_perf_cx:            'أداء فريق خدمة العملاء فقط (بدون تفاصيل القسم)',
  branch_hr:               'الموارد البشرية لموظفين فرعه بس (مدير الفرع)',
  branch_books:            'حسابات فرعه: خزنة الفرع والفيزا وملخص الشهر (مدير الفرع)',
  view_orders:             'عرض الطلبات',
  manage_orders:           'إدارة الطلبات',
  manage_payments:         'تسجيل وتعديل المدفوعات',
  set_client_price:        'تحديد سعر مختلف للعميل في الحجز',
  confirm_transfers:       'تأكيد التحويلات (تسجيل تحويل وربطه بالدفعة)',
  approve_refunds:         'اعتماد أو رفض الاستردادات',
  correct_payments:        'تصحيح الدفعات (تعديل مبلغ الدفعة أو الكورس أو الطريقة)',
  view_financial:          'عرض المالية',
  manage_financial:        'إدارة المالية',
  view_reports:            'عرض التقارير',
  view_activity:           'عرض سجل النشاط',
  view_presence:           'عرض مين فاتح السيستم دلوقتي (الموظفين والعملاء)',
  manage_sales_team:       'إدارة فريق المبيعات (التارجت والعروض)',
  manage_certificates:     'الشهادات (الأسعار والطلبات)',
  manage_lives:            'اللايفات (إضافة وتعديل وإلغاء وإشعار العملاء)',
  use_team_inbox:          'صندوق الرسائل (واتساب الشركة وماسنجر)',
  manage_inbox:            'إدارة مشاكل العملاء والتذاكر والاستردادات',
  manage_notifications:    'إدارة الإشعارات',
  manage_channel_settings: 'إعدادات قنوات التواصل',
  bulk_whatsapp:           'إرسال واتساب جماعي',
  view_join_us:            'عرض طلبات الانضمام',
  manage_join_us:          'إدارة طلبات الانضمام',
  view_contacts:           'عرض رسائل التواصل',
  manage_contacts:         'إدارة رسائل التواصل',
  manage_content:          'إدارة محتوى الموقع',
  manage_daqqi:            'إدارة الدقي',
  view_client_db:          'قاعدة بيانات العملاء الموحدة',
  ask_ai:                  'استخدام الذكاء الاصطناعي',
  manage_ai_settings:      'إعدادات الذكاء الاصطناعي',
  manage_automation:       'إدارة الأتمتة',
  view_security:           'عرض الأمن والمراقبة',
  manage_security:         'إدارة الأمن والمراقبة',
  view_settings:           'عرض إعدادات النظام',
  manage_settings:         'إدارة إعدادات النظام',
  view_management:         'لوحة الإدارة (النظرة العامة على المعهد)',
};

// ── 5. PERMISSION CATEGORIES (for StaffProfile UI) ────────────────────────────
const BROAD_CATEGORIES: { label: string; perms: PermissionKey[] }[] = [
  {
    label: 'الليدات (العملاء المحتملون)',
    perms: ['view_leads', 'manage_leads', 'export_leads', 'delete_leads'],
  },
  {
    label: 'عملاء الأونلاين',
    perms: ['view_subscribers', 'manage_subscribers', 'export_subscribers', 'delete_subscribers'],
  },
  {
    label: 'الطلبات والمالية',
    perms: ['view_orders', 'manage_orders', 'manage_payments', 'set_client_price', 'confirm_transfers', 'approve_refunds', 'correct_payments', 'view_financial', 'manage_financial'],
  },
  {
    label: 'الكورسات والمحتوى التعليمي',
    perms: ['view_courses', 'manage_courses', 'manage_lectures', 'manage_instructors', 'manage_bundles', 'manage_discounts'],
  },
  {
    label: 'الاستشارات والمجتمع',
    perms: ['view_consultations', 'manage_consultations', 'use_lecturer_portal', 'view_community', 'manage_community'],
  },
  {
    label: 'التقارير والتحليلات',
    perms: ['view_dashboard', 'view_management', 'view_reports', 'view_activity', 'view_presence', 'view_client_db'],
  },
  {
    label: 'إدارة المبيعات',
    perms: ['manage_sales_team'],
  },
  {
    // Each team's figures without the team's screen: how the HR manager reads
    // Dokki, online and customer service. Added with those screens and never
    // listed here, so the one grid that hands permissions out could not.
    label: 'أداء الفرق',
    perms: ['view_perf_sales', 'view_perf_online', 'view_perf_daqqi', 'view_perf_cx'],
  },
  {
    label: 'الشهادات',
    perms: ['manage_certificates'],
  },
  {
    label: 'اللايفات',
    perms: ['manage_lives'],
  },
  {
    label: 'موارد بشرية الفرع',
    perms: ['branch_hr'],
  },
  {
    label: 'حسابات الفرع',
    perms: ['branch_books'],
  },
  {
    label: 'فريق العمل والموارد البشرية',
    perms: ['view_staff', 'manage_staff', 'view_hr', 'manage_hr', 'view_join_us', 'manage_join_us', 'view_contacts', 'manage_contacts'],
  },
  {
    label: 'المراسلات والإشعارات',
    perms: ['use_team_inbox', 'manage_inbox', 'manage_notifications', 'manage_channel_settings', 'bulk_whatsapp'],
  },
  {
    label: 'إدارة الدقي',
    perms: ['manage_daqqi'],
  },
  {
    label: 'محتوى الموقع',
    perms: ['manage_content', 'manage_testimonials'],
  },
  {
    label: 'الذكاء الاصطناعي والأتمتة',
    perms: ['ask_ai', 'manage_ai_settings', 'manage_automation', 'view_security', 'manage_security', 'view_settings', 'manage_settings'],
  },
];

/** Every broad key is followed by its parts. */
export const PERMISSION_CATEGORIES: { label: string; perms: PermissionKey[] }[] = BROAD_CATEGORIES.map(
  category => ({ ...category, perms: withPartsAfter(category.perms) as PermissionKey[] }));

// ── 6. ROLE DEFAULT PERMISSIONS ───────────────────────────────────────────────
// '*' = wildcard (full access). From api/constants/permissions.js ROLE_PERMS (permissionModel.generated.ts).
export const ROLE_DEFAULT_PERMISSIONS = GENERATED.ROLE_DEFAULT_PERMISSIONS_DATA as Record<RoleKey, PermissionKey[] | '*'>;


// ── 7. DATA SCOPE PER ROLE ────────────────────────────────────────────────────
// Controls what rows the server returns from the unified /api/staff/subscribers endpoint.
type DataScope = 'all' | 'assigned_sales' | 'assigned_cs' | 'assigned_both' | 'none' | `branch:${string}`;

export const ROLE_DATA_SCOPE = GENERATED.ROLE_DATA_SCOPE_DATA as Record<RoleKey, DataScope>;

// ── 8. FULL-ACCESS ROLES ──────────────────────────────────────────────────────
export const FULL_ACCESS_ROLES = GENERATED.FULL_ACCESS_ROLES_DATA as RoleKey[];

// ── 8b. RUNTIME ROLE OVERRIDES (editable from Settings → RBAC) ─────────────────
// Admins customize per-role default permissions from the UI; stored in site_config
// (key 'rbac.roleOverrides') and applied here at runtime. Full-access roles are
// NEVER restricted this way, so an admin can never lock themselves out.
let _roleOverrides: Partial<Record<RoleKey, PermissionKey[]>> = {};

export function setRoleOverrides(o: Partial<Record<RoleKey, PermissionKey[]>> | null | undefined): void {
  _roleOverrides = o && typeof o === 'object' ? o : {};
}

/** Role defaults after applying settings overrides (full-access roles stay untouched). */
export function getEffectiveRoleDefaults(role: RoleKey): PermissionKey[] | '*' {
  if (FULL_ACCESS_ROLES.includes(role)) return ROLE_DEFAULT_PERMISSIONS[role];
  const override = _roleOverrides[role];
  if (Array.isArray(override)) return override;
  return ROLE_DEFAULT_PERMISSIONS[role] ?? [];
}

/**
 * 25 Nov 2026 (Hazem, a manager with a saved grid: «اي حاجه مفتوحه عنده تكون عنده كل الصلاحيات»): a screen ticked for a manager brings that screen's own actions.
 * The API's SCREEN_ACTIONS (api/constants/permissions.js) is the same map; since 26 Nov 2026 the clients' and leads' delete and export come with their screens too;
 * bulk WhatsApp stays as ticked.
 */
export const SCREEN_ACTIONS = GENERATED.SCREEN_ACTIONS_DATA as Partial<Record<PermissionKey, PermissionKey[]>>;
export function withScreenActions(perms: PermissionKey[]): PermissionKey[] {
  const out = new Set(perms);
  for (const key of perms) for (const action of SCREEN_ACTIONS[key] || []) out.add(action);
  return [...out];
}

// ── 9. HELPER: resolve effective permissions for a staff member ───────────────
/**
 * Returns the effective permissions for a staff member.
 * Priority: custom per-staff DB override > settings role override > role defaults.
 */
export function resolvePermissions(staff: {
  role: RoleKey;
  permissions?: PermissionKey[] | null;
}): PermissionKey[] | '*' {
  // A stored list is the override, empty included: an emptied grid means none,
  // and the API resolves it the same way. Null or absent means no override, so
  // the role's defaults apply — the two used to be one case here, which made
  // "revoke everything" read as "use the role defaults" on both sides.
  let perms = Array.isArray(staff.permissions) ? staff.permissions : getEffectiveRoleDefaults(staff.role);
  // A manager's ticked screen brings its own actions (api/constants/permissions.js SCREEN_ACTIONS, 25 Nov 2026).
  if (String(staff.role).toLowerCase() === 'manager' && Array.isArray(perms)) perms = withScreenActions(perms);
  if (Array.isArray(perms)) perms = expandGrid(perms);
  // «قاعدة العملاء» is the administration's and customer service's only (api/constants/permissions.js CLIENT_DB_ROLES).
  return Array.isArray(perms) && !CLIENT_DB_ROLES.includes(String(staff.role).toLowerCase()) ? perms.filter(key => key !== 'view_client_db') : perms;
}

/** The jobs that may hold «قاعدة العملاء» — api/constants/permissions.js CLIENT_DB_ROLES. */
export const CLIENT_DB_ROLES: readonly string[] = GENERATED.CLIENT_DB_ROLES_DATA;

/**
 * A manager holds everything until a grid is saved for the account; from then on the grid rules, like every other job (api/constants/permissions.js
 * holdsEverything). The admin role keeps everything.
 */
export function holdsEverything(staff: { role: RoleKey; permissions?: readonly string[] | null } | null | undefined): boolean {
  if (!staff || !FULL_ACCESS_ROLES.includes(staff.role)) return false;
  return !(String(staff.role).toLowerCase() === 'manager' && Array.isArray(staff.permissions));
}

/**
 * Returns true if the staff member has the given permission.
 */
export function hasPermission(
  staff: { role: RoleKey; permissions?: PermissionKey[]; canDelete?: boolean } | null | undefined,
  permission: PermissionKey,
): boolean {
  if (!staff) return false;
  // «شيل من صلاحيات اي شخص غير المدير وليد وحازم ومهاب الحذف اي ما كان» (the
  // owner, 12 Oct 2026). Asked before the full-access roles on purpose: a
  // manager off the list holds every permission except deleting. The server
  // refuses the deletion either way (api/lib/deleteRights.js).
  if (String(permission).startsWith('delete_') && staff.canDelete === false) return false;
  // The activity log is the administration's only (3 Dec 2026) — api/constants/permissions.js ADMINISTRATION_ONLY_KEYS.
  if (permission === 'view_activity' || permission === 'correct_payments') return ['admin', 'manager'].includes(String(staff.role || '').toLowerCase());
  if ((permission === 'manage_ai_settings' || permission === 'delete_leads') && !['admin', 'manager'].includes(String(staff.role || '').toLowerCase())) return false;
  if (holdsEverything(staff)) return true;
  // A branch's own HR and books: a branch manager's, and nobody else's (19 Dec 2026, api/constants/permissions.js BRANCH_ONLY_KEYS).
  if (permission === 'branch_hr' || permission === 'branch_books') return ['daqqi_manager', 'tagamoa_manager'].includes(String(staff.role || '').toLowerCase());
  // A branch manager runs their branch's HR whatever their grid says — the API's
  // hasPermission holds the same line (a grid saved before branch_hr existed has no box for it).
  if (['daqqi_manager', 'tagamoa_manager'].includes(String(staff.role || '').toLowerCase())) {
    const broad = broadKey(permission);
    // Their branch's HR only — the institute-wide HR boxes do not apply to them.
    if (broad === 'view_hr' || broad === 'manage_hr') return false;
    // The accounts and the approval of transfers are not a branch manager's (22 Nov 2026); his branch's books are (branch_books).
    if (broad === 'view_financial' || permission === 'confirm_transfers') return false;
    // The consultations (online only) and the activity log are not a branch manager's (26 Nov 2026) — the API holds the same line.
    if (broad === 'view_consultations' || broad === 'manage_consultations') return false;
  }
  // The API holds the same line: customer service confirms transfers whatever its saved grid says.
  if (permission === 'confirm_transfers' && String(staff.role || '').toLowerCase() === 'support') return true;
  const perms = resolvePermissions(staff);
  if (perms === '*') return true;
  return perms.includes(permission);
}

// «واتسابي» is every employee's own number (29 Nov 2026, the owner: «كل الحسابات لازم يظهرلها واتسابي ولوحة المهام»): no job and no grid decides it. The shared inbox
// goes by use_team_inbox only. Mirrors api/constants/permissions.js.
export function canUseChannel(
  staff: { role: RoleKey; permissions?: PermissionKey[] } | null | undefined,
  channel: 'inbox' | 'whatsapp',
): boolean {
  if (channel === 'inbox') return hasPermission(staff, 'use_team_inbox' as PermissionKey);
  return Boolean(staff);
}

/**
 * Returns default permissions as a plain array (never '*').
 * Useful for UI forms that need to pre-fill checkboxes.
 * Full-access roles return every known permission key.
 */
export function getDefaultPermsArray(role: string): PermissionKey[] {
  const def = ROLE_DEFAULT_PERMISSIONS[role as RoleKey];
  if (!def || def === '*') return Object.values(PERMISSIONS) as PermissionKey[];
  return expandGrid(def as PermissionKey[]);
}
