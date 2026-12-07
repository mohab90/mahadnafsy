import { SITE_LISTS, type SiteList } from '../../context/site-data-hooks/siteLists';
import { TAB_PERMISSION_MAP } from './tabPermissionMap';

/**
 * Which of the on-demand lists (context/site-data-hooks/siteLists.ts) each
 * screen reads, for the screens someone has read through.
 *
 * A screen that is not here gets every list, the moment it opens. That is what
 * every screen had before the lists stopped coming with the panel (11 Oct 2026),
 * only later — so a screen nobody has checked cannot open on an empty array
 * that it takes for "the institute has none". A screen joins this map once each
 * file it draws has been read and what it needs is written down; from then on it
 * opens without the 1.5 MB. api/tests/adminLoadsWhatTheScreenReads.test.js walks
 * the imports of every screen here and fails on a context read it does not list.
 *
 * Keys are tab keys, the same as dashboardTabGroups.ts — a key that names no
 * screen is reported by tools/dashboard-tab-audit.mjs.
 */
export const tabSiteLists: Readonly<Record<string, readonly SiteList[]>> = {
  // Server reports end to end (/admin/reports/*, /admin/kpi/*).
  management_hub: [],
  // Reads /admin/consultations itself; the consultations list it shares comes
  // with the panel.
  consultations: [],

  // ── Read through on 12 Oct 2026, every file each screen draws, the lazy
  // sections and popups among them, and the props Dashboard.tsx hands it. ──

  // العملاء: the table is a page from the server for every account (useStaffClientsPage — GET /api/staff/subscribers
  // ?paged=1); the housing column reads the rounds. A staff-built tab asks for the leads it lists (SectionCustomTabs).
  online_clients: ['daqqiRounds'],
  // The Dokki clients page from the server (GET /api/admin/dokki/clients) for everyone.
  daqqi_clients: ['daqqiRounds'],
  // The accounts: the orders, and the clients the ?branch= filter and the
  // refund popup match them against. The expenses are not here: the screen asks the server for them a page at a time (useExpensesPage).
  orders: [], // the administration's desk is a page of the server's list (GET /api/admin/orders/page); an employee who keeps the accounts reads their own payments (GET /staff/payments)
  financial: [], // every figure, list and export comes from the server
  // The branch's books: its expenses come from the server a page at a time (useExpensesPage); its clients' plans, the payments waiting for review and the person a payment is for
  // come from the server (FinancialBranchTab).
  daqqi_accounting: [],
  // The books and statements read their own endpoints; «الميزانية مقابل الفعلي» takes the month's revenue from the server
  // (GET /api/admin/analytics-hub/month-revenue).
  financial_reports: [],
  recurring_expenses: [],
  client: [], // the table, the counters and «حجز» are all the server's (client-db/page, client-db/summary, the booked person by id)
  refund_requests: [], // the refund desk searches the client on the server
  subscriptions: [], // the sign-up analytics are the database's (GET /admin/subscriptions-summary)
  // Every part of it reads the server: the table, the board and the pools a page at a time, the reminders, the
  // counts and the performance figures as aggregates (LeadsTab.tsx). The 500 newest leads and clients it asked for
  // were 1 MB on the lab, and only ever a fallback that counted the page as the table.
  leads: [],
  // The reps' revenue is the database's (revenueEgp of GET /api/admin/leads/staff-performance; «أداء فريق المبيعات» gets the same figure from /reports/sales-performance), so
  // these three no longer download the newest 500 orders and payments to add it up.
  sales_hub: [], // every figure is the server's, and «المتابعات» reads each rep's open leads a page at a time (GET /admin/leads/table?assigned=)
  sales_team: [], // the server's per-rep report alone; no lead table, no fallback to count from it
  staff_performance: [], // the server's per-rep figures alone (GET /api/admin/leads/staff-performance); no page of leads to count from
  sales_daqqi_schedule: [],
  marketing_hub: ['discounts', 'automationWorkflows'], // the audiences («الشرائح») are the server's (GET /api/admin/leads/segments); the overview its own aggregate
  campaigns: [], // the messaging hub reads its own server routes
  online_hub: [],
  // AnalyticsTab, the institute's own analytics screen.
  // The orders, leads and clients are counted by the server (GET /api/admin/analytics-summary).
  analytics: ['discounts', 'contactMessages'],
  daqqi_stats: [], // the branch's own panels read the server; the company analytics that wanted these lists are the «التحليلات» screen's
  daqqi_reports: ['daqqiRounds'], // the same page as daqqi_team (17 Nov 2026): the figures and the late list are the server's (GET /api/admin/dokki/reports, /late-collection); its second tab reads the rounds
  ask_ai: ['settings'], // everything it is told about the leads, clients and money is counted by the database (leads/stats, subscribers/stats?branchFigures=1, the books)
  // The Dokki screens: the rounds and their attendees. The clients a round's
  // pickers offer, and the few it looks up, come from the server
  // (api/lib/dokkiClients.js), not from the context's list.
  daqqi_schedule: ['daqqiRounds'],
  daqqi_team: ['daqqiRounds'],
  daqqi_attendance: [],
  // HR, the inboxes and the service desks read their own endpoints.
  hr: [],
  hr_requests: [],
  branch_hr: [],
  offboarding: [],
  interviews: [],
  team_inbox: [],
  whatsapp_web: [],
  customer_inbox: [],
  cs_lives: [], // reads /admin/live-streams itself; the course names come with the panel
  tickets: [],
  ratings: [],
  tasks_board: [],
  registrations: [],
  course_waitlist: [],
  faq_manager: [],
  notif_inbox: [],
  staff_announcements: [],
  admin_reports: [],
  notifications: [],
  cx_team: [],
  service_hub: ['contactMessages'],
  contacts: ['contactMessages'],
  // Both applications pages read their own 50 from the server (join-us/ApplicationsBoard.tsx),
  // not the shared list — it is what the analytics screens count, and nothing here asks for it.
  join_us: [],
  lecturer_applications: [],
  // سجل النظام searches the log on the server; the full backup it offers
  // writes out the loaded lists.
  activity: [], // the content backup asks for its own lists when it is pressed (ActivityTab askBackup); the clients, leads and payments files are written by the server
  // The academy (CoursesTab): each view asks for what it reads as well.
  courses: [], // client counts per course are the database's (GET /admin/course-enrollment-stats)
  lectures: [],
  instructors: [],
  bundles: [],
  testimonials: ['testimonials'],
  discounts: ['discounts'],
  quizzes: ['courseQuizzes'],
  live_streams: ['liveStreams'],
  community: ['community'], // the posts, the library, the videos and the events are one on-demand list (siteLists.ts)
  // The site's pages and settings: content, which comes with the panel.
  content_hub: [],
  footer_settings: [],
  policies: [],
  about_page: [],
  home_offer: [],
  institute_gallery: [],
  cert_pricing: [],
  cert_requests: [],
  page_courses: [],
  page_bundles: [],
  page_consultations: [],
  page_instructors: [],
  page_contact: [],
  page_joinus: [],
  page_community: [],
  page_course_details: [],
  page_bundle_details: [],
  page_misc: [],
  settings_hub: [],
  system_settings: [],
  branches_settings: [],
  branch_workspaces: [],
  lead_sources_settings: [],
  integrations: ['settings'],
  // The security log; the database move asks for every list itself (PgMigrateTab).
  security_center: ['activityLogs'],
  // ملفي: the desk's «اليوم» and «أدائي» read the server's own figures (GET /api/staff/home-summary).
  staff_home: [],
  staff_settings: [],
  my_hr: [],
};

/**
 * A tagamoa_* tab draws the Dokki screen it stands for (admin/lib/physicalBranch.tsx screenForTab), so it reads what that
 * screen reads. Looked up under its own name it was listed nowhere and every list came with it: six tabs, each pulling the
 * leads, clients, orders, expenses and logs of a branch whose screens read none of them.
 */
const dokkiScreenOf = (tab: string): string =>
  tab.startsWith('tagamoa_') ? `daqqi_${tab.slice('tagamoa_'.length)}` : tab;

/** The lists to load when `tab` opens: its own, or all of them for a screen nobody has listed — none for a key that is no screen. */
export function listsForTab(tab: string): readonly SiteList[] {
  // An old address (overview, kpi_dashboard, management_reports, waitlist, automation…) is on its way to the screen it redirects to (shell/dashboardRoutes.ts):
  // it loaded every list first, ~25 requests and 2-3 s before the real screen asked for its own (29 Nov 2026, the speed sweep).
  if (!Object.prototype.hasOwnProperty.call(TAB_PERMISSION_MAP, tab)) return [];
  const screen = dokkiScreenOf(tab);
  return Object.prototype.hasOwnProperty.call(tabSiteLists, screen) ? tabSiteLists[screen] : SITE_LISTS;
}
