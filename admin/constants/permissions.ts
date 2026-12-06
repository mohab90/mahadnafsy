/**
 * MASTER PERMISSIONS CONSTANTS — Frontend
 * ─────────────────────────────────────────────────────────────────────────────
 * Single source of truth for ALL role/permission logic in the admin panel.
 * Dashboard.tsx, StaffProfile.tsx and any other page MUST import from here.
 * Backend equivalent: api/constants/permissions.js (keep in sync manually).
 */

// ── 1. ROLES ──────────────────────────────────────────────────────────────────
export const ROLES = {
  ADMIN:                    'admin',
  MANAGER:                  'manager',
  ONLINE_MANAGER:           'online_manager',
  SALES_COLLECTION_MANAGER: 'sales_collection_manager',
  SALES:                    'sales',
  COLLECTION:               'collection',
  // «مبيعات وتحصيل مع بعض» (5 Dec 2026): one person who is both (api/constants/permissions.js ROLES.SALES_COLLECTION).
  SALES_COLLECTION:         'sales_collection',
  SUPPORT:                  'support',
  DAQQI_MANAGER:            'daqqi_manager',
  RECEPTION_DAQQI:          'reception_daqqi',
  // The same two jobs at the Tagamoa branch (api/lib/physicalBranches.js).
  TAGAMOA_MANAGER:          'tagamoa_manager',
  RECEPTION_TAGAMOA:        'reception_tagamoa',
  HR:                       'hr',
  // «مسئول تسويق» (29 Nov 2026): the marketing section and the leads' sources, and no money, accounts, payroll or HR.
  MARKETING_MANAGER:        'marketing_manager',
  ACCOUNTANT:               'accountant',
  CONSULTANT:               'consultant',
  EXPERT:                   'expert',
  TRAINER:                  'trainer',
  INSTRUCTOR:               'instructor',
  OTHER:                    'other',
} as const;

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
export const LECTURER_ROLES: readonly string[] = ['instructor', 'trainer', 'consultant', 'expert'];

export const PERMISSIONS = {
  VIEW_DASHBOARD:           'view_dashboard',
  VIEW_LEADS:               'view_leads',
  MANAGE_LEADS:             'manage_leads',
  DELETE_LEADS:             'delete_leads',
  EXPORT_LEADS:             'export_leads',
  VIEW_SUBSCRIBERS:         'view_subscribers',
  MANAGE_SUBSCRIBERS:       'manage_subscribers',
  DELETE_SUBSCRIBERS:       'delete_subscribers',
  EXPORT_SUBSCRIBERS:       'export_subscribers',
  VIEW_COURSES:             'view_courses',
  MANAGE_COURSES:           'manage_courses',
  MANAGE_LECTURES:          'manage_lectures',
  MANAGE_INSTRUCTORS:       'manage_instructors',
  MANAGE_BUNDLES:           'manage_bundles',
  MANAGE_TESTIMONIALS:      'manage_testimonials',
  MANAGE_DISCOUNTS:         'manage_discounts',
  VIEW_CONSULTATIONS:       'view_consultations',
  MANAGE_CONSULTATIONS:     'manage_consultations',
  USE_LECTURER_PORTAL:      'use_lecturer_portal',
  VIEW_COMMUNITY:           'view_community',
  MANAGE_COMMUNITY:         'manage_community',
  VIEW_STAFF:               'view_staff',
  MANAGE_STAFF:             'manage_staff',
  VIEW_HR:                  'view_hr',
  MANAGE_HR:                'manage_hr',
  VIEW_ORDERS:              'view_orders',
  MANAGE_ORDERS:            'manage_orders',
  MANAGE_PAYMENTS:          'manage_payments',
  SET_CLIENT_PRICE:         'set_client_price',
  CONFIRM_TRANSFERS:        'confirm_transfers',
  APPROVE_REFUNDS:          'approve_refunds',
  VIEW_FINANCIAL:           'view_financial',
  MANAGE_FINANCIAL:         'manage_financial',
  VIEW_REPORTS:             'view_reports',
  VIEW_ACTIVITY:            'view_activity',
  VIEW_PRESENCE:            'view_presence',
  MANAGE_SALES_TEAM:        'manage_sales_team',
  MANAGE_CERTIFICATES:      'manage_certificates',
  MANAGE_LIVES:             'manage_lives',
  USE_TEAM_INBOX:           'use_team_inbox',
  MANAGE_INBOX:             'manage_inbox',
  MANAGE_NOTIFICATIONS:     'manage_notifications',
  MANAGE_CHANNEL_SETTINGS:  'manage_channel_settings',
  BULK_WHATSAPP:            'bulk_whatsapp',
  VIEW_JOIN_US:             'view_join_us',
  MANAGE_JOIN_US:           'manage_join_us',
  VIEW_CONTACTS:            'view_contacts',
  MANAGE_CONTACTS:          'manage_contacts',
  MANAGE_CONTENT:           'manage_content',
  MANAGE_DAQQI:             'manage_daqqi',
  VIEW_CLIENT_DB:           'view_client_db',
  ASK_AI:                   'ask_ai',
  MANAGE_AI_SETTINGS:       'manage_ai_settings',
  MANAGE_AUTOMATION:        'manage_automation',
  VIEW_SECURITY:            'view_security',
  MANAGE_SECURITY:          'manage_security',
  VIEW_SETTINGS:            'view_settings',
  MANAGE_SETTINGS:          'manage_settings',
  VIEW_MANAGEMENT:          'view_management',
  // One department's team and how it is doing, without the department itself.
  // See the note in api/constants/permissions.js — the two registries are
  // pinned to each other by test.
  VIEW_PERF_SALES:          'view_perf_sales',
  VIEW_PERF_ONLINE:         'view_perf_online',
  VIEW_PERF_DAQQI:          'view_perf_daqqi',
  VIEW_PERF_CX:             'view_perf_cx',
  BRANCH_HR:                'branch_hr',
  BRANCH_BOOKS:             'branch_books',
} as const;

export type PermissionKey = typeof PERMISSIONS[keyof typeof PERMISSIONS];

// ── 4. PERMISSION LABELS (Arabic) ─────────────────────────────────────────────
export const PERMISSION_LABELS: Record<PermissionKey, string> = {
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
export const PERMISSION_CATEGORIES: { label: string; perms: PermissionKey[] }[] = [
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
    perms: ['view_orders', 'manage_orders', 'manage_payments', 'set_client_price', 'confirm_transfers', 'approve_refunds', 'view_financial', 'manage_financial'],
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

// ── 6. ROLE DEFAULT PERMISSIONS ───────────────────────────────────────────────
// '*' = wildcard (full access). Keep in sync with api/constants/permissions.js
export const ROLE_DEFAULT_PERMISSIONS: Record<RoleKey, PermissionKey[] | '*'> = {
  admin:                    '*',
  manager:                  '*',
  online_manager: [
    'view_dashboard',
    // «محتاجين الاونلاين والدقي يقدر اي عميل يعمله» — certificates (8 Oct 2026).
    'manage_certificates',
    'view_leads', 'manage_leads', 'export_leads',
    'view_subscribers', 'manage_subscribers', 'export_subscribers',
    'view_orders', 'manage_orders', 'manage_payments', 'set_client_price', 'approve_refunds',
    'view_financial', 'manage_financial', 'view_reports', 'view_activity',
    'manage_sales_team',
    'view_staff',
    'view_courses', 'manage_courses', 'manage_lectures',
    'view_consultations', 'manage_consultations',
    'manage_inbox', 'manage_notifications', 'bulk_whatsapp', 'ask_ai',
  ],
  daqqi_manager: [
    'branch_hr', 'branch_books',
    'view_dashboard',
    'view_leads', 'manage_leads', 'export_leads',
    'view_subscribers', 'manage_subscribers', 'export_subscribers',
    'view_orders', 'manage_orders', 'manage_payments', 'set_client_price', 'approve_refunds',
    'manage_financial', 'view_reports',
    'manage_sales_team',
    'view_staff',
    'manage_inbox', 'manage_notifications', 'manage_daqqi', 'bulk_whatsapp',
    'manage_certificates',
  ],

  // No delete_leads: deleting a client is reserved for admin and manager. See
  // the note on this role in api/constants/permissions.js — the two sides are
  // pinned to each other by test, so the rule cannot hold on one side only.
  sales_collection_manager: [
    'view_dashboard',
    'view_leads', 'manage_leads', 'export_leads',
    'view_subscribers', 'manage_subscribers', 'export_subscribers',
    'view_orders', 'manage_orders', 'manage_payments', 'set_client_price', 'approve_refunds',
    'view_financial', 'manage_financial',
    'view_reports', 'view_activity',
    'manage_sales_team',
    'view_staff',
    'manage_inbox', 'manage_notifications',
    'bulk_whatsapp',
    'ask_ai',
  ],

  sales: [
    'view_dashboard',
    'view_leads', 'manage_leads', 'export_leads', 'bulk_whatsapp',
    'view_subscribers',
    'view_orders',
    // Mirrors api/constants/permissions.js — see the note there for why a rep
    // can hold this without manage_financial. The two lists must stay
    // identical; api/tests/permissionMatrixParity.test.js fails if they drift,
    // because a menu built from one and a route guarded by the other is how a
    // tab opens and the server refuses.
    'manage_payments',
    'view_consultations',
    'manage_inbox', 'manage_notifications',
    'ask_ai',
  ],

  collection: [
    'view_dashboard',
    // Mirrors api/constants/permissions.js — see the note there (no approve_refunds, X3).
    'view_leads', 'manage_leads',
    'view_subscribers', 'manage_subscribers', 'export_subscribers',
    'view_orders', 'manage_orders', 'manage_payments',
    'view_financial', 'manage_financial',
    'view_reports',
    'manage_inbox', 'manage_notifications',
    'bulk_whatsapp',
    'ask_ai',
  ],

  support: [
    'view_dashboard',
    // Mirrors api/constants/permissions.js — see the note there.
    'view_subscribers', 'manage_subscribers',
    // The whole client database: a caller is looked up among every client,
    // lead, archive and site sign-up, not only among the subscribers.
    'view_client_db',
    'view_orders', 'manage_payments', 'confirm_transfers',
    'manage_daqqi',
    'manage_inbox',
    'manage_certificates',
    'manage_lives',
    'view_consultations', 'manage_consultations',
    'view_contacts', 'manage_contacts',
    'bulk_whatsapp',
    'ask_ai',
  ],

  reception_daqqi: [
    'view_dashboard',
    // Certificates for any client, from the branch desk too (8 Oct 2026).
    'manage_certificates',
    'manage_payments',
    'view_leads', 'manage_leads',
    'view_subscribers', 'manage_subscribers',
    'view_orders', 'manage_orders',
    'manage_inbox',
    'manage_daqqi',
  ],

  hr: [
    'view_dashboard',
    'manage_payments',
    'view_staff', 'manage_staff', 'view_hr', 'manage_hr',
    'view_reports', 'view_activity',
    'view_join_us', 'manage_join_us',
    'view_contacts', 'manage_contacts',
    'ask_ai',
  ],

  // Mirrors api/constants/permissions.js.
  marketing_manager: [
    'view_dashboard',
    'view_leads',
    'manage_channel_settings', 'manage_automation',
    'manage_content', 'manage_discounts',
    'view_reports',
    // No manage_payments: the one office job that does not record a booking (the owner, 29 Nov 2026).
    'manage_notifications',
    'ask_ai',
  ],

  accountant: [
    'view_dashboard',
    'view_orders', 'manage_orders', 'manage_payments', 'approve_refunds',
    'view_financial', 'manage_financial',
    'view_reports',
    'manage_inbox', 'manage_notifications',
  ],

  consultant: [
    'view_dashboard', 'use_lecturer_portal',
    'view_consultations', 'manage_consultations',
    'view_subscribers',
    'view_leads',
    'view_reports',
  ],

  trainer: [
    'view_dashboard', 'use_lecturer_portal',
    'view_consultations', 'manage_consultations',
  ],

  expert: [
    'view_dashboard', 'use_lecturer_portal',
    'view_consultations',
    // No view_subscribers — mirrors api/constants/permissions.js. The role's
    // data scope is 'none', so it returned nothing and only put an empty
    // «عملاء الأونلاين» in the sidebar.
    'view_reports',
  ],

  instructor: [
    'view_dashboard', 'use_lecturer_portal',
    'view_consultations', 'manage_consultations',
  ],

  other: [
    'view_dashboard',
    'manage_payments',
  ],
  // Exactly the Dokki jobs' permissions, filled in just below.
  tagamoa_manager: [],
  reception_tagamoa: [],
  // Both lists, filled in just below (the server's ROLE_PERMS does the same).
  sales_collection: [],
};
ROLE_DEFAULT_PERMISSIONS.sales_collection = [...new Set([...(ROLE_DEFAULT_PERMISSIONS.sales as PermissionKey[]), ...(ROLE_DEFAULT_PERMISSIONS.collection as PermissionKey[])])];
ROLE_DEFAULT_PERMISSIONS.tagamoa_manager = [...(ROLE_DEFAULT_PERMISSIONS.daqqi_manager as PermissionKey[])];
ROLE_DEFAULT_PERMISSIONS.reception_tagamoa = [...(ROLE_DEFAULT_PERMISSIONS.reception_daqqi as PermissionKey[])];


// ── 7. DATA SCOPE PER ROLE ────────────────────────────────────────────────────
// Controls what rows the server returns from the unified /api/staff/subscribers endpoint.
type DataScope = 'all' | 'assigned_sales' | 'assigned_cs' | 'assigned_both' | 'none' | `branch:${string}`;

export const ROLE_DATA_SCOPE: Record<RoleKey, DataScope> = {
  admin:                    'all',
  manager:                  'all',
  online_manager:           'all',
  sales_collection_manager: 'all',
  daqqi_manager:            'branch:DAQQI',
  reception_daqqi:          'branch:DAQQI',
  tagamoa_manager:          'branch:TAGAMOA',
  reception_tagamoa:        'branch:TAGAMOA',
  sales:                    'assigned_sales',
  collection:               'assigned_cs',
  sales_collection:         'assigned_both',
  support:                  'all',
  hr:                       'none',
  accountant:               'all',
  marketing_manager:        'all',
  consultant:               'assigned_sales',
  expert:                   'none',
  trainer:                  'none',
  instructor:               'none',
  other:                    'none',
};

// ── 8. FULL-ACCESS ROLES ──────────────────────────────────────────────────────
export const FULL_ACCESS_ROLES: RoleKey[] = [
  'admin', 'manager',
];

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
export const SCREEN_ACTIONS: Partial<Record<PermissionKey, PermissionKey[]>> = {
  view_financial: ['manage_financial', 'manage_payments', 'confirm_transfers', 'approve_refunds'],
  view_orders: ['manage_orders', 'manage_payments', 'confirm_transfers'],
  view_subscribers: ['manage_subscribers', 'manage_payments', 'delete_subscribers', 'export_subscribers'],
  view_client_db: ['manage_subscribers'],
  view_leads: ['manage_leads', 'delete_leads', 'export_leads'],
  view_courses: ['manage_courses', 'manage_lectures', 'manage_bundles', 'manage_lives'],
  view_consultations: ['manage_consultations'],
  view_contacts: ['manage_contacts'],
  view_hr: ['manage_hr'],
  view_staff: ['manage_staff'],
  view_settings: ['manage_settings'],
  view_security: ['manage_security'],
  view_community: ['manage_community'],
  view_join_us: ['manage_join_us'],
};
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
  // «قاعدة العملاء» is the administration's and customer service's only (api/constants/permissions.js CLIENT_DB_ROLES).
  return Array.isArray(perms) && !CLIENT_DB_ROLES.includes(String(staff.role).toLowerCase()) ? perms.filter(key => key !== 'view_client_db') : perms;
}

/** The jobs that may hold «قاعدة العملاء» — api/constants/permissions.js CLIENT_DB_ROLES. */
export const CLIENT_DB_ROLES: readonly string[] = ['admin', 'manager', 'support'];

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
  if (permission === 'view_activity') return ['admin', 'manager'].includes(String(staff.role || '').toLowerCase());
  if (holdsEverything(staff)) return true;
  // A branch manager runs their branch's HR whatever their grid says — the API's
  // hasPermission holds the same line (a grid saved before branch_hr existed has no box for it).
  if (['daqqi_manager', 'tagamoa_manager'].includes(String(staff.role || '').toLowerCase())) {
    if (permission === 'branch_hr' || permission === 'branch_books') return true;
    // Their branch's HR only — the institute-wide HR boxes do not apply to them.
    if (permission === 'view_hr' || permission === 'manage_hr') return false;
    // The accounts and the approval of transfers are not a branch manager's (22 Nov 2026); his branch's books are (branch_books).
    if (permission === 'view_financial' || permission === 'confirm_transfers') return false;
    // The consultations (online only) and the activity log are not a branch manager's (26 Nov 2026) — the API holds the same line.
    if (permission === 'view_consultations' || permission === 'manage_consultations') return false;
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
  return def as PermissionKey[];
}
