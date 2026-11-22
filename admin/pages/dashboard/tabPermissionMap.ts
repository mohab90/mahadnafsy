import type { StaffPermission } from '../../types';
import type { TabKey } from './navigation';

/**
 * A tab may require one permission or any one of several.
 *
 * The array form exists because merging screens must not merge who can open
 * them. التكاملات holds seven that were each gated differently —
 * manage_settings, manage_security, manage_channel_settings,
 * manage_ai_settings — and picking one of the four would have taken access
 * away from whoever held only another. It opens for anyone holding any of
 * them, and the sections inside are gated one by one.
 */
// `null` marks a tab that belongs to the person opening it — their own profile,
// their own HR file. Being signed in as staff is the whole requirement; an
// unmapped tab is still denied.
export const TAB_PERMISSION_MAP: Partial<Record<TabKey, StaffPermission | StaffPermission[] | null>> = {
  // The company-wide overview, not a personal home page — every employee has
  // view_dashboard, so mapping it there put the whole الإدارة group in every
  // staff member's sidebar. Personal landing pages are staff_home / my_hr.
  // Institute-wide money and targets. GET /api/admin/kpi/summary is
  // requireAdmin and the overview's collection target comes from
  // /api/admin/sales-targets — an HR manager holds view_reports for HR's own
  // reports and was shown both, then refused by the server.
  management_hub:     'manage_settings',
  analytics:          'view_reports',
  ask_ai:             'ask_ai',
  // Stays on view_reports even though GET /api/admin/tasks asks only for
  // view_dashboard. This tab sits in the الإدارة group, and a group is shown
  // when any one of its items is — so view_dashboard here would put الإدارة in
  // every employee's sidebar, which is the leak
  // staffAccessControlPersistence.test.js exists to prevent.
  //
  // The employee's own tasks are not lost by that: «ملفي الشخصي» loads them
  // itself through ?my=true and lists them on the page. It is the quick action
  // to the full board that is now conditional, rather than offered to everyone
  // and refusing five roles.
  tasks_board:        'view_reports',
  // Running the online-clients desk, not merely reading a subscriber record:
  // sales reps hold view_subscribers so they can see who a lead converted into,
  // and gating this on it put the whole الأونلاين group in their sidebar.
  // Was manage_subscribers, which the sales role does not hold — so the tab
  // sat in their nav bar and refused to open. Reading your own client list
  // is a view; editing is guarded per action on the routes themselves.
  online_clients:     'view_subscribers',
  client:             'view_client_db',


  branches_settings: 'manage_settings',
  registrations:      'view_leads',
  leads:              'view_leads',
  sales_hub:          'manage_sales_team',
  // The schedule only — no client of any round — so the pipeline's key opens it.
  sales_daqqi_schedule: 'view_leads',
  sales_follow_up_pool: 'view_leads',
  // Both live under التسويق. marketing_hub on view_leads and messaging_hub on
  // view_dashboard meant every sales rep — and every employee at all — saw a
  // marketing section they have no business in. Campaign tooling and channel
  // configuration are the same job, so they share the same permission.
  marketing_hub:      ['manage_channel_settings', 'manage_automation'],
  online_hub:         ['manage_subscribers', 'view_perf_online'],
  consultations:      'view_consultations',
  community:          'view_community',
  daqqi_schedule:     'manage_daqqi',
  ratings:            'manage_daqqi',
  cs_lives:           ['manage_lives', 'manage_courses'],
  branch_hr:          'branch_hr',
  daqqi_clients:      'manage_daqqi',
  // The team screens take either key: whoever runs the department still opens
  // them, and view_perf_* opens that one screen and nothing else in the
  // department. That is the whole point — the smallest grant used to be the
  // entire section.
  daqqi_team:         ['manage_daqqi', 'view_perf_daqqi'],
  daqqi_accounting:   'view_financial',
  daqqi_stats:        'manage_daqqi',
  daqqi_reports:      'manage_daqqi',
  daqqi_attendance:   'manage_daqqi',
  // The same screens at Tagamoa, behind the same permissions.
  tagamoa_schedule:   'manage_daqqi',
  tagamoa_clients:    'manage_daqqi',
  tagamoa_team:       ['manage_daqqi', 'view_perf_daqqi'],
  tagamoa_accounting: 'view_financial',
  tagamoa_stats:      'manage_daqqi',
  tagamoa_attendance: 'manage_daqqi',
  courses:            'view_courses',
  lectures:           'manage_lectures',
  instructors:        'manage_instructors',
  bundles:            'manage_bundles',
  testimonials:       'manage_testimonials',
  discounts:          'manage_discounts',
  quizzes:            'manage_courses',
  course_waitlist:    'manage_courses',
  live_streams:       'manage_courses',
  orders:             'view_orders',
  financial:          'view_financial',
  financial_reports:  'view_financial',
  recurring_expenses: 'view_financial',
  hr:                 'view_hr',
  hr_requests:        'view_hr',
  // A branch manager reaches their branch's applications and interviews — «اتاكد
  // ان طلبات الانضمام للدقي والانترفيو للدقي بيظهر لنشوي مدير الدقي» (12 Oct
  // 2026). branch_hr is theirs whatever their grid says (hasPermission), and the
  // API narrows each list to the branch (api/lib/branchHr.js).
  lecturer_applications: ['view_join_us', 'branch_hr'],
  customer_inbox:     'manage_inbox',
  // Each rep's own WhatsApp; the API scopes every chat to the person signed in.
  whatsapp_web:       'manage_inbox',
  // The shared company inbox; the API decides which conversations each rep sees.
  team_inbox:         'manage_inbox',
  service_hub:        'manage_inbox',
  // The page reads /api/admin/team-hub/support, which answers manage_sales_team and view_perf_cx only: manage_inbox opened a screen that refused it.
  cx_team:            ['manage_sales_team', 'view_perf_cx'],
  join_us:            ['view_join_us', 'branch_hr'],
  interviews:         ['view_hr', 'branch_hr'],
  contacts:           'view_contacts',
  tickets:            'manage_inbox',
  faq_manager:        'manage_inbox',
  // The same two the list route asks (GET /api/admin/finance/refunds): whoever gets in has a panel to see. manage_orders let in the front desk and sales, whose panel was empty.
  refund_requests:    ['view_financial', 'manage_inbox'],
  // Customer service reads satisfaction, as the route allows.
  nps_dashboard:      ['view_reports', 'manage_inbox'],
  notifications:      'manage_notifications',
  offboarding:         'manage_hr',
  activity:           'view_activity',
  // view_leads alone, matching GET /api/admin/leads/staff-performance. Adding
  // view_reports here to let the collection bar in would have put this tab in
  // the HR sidebar as well — HR holds view_reports and not view_leads — where
  // it opens onto a 403. The collection bar points at a screen it can open
  // instead; see DashboardNavigation.
  // «أداء الموظفين» is the HR section's own screen and it asked for view_leads,
  // which is a lead permission on an HR page: an HR manager without the CRM
  // could not open the performance board of the people she manages. It reads
  // lead performance per employee, so view_leads still opens it.
  staff_performance:  ['view_hr', 'view_leads'],
  // Running the sales team, not reading a lead. These three were gated on
  // view_leads — which means "may read a lead record" and nothing more — so a
  // consultant, whose job is therapy sessions, was shown the sales hub, the
  // sales reports and the sales team's performance. That is the same fault the
  // note above records for view_reports and view_staff standing in for
  // "management": one permission acting as a department.
  //
  // manage_sales_team exists for exactly this and says so in its own comment.
  // It is held by online_manager, daqqi_manager and sales_collection_manager —
  // whose bar already lists sales_hub, so nothing they use moves.
  sales_team:         ['manage_sales_team', 'view_perf_sales'],
  // Writing targets is a manager action (see POST /api/admin/sales-targets):
  // matched to the API gate so a sales rep doesn't see a tab that 403s.
  // إدارة فريق الأونلاين is a team screen too, and view_subscribers is what
  // every customer-facing role holds — so support and consultant were both
  // offered the online team's assignments.
  subscriptions:     'view_financial',
  consultation_calendar: 'view_consultations',
  // Every permission the seven merged screens used, so nobody loses a screen
  // they could reach before. INTEGRATION_SECTIONS gates each one inside.
  integrations:       ['manage_settings', 'manage_security', 'manage_channel_settings', 'manage_ai_settings'],
  system_settings:    'manage_settings',
  settings_hub:       'view_settings',
  lead_sources_settings: 'manage_settings',
  branch_workspaces:  'manage_settings',
  // The security dashboard, the IP allowlist, the server monitor and the
  // database migration in one entry — see SECURITY_SECTIONS for the gate each
  // section keeps, which for the last two is stricter than this list.
  security_center:    ['view_security', 'manage_security'],
  // The four analyses and the four campaign channels were each uniform, so
  // these keep the single permission every one of them already had.
  // الاحتفاظ بالعملاء، تحليل Cohort، مصادر الإيراد، تحليل المصروفات — the
  // institute's revenue and where it goes. view_reports is held by HR, support,
  // the consultants and the experts so that each can read the reports of their
  // own job, and it was handing all four of them the company's finances.
  campaigns:          'manage_channel_settings',
  // Sales planning is the mixed one: follow-ups on view_leads, scoring on
  // manage_leads, the forecast on view_reports and targets on manage_sales_team.
  // Not view_leads. Reading a lead record is not the same as planning the
  // quarter, and it was letting a consultant into the targets and forecast
  // screen. Anyone who works the pipeline (manage_leads) or runs the team
  // (manage_sales_team) still opens it.
  // Managing the notification inbox is a marketing/ops tool, not something every
  // employee who can receive notifications should see — manage_notifications is
  // held by sales reps and support, which would have put the whole التسويق group
  // in their sidebar the moment this became a menu item.
  notif_inbox:        'manage_channel_settings',
  // Writing to the employees is the right to manage the team (api/routes/staff-announcements.js).
  staff_announcements: 'manage_staff',
  hub_advanced:       'manage_settings',
  // Staff personal portal — accessible by any authenticated staff, which is
  // what these three now say. They asked for view_dashboard, and an employee
  // whose grid had been narrowed to lead and client work does not hold it: the
  // institute's HR manager opened her own profile and got «غير مصرح بالوصول».
  // Your own page is not a section of the system you need rights to enter.
  staff_home:         null,
  staff_settings:     null,
  my_hr:              null,
  home_offer:         'manage_content',
  about_page:         'manage_content',
  page_courses:       'manage_content',
  page_bundles:       'manage_content',
  page_consultations: 'manage_content',
  page_community:     'manage_content',
  page_instructors:   'manage_content',
  page_contact:       'manage_content',
  page_joinus:        'manage_content',
  page_course_details: 'manage_content',
  page_bundle_details: 'manage_content',
  page_misc:          'manage_content',
  site_design:        'manage_content',
  policies:           'manage_content',
  footer_settings:    'manage_content',
  institute_gallery:  'manage_content',
  cert_pricing:       'manage_certificates',
  cert_requests:      'manage_certificates',
  content_hub:        'manage_content',
};
