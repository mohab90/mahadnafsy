'use strict';
/**
 * MASTER PERMISSIONS CONSTANTS
 * ─────────────────────────────────────────────────────────────────────────────
 * Single source of truth for ALL role/permission logic across the entire system.
 * Both backend (auth.js, routes) AND frontend (permissions.ts) are derived from
 * this definition. DO NOT duplicate these values elsewhere.
 *
 * Architecture:
 *   - ROLES          : canonical role identifiers
 *   - PERMISSIONS    : every permission token in the system
 *   - ROLE_PERMS     : default permissions per role (use '*' for full access)
 *   - ROLE_DATA_SCOPE: server-side data filtering rules per role
 *   - FULL_ACCESS    : roles that bypass all permission checks
 */

// ── 1. ROLES ──────────────────────────────────────────────────────────────────
const ROLES = Object.freeze({
  ADMIN:                    'admin',
  MANAGER:                  'manager',
  ONLINE_MANAGER:           'online_manager',
  SALES_COLLECTION_MANAGER: 'sales_collection_manager',
  SALES:                    'sales',
  COLLECTION:               'collection',
  // «حساب لموظف يكون مبيعات وتحصيل مع بعض» (5 Dec 2026, the owner, for Shahenda, «واقدر اعمل غيرها»): one person who is a sales rep and a collection officer at
  // once — a rep's leads and clients and a collection officer's clients, the rights of both, and the limits of both (isSalesJob / isCollectionJob below).
  SALES_COLLECTION:         'sales_collection',
  SUPPORT:                  'support',
  DAQQI_MANAGER:            'daqqi_manager',
  RECEPTION_DAQQI:          'reception_daqqi',
  // «فرع التجمع زي بتاع الدقي بالظبط»: the same two jobs at the Tagamoa branch,
  // confined to it the way the Dokki ones are confined to Dokki.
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
});

// ── 2. PERMISSIONS ────────────────────────────────────────────────────────────
const { FINE_PERMISSIONS, PARENT_OF, expandGrid } = require('./finePermissions');

const PERMISSIONS = Object.freeze({
  // The parts of the broad keys below (constants/finePermissions.js).
  ...Object.fromEntries(FINE_PERMISSIONS.map(fine => [fine.key.toUpperCase(), fine.key])),
  // Dashboard
  VIEW_DASHBOARD:           'view_dashboard',
  // Leads (pipeline)
  VIEW_LEADS:               'view_leads',
  MANAGE_LEADS:             'manage_leads',
  DELETE_LEADS:             'delete_leads',
  EXPORT_LEADS:             'export_leads',
  // Online Clients (subscribers)
  VIEW_SUBSCRIBERS:         'view_subscribers',
  MANAGE_SUBSCRIBERS:       'manage_subscribers',
  DELETE_SUBSCRIBERS:       'delete_subscribers',
  EXPORT_SUBSCRIBERS:       'export_subscribers',
  // Courses & catalog
  VIEW_COURSES:             'view_courses',
  MANAGE_COURSES:           'manage_courses',
  MANAGE_LECTURES:          'manage_lectures',
  MANAGE_INSTRUCTORS:       'manage_instructors',
  MANAGE_BUNDLES:           'manage_bundles',
  MANAGE_TESTIMONIALS:      'manage_testimonials',
  MANAGE_DISCOUNTS:         'manage_discounts',
  // Consultations
  VIEW_CONSULTATIONS:       'view_consultations',
  MANAGE_CONSULTATIONS:     'manage_consultations',
  // «حساب محاضر»: the lecturer's own portal (routes/lecturer-portal.js) — their lives, hours, ratings, students and fees.
  USE_LECTURER_PORTAL:      'use_lecturer_portal',
  // Community
  VIEW_COMMUNITY:           'view_community',
  MANAGE_COMMUNITY:         'manage_community',
  // Staff
  VIEW_STAFF:               'view_staff',
  MANAGE_STAFF:             'manage_staff',
  VIEW_HR:                  'view_hr',
  MANAGE_HR:                'manage_hr',
  // One department's team and how it is doing — and nothing else in that
  // department. The owner asked to be able to give somebody the performance of
  // a team without the section it belongs to: HR needs to see how the Dokki,
  // online and service teams are doing without their clients, their money or
  // their day-to-day. Before this, the only key that opened «فريق دقي» was
  // manage_daqqi, which also opens the schedule, the clients, the accounting
  // and the waiting list — so the smallest grant available was the whole
  // department.
  VIEW_PERF_SALES:          'view_perf_sales',
  VIEW_PERF_ONLINE:         'view_perf_online',
  VIEW_PERF_DAQQI:          'view_perf_daqqi',
  VIEW_PERF_CX:             'view_perf_cx',
  // HR of a branch's own staff (lib/branchHr.js) — the branch managers'.
  BRANCH_HR:                'branch_hr',
  // The branch manager's own books (22 Nov 2026): his branch's cash and visa boxes and its month (routes/branch-books.js), and the review of the desk boxes.
  BRANCH_BOOKS:             'branch_books',
  // Orders & Financial
  VIEW_ORDERS:              'view_orders',
  MANAGE_ORDERS:            'manage_orders',
  MANAGE_PAYMENTS:          'manage_payments',
  // A client's own price at booking («سعر مختلف»): the managers, and whoever the
  // owner ticks it for (7 Oct 2026: «للمديرين ولحساب هنا فقط»).
  SET_CLIENT_PRICE:         'set_client_price',
  // «تأكيد التحويلات» (1 Nov 2026): customer service confirms the transfers that arrive — records one, ties a payment to it, accepts or rejects the
  // proof — without the rest of the financial screens (the register, the books, refunds, expenses), which manage_financial opens.
  CONFIRM_TRANSFERS:        'confirm_transfers',
  APPROVE_REFUNDS:          'approve_refunds',
  // «تصحيح الدفعات» (9 Dec 2026, the owner): changing a recorded payment's amount, course or method, or voiding it, is a box the owner ticks for anyone.
  // The administration, the manager and the accountant keep it by their job (lib/paymentCorrections.js), so no saved grid loses it.
  CORRECT_PAYMENTS:         'correct_payments',
  VIEW_FINANCIAL:           'view_financial',
  MANAGE_FINANCIAL:         'manage_financial',
  // Reports
  VIEW_REPORTS:             'view_reports',
  VIEW_ACTIVITY:            'view_activity',
  // «مين فاتح السيستم دلوقتي»: which employees and clients are in the system now and what each last did. The owner's and the managers' (the wildcard roles);
  // it is in no other role's defaults, the permission screen can tick it for one person.
  VIEW_PRESENCE:            'view_presence',
  // Running the sales team (targets, quotas, sales offers). Split out of
  // view_reports, which also opens company-wide analytics: a sales manager
  // needs to set a rep's target without being handed the KPI dashboard,
  // retention analysis and expense analytics along with it.
  MANAGE_SALES_TEAM:        'manage_sales_team',
  // Certificate pricing and issuance requests. Previously mapped to
  // manage_content, which also opens every page-content editor — a branch
  // manager who only handles certificates should not get the whole site.
  MANAGE_CERTIFICATES:      'manage_certificates',
  // «خدمة العملاء ← اللايفات» (19 Nov 2026): make, edit, announce and cancel lives.
  MANAGE_LIVES:             'manage_lives',
  // Messaging
  // «صندوق الرسائل» (26 Nov 2026, the owner: «عاوز صندوق الرسايل يبقي مفتوح لحازم ورودينا ودنيا وسما وشيماء فقط»): the one key to the shared
  // inbox, ticked per person on the permission screen. No job brings it; the owner and the admin hold everything.
  USE_TEAM_INBOX:           'use_team_inbox',
  MANAGE_INBOX:             'manage_inbox',
  MANAGE_NOTIFICATIONS:     'manage_notifications',
  MANAGE_CHANNEL_SETTINGS:  'manage_channel_settings',
  BULK_WHATSAPP:            'bulk_whatsapp',
  // HR / Content
  VIEW_JOIN_US:             'view_join_us',
  MANAGE_JOIN_US:           'manage_join_us',
  VIEW_CONTACTS:            'view_contacts',
  MANAGE_CONTACTS:          'manage_contacts',
  MANAGE_CONTENT:           'manage_content',
  // Daqqi
  MANAGE_DAQQI:             'manage_daqqi',
  // Client unified DB
  VIEW_CLIENT_DB:           'view_client_db',
  // AI
  ASK_AI:                   'ask_ai',
  MANAGE_AI_SETTINGS:       'manage_ai_settings',
  // Automation
  MANAGE_AUTOMATION:        'manage_automation',
  VIEW_SECURITY:            'view_security',
  MANAGE_SECURITY:          'manage_security',
  VIEW_SETTINGS:            'view_settings',
  MANAGE_SETTINGS:          'manage_settings',
  // «لوحة الإدارة» (the management page): the company-wide overview. It was opened by manage_settings, a key that also opens the whole settings section, so
  // nobody could be given the page without the section (23 Nov 2026).
  VIEW_MANAGEMENT:          'view_management',
});

// Keys the system once had and no longer has. A grid saved before the removal still carries them (one manager's carried ai_dev, removed on 15 Nov); the editor
// sends the whole stored list back, and refusing the unknown name made every later save of that account fail.
const RETIRED_PERMISSIONS = Object.freeze(['ai_dev']);

// ── 3. ROLE DEFAULT PERMISSIONS ───────────────────────────────────────────────
// '*' = wildcard (full access, bypasses all checks)
//
// Every role holds manage_payments: «زر حجز - دفعة … لازم يكون ظاهر لكل
// الحسابات». Recording is not approving — a payment from someone without
// manage_financial is stored PENDING for accounts to review.
const ROLE_PERMS_BASE = {
  [ROLES.ADMIN]:                    '*',
  [ROLES.MANAGER]:                  '*',
  [ROLES.ONLINE_MANAGER]: [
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
  // 22 Nov 2026, «عندهم صلاحيات كتير وده غلط»: no view_financial — the accounts, their boxes page and their reports are not the branch manager's; branch_books is what he has
  // instead. manage_financial stays for what the job pays out (his branch's salaries); the approvals are refused to the role itself (lib/branchBooks.js).
  [ROLES.DAQQI_MANAGER]: [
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

  // Deleting a client is the owner's reserved act: "لا مش عاوز حد يمسح عملاء
  // غير المدير فقط". This was the only role outside admin and manager whose
  // defaults carried delete_leads, and the name is what made it look like an
  // exception — it manages a team, it is not the manager the rule means. Nobody
  // holds the role in production, so nothing changes for anyone today; it stops
  // the rule being broken by the act of assigning it.
  [ROLES.SALES_COLLECTION_MANAGER]: [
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

  [ROLES.SALES]: [
    'view_dashboard',
    'view_leads', 'manage_leads', 'export_leads', 'bulk_whatsapp',
    'view_subscribers',
    'view_orders',
    // Closing a lead and registering the money is the job. Without this,
    // booking a client failed outright with "Permission denied: manage_payments"
    // — the modal collected everything and the save was refused.
    //
    // Safe to hold without manage_financial, and deliberately so: the route
    // stores a payment as PENDING for anyone who cannot approve one (see
    // subscriber-payments.js, "Recording and approving money are separate
    // responsibilities"), and orders.js refuses to let the employee who recorded
    // an order confirm its own payment. A rep records; accounts approve.
    'manage_payments',
    'view_consultations',
    'manage_inbox', 'manage_notifications',
    'ask_ai',
  ],

  [ROLES.COLLECTION]: [
    'view_dashboard',
    // view_leads, because «العملاء المحتملين» is one of the seven screens in
    // this role's own nav bar and it answered «غير مصرح بالوصول» — the same
    // defect «إحصائياتي» had in the sales bar, in a different account.
    //
    // Scoped, not open: DATA_SCOPE for this role is 'assigned_cs', so
    // leadAccess.js narrows every lead query to the leads of customers assigned
    // to them. A collection officer looking up the original record of a client
    // they are chasing is the whole point; they do not get the pipeline.
    //
    // manage_leads (28 Sep): the desk hands the collection team leads from the
    // remaining data and they add their own, so they work leads the way a rep
    // does — their own only (leadAccess.js), and none of the desk's
    // distribution tools, which refuse the role by name.
    'view_leads', 'manage_leads',
    'view_subscribers', 'manage_subscribers', 'export_subscribers',
    // no approve_refunds (6 Dec 2026, X3): deciding a refund is the administration's and confirming the money went back the accountant's; with it the officer
    // could mark their own client's refund «اترد». Asking for a refund is manage_payments.
    'view_orders', 'manage_orders', 'manage_payments',
    'view_financial', 'manage_financial',
    'view_reports',
    'manage_inbox', 'manage_notifications',
    'bulk_whatsapp',
    'ask_ai',
  ],

  // «يقدر يشوف جدول الدقي وعملاء الدقي وعملاء الاونلاين فقط … ميشوفش الادارة
  // وميشوفش العملاء المحتملين يشوف المشاكل الاستردادات والشهادات». Every
  // client in both branches (DATA_SCOPE 'all'), no leads, no reports.
  // manage_inbox is what opens the refunds list for this role; deciding a
  // refund stays with approve_refunds. view_orders is the payment history in
  // a client's file, not the orders screen, which is not on this role's bar.
  // «خليهم يشوفو الاستشارات وصفحه رسائل التواصل او جزء الدعم والجودة كله»:
  // the bookings desk and the whole service hub (tickets, contact messages,
  // FAQ, satisfaction).
  [ROLES.SUPPORT]: [
    'view_dashboard',
    'view_subscribers', 'manage_subscribers',
    // The whole client database — see admin/constants/permissions.ts.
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

  [ROLES.RECEPTION_DAQQI]: [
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

  [ROLES.HR]: [
    'view_dashboard',
    'manage_payments',
    'view_staff', 'manage_staff', 'view_hr', 'manage_hr',
    'view_reports', 'view_activity',
    'view_join_us', 'manage_join_us',
    'view_contacts', 'manage_contacts',
    'ask_ai',
  ],

  // Campaigns, the Meta/page audiences, the offers and coupons, the site's pages and blog (SEO), the marketing reports and the leads' sources and funnel — read-only on the
  // leads themselves (the social tab is among them), and nothing of money, accounts, payroll or HR. The shared team inbox is ticked per person (use_team_inbox), like for everyone.
  [ROLES.MARKETING_MANAGER]: [
    'view_dashboard',
    'view_leads',
    'manage_channel_settings', 'manage_automation',
    'manage_content', 'manage_discounts',
    'view_reports',
    // No manage_payments: the one office job that does not record a booking (the owner, 29 Nov 2026).
    'manage_notifications',
    'ask_ai',
  ],

  [ROLES.ACCOUNTANT]: [
    'view_dashboard',
    'view_orders', 'manage_orders', 'manage_payments', 'approve_refunds', 'correct_payments',
    'view_financial', 'manage_financial',
    'view_reports',
    'manage_inbox', 'manage_notifications',
  ],

  [ROLES.CONSULTANT]: [
    'view_dashboard', 'use_lecturer_portal',
    'view_consultations', 'manage_consultations',
    'view_subscribers',
    'view_leads',
    'view_reports',
  ],

  [ROLES.TRAINER]: [
    'view_dashboard', 'use_lecturer_portal',
    'view_consultations', 'manage_consultations',
  ],

  [ROLES.EXPERT]: [
    'view_dashboard', 'use_lecturer_portal',
    'view_consultations',
    // No view_subscribers. DATA_SCOPE for this role is 'none', so it returned
    // nothing at all — the grant did not open the customer list, it put an
    // empty «عملاء الأونلاين» in the sidebar. Its sibling roles, trainer and
    // instructor, never had it.
    'view_reports',
  ],

  [ROLES.INSTRUCTOR]: [
    'view_dashboard', 'use_lecturer_portal',
    'view_consultations', 'manage_consultations',
  ],

  [ROLES.OTHER]: [
    'view_dashboard',
    'manage_payments',
  ],
  // The Tagamoa branch's jobs carry exactly the Dokki ones' permissions.
  [ROLES.TAGAMOA_MANAGER]: null,
  [ROLES.RECEPTION_TAGAMOA]: null,
};
ROLE_PERMS_BASE[ROLES.TAGAMOA_MANAGER] = [...ROLE_PERMS_BASE[ROLES.DAQQI_MANAGER]];
ROLE_PERMS_BASE[ROLES.RECEPTION_TAGAMOA] = [...ROLE_PERMS_BASE[ROLES.RECEPTION_DAQQI]];
// The combined job holds both lists, once each (ROLES.SALES_COLLECTION).
ROLE_PERMS_BASE[ROLES.SALES_COLLECTION] = [...new Set([...ROLE_PERMS_BASE[ROLES.SALES], ...ROLE_PERMS_BASE[ROLES.COLLECTION]])];
const ROLE_PERMS = Object.freeze(ROLE_PERMS_BASE);

// ── 4. FULL ACCESS ROLES ──────────────────────────────────────────────────────
// These roles bypass requirePermission checks entirely (wildcard access)
const FULL_ACCESS_ROLES = Object.freeze([
  ROLES.ADMIN,
  ROLES.MANAGER,
]);

// ── 5. DATA SCOPE PER ROLE ────────────────────────────────────────────────────
// Determines what rows a role sees when calling the unified endpoints.
// Used by GET /api/staff/subscribers and GET /api/staff/leads server-side.
const DATA_SCOPE = Object.freeze({
  // Full access — see everything
  [ROLES.ADMIN]:                    'all',
  [ROLES.MANAGER]:                  'all',
  // Intentionally 'all', not branch-scoped: this role works the original data
  // rather than an isolated slice, and permissions.test.js pins that decision
  // ("online manager remains an original-data role, not an isolated data copy").
  // The scope engine now supports 'branch:A,B,C' if that ever needs to change.
  [ROLES.ONLINE_MANAGER]:           'all',
  [ROLES.SALES_COLLECTION_MANAGER]: 'all',

  // Branch-specific
  [ROLES.DAQQI_MANAGER]:  'branch:DAQQI',
  [ROLES.RECEPTION_DAQQI]: 'branch:DAQQI',
  [ROLES.TAGAMOA_MANAGER]:  'branch:TAGAMOA',
  [ROLES.RECEPTION_TAGAMOA]: 'branch:TAGAMOA',

  // Assigned only
  [ROLES.SALES]:      'assigned_sales',   // WHERE assigned_sales_id = me
  [ROLES.COLLECTION]: 'assigned_cs',      // WHERE assigned_cs_id = me
  [ROLES.SALES_COLLECTION]: 'assigned_both', // WHERE assigned_sales_id = me OR assigned_cs_id = me

  [ROLES.SUPPORT]:     'all',
  [ROLES.HR]:          'none',
  [ROLES.ACCOUNTANT]:  'all',
  // Every lead, to read its source and where it stands in the funnel.
  [ROLES.MARKETING_MANAGER]: 'all',
  [ROLES.CONSULTANT]:  'assigned_sales',
  [ROLES.EXPERT]:      'none',
  [ROLES.TRAINER]:     'none',
  [ROLES.INSTRUCTOR]:  'none',
  [ROLES.OTHER]:       'none',
});

// ── 5b. PER-STAFF DATA SCOPE OVERRIDE ─────────────────────────────────────────
// DATA_SCOPE above is keyed by role, and a staff row carries exactly one role.
// That breaks for hybrid jobs: an HR lead who also runs sales gets role='hr',
// whose scope is 'none', so every lead query becomes `AND 1=0` and every
// financial aggregate throws FINANCIAL_SCOPE_UNSUPPORTED — the permissions say
// yes and the data layer says no. `staff.data_scope` lets one person's scope be
// set independently of their role; NULL keeps the role default, so nothing
// changes for anyone who does not have an override.
const VALID_SCOPE_KINDS = new Set(['all', 'none', 'assigned_sales', 'assigned_cs', 'assigned_both']);
// The scopes that are «what is assigned to me»: a rep's, a collection officer's, and both at once.
const ASSIGNED_SCOPES = new Set(['assigned_sales', 'assigned_cs', 'assigned_both']);
const isAssignedScope = scope => ASSIGNED_SCOPES.has(String(scope || ''));
// A job that works as a sales rep / as a collection officer: the rules written for «sales» and for «collection» hold for the combined job too.
const SALES_JOBS = new Set(['sales', 'sales_collection']);
const COLLECTION_JOBS = new Set(['collection', 'sales_collection']);
const isSalesJob = role => SALES_JOBS.has(String(role || '').toLowerCase());
const isCollectionJob = role => COLLECTION_JOBS.has(String(role || '').toLowerCase());

function normalizeDataScope(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (!raw) return null;
  if (VALID_SCOPE_KINDS.has(raw)) return raw;
  if (raw.startsWith('branch:')) {
    const branches = raw.slice(7).split(',')
      .map(b => b.trim().toUpperCase())
      .filter(b => VALID_BRANCHES.has(b));
    if (!branches.length) return null;
    return `branch:${[...new Set(branches)].join(',')}`;
  }
  return null;
}

/**
 * Effective data scope for a staff record.
 * Priority: super admin > per-staff override > role default > caller fallback.
 */
function resolveDataScope(staffRecord, { isSuperAdmin = false, fallback = 'none' } = {}) {
  if (isSuperAdmin) return 'all';
  if (!staffRecord) return fallback;
  const override = normalizeDataScope(staffRecord.data_scope);
  if (override) return override;
  return DATA_SCOPE[String(staffRecord.role || '').toLowerCase()] || fallback;
}

// ── 6. HELPER: resolve permissions for a staff record ─────────────────────────
/**
 * Returns the effective permission list for a staff record.
 * Priority: custom permissions_json override > role defaults > []
 *
 * @param {object} staffRecord  - { role, permissions_json }
 * @returns {string[]|'*'}
 */
// ── Runtime role overrides (RBAC from Settings) ──────────────────────────────
// Mirrors the frontend: the admin edits per-role permissions in the Settings page
// (saved to site_config content['rbac.roleOverrides']); the API loads them at
// startup + on change (see lib/rbacOverrides.js) and enforces them here.
// Full-access roles are NEVER restricted (prevents locking out admins).
const DEFAULT_TENANT = 'tenant-default';
const _roleOverridesByTenant = new Map();

function setRoleOverrides(obj, tenantId = DEFAULT_TENANT) {
  const next = Object.create(null);
  if (obj && typeof obj === 'object') {
    for (const [role, perms] of Object.entries(obj)) {
      const r = String(role).toLowerCase();
      if (FULL_ACCESS_ROLES.includes(r)) continue; // never override full-access roles
      if (Array.isArray(perms)) next[r] = perms.map(String);
    }
  }
  _roleOverridesByTenant.set(String(tenantId || DEFAULT_TENANT), next);
  return next;
}

function getRoleOverrides(tenantId = DEFAULT_TENANT) {
  return _roleOverridesByTenant.get(String(tenantId || DEFAULT_TENANT)) || Object.create(null);
}

// Effective default permissions for a role: an admin-defined override (if any)
// wins over the hard-coded ROLE_PERMS default; full-access roles are untouched.
function getEffectiveRoleDefaults(role, tenantId = DEFAULT_TENANT) {
  const r = (role || '').toLowerCase();
  if (FULL_ACCESS_ROLES.includes(r)) return ROLE_PERMS[r];
  const override = getRoleOverrides(tenantId)[r];
  if (Array.isArray(override)) return override;
  return ROLE_PERMS[r];
}

// «المحاضر مينفعش يدخل أبداً على صفحة الكورسات والمحتوى»: a lecturer's, trainer's, consultant's or expert's account is the portal and
// nothing else. These boxes stay off for them whatever their saved grid says (a grid saved before this carried view_courses and
// manage_lectures), and the portal's own box is always on. A person who needs more is given another job, not a ticked box.
const LECTURER_JOB_ROLES = new Set(['instructor', 'trainer', 'consultant', 'expert']);
const LECTURER_BLOCKED = new Set([
  'view_courses', 'manage_courses', 'manage_lectures', 'manage_instructors', 'manage_bundles', 'manage_discounts',
  'manage_content', 'manage_payments',
]);

// «قاعدة العملاء» (24 Nov 2026, the owner): among the employees only customer service sees it; the administration keeps it. Every other job loses the
// box whatever its saved grid or the owner's role override says, so the menu, a typed address and the client-db routes refuse it alike.
const CLIENT_DB_ROLES = new Set(['admin', 'manager', 'support']);

// 25 Nov 2026, the owner about Hazem (a manager with a saved grid): «يسجّل ويتعامل مع فلوس العملاء، واي حاجه مفتوحه عنده تكون عنده كل الصلاحيات». For a manager, a
// screen ticked in the grid brings that screen's own actions — its manage, edit and confirm keys — so nothing he can open is read-only to him; and since 26 Nov 2026
// («أيوه اديهله») the delete and export of the clients and leads screens too. Bulk WhatsApp stays as ticked (admin/constants/permissions.ts holds the same map).
const SCREEN_ACTIONS = Object.freeze({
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
});
/** The grid with every ticked screen's own actions added (a manager's rule; pure). */
function withScreenActions(perms) {
  const out = new Set(perms);
  for (const key of perms) for (const action of SCREEN_ACTIONS[key] || []) out.add(action);
  return [...out];
}

function resolvePermissions(staffRecord) {
  const role = String(staffRecord?.role || '').toLowerCase();
  let perms = resolveGrantedPermissions(staffRecord);
  if (role === 'manager' && Array.isArray(perms)) perms = withScreenActions(perms);
  perms = expandGrid(perms);
  if (Array.isArray(perms) && !CLIENT_DB_ROLES.has(role)) perms = perms.filter(permission => permission !== 'view_client_db');
  if (!LECTURER_JOB_ROLES.has(role) || !Array.isArray(perms)) return perms;
  const kept = perms.filter(permission => !LECTURER_BLOCKED.has(permission) && !LECTURER_BLOCKED.has(PARENT_OF[permission]));
  return kept.includes('use_lecturer_portal') ? kept : [...kept, 'use_lecturer_portal'];
}

function resolveGrantedPermissions(staffRecord) {
  if (!staffRecord) return [];
  const role = (staffRecord.role || '').toLowerCase();

  // Custom per-user override stored in DB.
  //
  // NULL means "no override, use the role defaults". A stored `[]` means the
  // grid was emptied on purpose, and that has to survive: an empty list used to
  // fall through to the role defaults here, so an admin who unticked every box
  // saved successfully, reopened the page, and found the twelve permissions the
  // role brings sitting there again — the screen said 0 and the account kept
  // working. Revoking everything was the one edit the grid could not express.
  if (staffRecord.permissions_json) {
    try {
      const custom = typeof staffRecord.permissions_json === 'string'
        ? JSON.parse(staffRecord.permissions_json)
        : staffRecord.permissions_json;
      if (Array.isArray(custom)) return custom;
    } catch (_) { /* ignore */ }
  }

  // Role default (with admin-defined override applied)
  const def = getEffectiveRoleDefaults(role, staffRecord.tenant_id || staffRecord.tenantId || DEFAULT_TENANT);
  if (def === '*') return '*';
  return Array.isArray(def) ? def : [];
}

/**
 * Returns true if the staff record has the given permission.
 */
// A branch manager runs their branch's HR whatever their grid says: «لسه نظام
// الموارد البشرية للدقي مش بيظهر في حساب المدير … برغم اني فتحت الصلاحيات»
// (10 Oct 2026). A grid saved before branch_hr existed (9 Oct) has no such box,
// and the tab refused the Dokki manager it was built for. The reach stays the
// branch's (lib/branchHr.js), so this opens nothing beyond it.
const BRANCH_HR_ROLES = new Set(['daqqi_manager', 'tagamoa_manager']);
const BRANCH_ONLY_KEYS = new Set(['branch_hr', 'branch_books']);
const BRANCH_MANAGER_NEVER = new Set(['view_consultations', 'manage_consultations', 'view_activity']);

/** The grid saved on the account, or null when it has none (the role's defaults apply). `[]` is a grid: every box unticked. */
function savedGrid(staffRecord) {
  const raw = staffRecord?.permissions_json;
  if (!raw) return null;
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(parsed) ? parsed : null;
  } catch (_) { return null; }
}

/**
 * A manager holds everything until a grid is saved for the account; from then on the grid rules, like every other job (23 Nov 2026: «لما بعدل صلاحيات حساب
 * مش بتتحفظ»). The role used to override the saved list outright, so unticking a section for a manager changed nothing. The owner and the admin role keep everything.
 */
function isGridBound(staffRecord) {
  return String(staffRecord?.role || '').toLowerCase() === 'manager' && savedGrid(staffRecord) !== null;
}

/** True when the account passes every permission check: the admin role, and a manager with no grid saved. */
function holdsEverything(staffRecord) {
  if (!staffRecord) return false;
  return FULL_ACCESS_ROLES.includes(String(staffRecord.role || '').toLowerCase()) && !isGridBound(staffRecord);
}

// «حساب نور مسئول الموارد البشرية ليه بيظهره المساعد وليه يظهرله صفحه سجل النشاط شيلهم منه فورا ومن اي حد غير حازم والادارة» (the owner, 3 Dec 2026): the
// activity log is the administration's (the ADMIN and MANAGER jobs — Hazem's — and the owner), whatever a role default or a grid says.
// Correcting a recorded payment is the same (17 Dec 2026, lib/paymentCorrections.js CORRECTING_ROLES): the box used to look open for a job the server refused.
const ADMINISTRATION_ONLY_KEYS = new Set(['view_activity', 'correct_payments']);
// The routes of these answer the administration only (the AI provider's key; erasing a lead): another job's tick opened nothing. A manager's grid still decides them.
const ADMINISTRATION_GRID_KEYS = new Set(['manage_ai_settings', 'delete_leads']);
const ADMINISTRATION_JOBS = new Set(['admin', 'manager']);

function hasPermission(staffRecord, permission) {
  if (!staffRecord) return false;
  if (ADMINISTRATION_ONLY_KEYS.has(permission)) return ADMINISTRATION_JOBS.has(String(staffRecord.role || '').toLowerCase());
  if (ADMINISTRATION_GRID_KEYS.has(permission) && !ADMINISTRATION_JOBS.has(String(staffRecord.role || '').toLowerCase())) return false;
  if (holdsEverything(staffRecord)) return true;
  // The branch's own HR and books reach one branch's rows, and only a branch manager has a branch to reach. Ticked for anyone else (the HR officer gehad,
  // 18 Dec 2026) they opened the tab and the server then refused what is in it.
  if (BRANCH_ONLY_KEYS.has(permission)) return BRANCH_HR_ROLES.has(String(staffRecord.role || '').toLowerCase());
  if (BRANCH_HR_ROLES.has(String(staffRecord.role || '').toLowerCase())) {
    // The institute-wide HR boxes do not apply to a branch manager: ticked, they
    // opened every employee's file, salary and payroll past the branch's routes.
    const broad = PARENT_OF[permission] || permission;
    if (broad === 'view_hr' || broad === 'manage_hr') return false;
    // Nor do the accounts or the approval of transfers (22 Nov 2026): ticked in an old grid, they opened the whole accounts shell and the queue of bookings to link and approve.
    if (broad === 'view_financial' || permission === 'confirm_transfers') return false;
    // 26 Nov 2026, the owner: the consultations are online only, and the activity log (سجل النشاط) is not the branch manager's — off whatever an old grid says.
    if (BRANCH_MANAGER_NEVER.has(broad)) return false;
  }
  // Customer service confirms the transfers that arrive whatever its grid says (1 Nov 2026: «هنا هي اللي بتأكد التحويلات»): a grid saved before the
  // box existed has no tick for it, and the account got «Permission denied» on every transfer. The box is not a way to take it away.
  if (permission === 'confirm_transfers' && String(staffRecord.role || '').toLowerCase() === 'support') return true;
  const perms = resolvePermissions(staffRecord);
  if (perms === '*') return true;
  return perms.includes(permission);
}

// «واتسابي» is every employee's own number (29 Nov 2026, the owner: «كل الحسابات لازم يظهرلها واتسابي ولوحة المهام»): no job and no permission grid decides it, and
// the API scopes every chat to the person signed in. The shared inbox goes by its own permission only (26 Nov 2026) — not by the job (every sales rep had it) nor by
// manage_inbox, which also opens refunds and tickets.
function canUseChannel(staffRecord, channel) {
  if (channel === 'inbox') return hasPermission(staffRecord, 'use_team_inbox');
  return Boolean(staffRecord);
}

// ── Shared domain constants (single source of truth for all routes) ──────────
const VALID_BRANCHES = new Set(['DAQQI','TAGAMOA','ONLINE_EGYPT','ONLINE_SAUDI','ONLINE_ABROAD','OTHER']);
const VALID_PAY_TYPES = new Set(['COURSE','CERTIFICATE','CONSULTATION','BOOK','CARNEH','OTHER']);
const VALID_SOURCES   = new Set(['web','staff','reception','daqqi','paymob','system']);

module.exports = {
  SCREEN_ACTIONS,
  withScreenActions,
  ROLES,
  PERMISSIONS,
  RETIRED_PERMISSIONS,
  ROLE_PERMS,
  FULL_ACCESS_ROLES,
  savedGrid,
  isGridBound,
  holdsEverything,
  DATA_SCOPE,
  isAssignedScope,
  isSalesJob,
  isCollectionJob,
  normalizeDataScope,
  resolveDataScope,
  resolvePermissions,
  hasPermission,
  canUseChannel,
  LECTURER_JOB_ROLES,
  CLIENT_DB_ROLES,
  setRoleOverrides,
  getRoleOverrides,
  getEffectiveRoleDefaults,
  VALID_BRANCHES,
  VALID_PAY_TYPES,
  VALID_SOURCES,
};

