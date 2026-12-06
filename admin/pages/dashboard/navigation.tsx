import type { LucideIcon } from 'lucide-react';
import {Activity,Archive,AlarmClock,Building2,BarChart3,Bell,
  Mail,
  BookOpen,
  Bot,
  Briefcase,
  CalendarCheck2,
  CalendarDays,
  Smile,
  UserMinus,
  Clock,
  CreditCard,
  FileText,
  FolderKanban,
  Globe,
  GraduationCap,
  Headphones,
  LayoutDashboard,
  ListOrdered,
  Megaphone,
  MessageCircle,
  Inbox,
  MessageSquareText,
  Monitor,
  RotateCcw,
  Settings2,
  Shield,
  Star,
  Target,
  TrendingUp,
  UserCheck,
  UserPlus,
  Users,
  UserSearch,
  Video,
  Zap,
} from 'lucide-react';

export type TabKey =
  // Each of these holds several screens that were their own menu entries; the
  // retired keys redirect into the matching section. See tabs/SectionedTab.tsx.
  | 'campaigns'
  | 'management_hub'
  | 'admin_reports'
  | 'policies'
  | 'about_page'
  | 'home_offer'
  | 'page_courses'
  | 'page_bundles'
  | 'page_consultations'
  | 'page_community'
  | 'page_instructors'
  | 'page_contact'
  | 'page_joinus'
  | 'page_course_details'
  | 'page_bundle_details'
  | 'page_misc'
  | 'courses'
  | 'lectures'
  | 'instructors'
  | 'bundles'
  | 'testimonials'
  | 'leads'
  | 'consultations'
  | 'community'
  | 'institute_gallery'
  | 'cert_pricing'
  | 'cert_requests'
  | 'orders'
  | 'financial'
  | 'financial_reports'
  | 'activity'
  | 'footer_settings'
  | 'discounts'
  | 'notifications'
  | 'daqqi_schedule'
  | 'client'
  | 'registrations'
  | 'customer_inbox'
  // «خدمة العملاء ← اللايفات» (tabs/CsLivesTab.tsx).
  | 'cs_lives'
  // The rep's own WhatsApp, linked by QR (tabs/whatsapp/WhatsAppWebTab.tsx).
  | 'whatsapp_web'
  // The company WhatsApp, page and Instagram, shared by the team (tabs/whatsapp/TeamInboxTab.tsx).
  | 'team_inbox'
  | 'service_hub'
  | 'join_us'
  | 'contacts'
  | 'analytics'
  | 'ask_ai'
  // لوحة الأمان، قائمة IP، مراقبة السيرفر، ترحيل القاعدة — أقسام داخله الآن.
  | 'security_center'
  | 'quizzes'
  | 'course_waitlist'
  | 'live_streams'
  | 'staff_settings'
  | 'online_clients'
  | 'daqqi_clients'
  | 'refund_requests'
  | 'daqqi_accounting'
  | 'daqqi_stats'
  | 'daqqi_reports'
  | 'daqqi_attendance'
  | 'sales_hub'
  | 'sales_daqqi_schedule'
  | 'marketing_hub'
  | 'online_hub'
  | 'staff_performance'
  | 'cx_team'
  | 'ratings'
  | 'branch_hr'
  | 'tasks_board'
  | 'sales_team'
  | 'subscriptions'
  | 'tickets'
  | 'faq_manager'
  | 'nps_dashboard'
  | 'consultation_calendar'
  | 'daqqi_team'
  // «فرع التجمع زي بتاع الدقي بالظبط»: the same screens at Tagamoa (lib/physicalBranch.tsx).
  | 'tagamoa_schedule'
  | 'tagamoa_clients'
  | 'tagamoa_team'
  | 'tagamoa_accounting'
  | 'tagamoa_stats'
  | 'tagamoa_attendance'
  | 'recurring_expenses'
  | 'hr'
  | 'hr_requests'
  | 'my_hr'
  | 'offboarding'
  | 'lecturer_applications'
  | 'interviews'
  | 'settings_hub'
  | 'system_settings'
  // One key for what were seven: payment gateways, OTP, email, SMS, the AI
  // messaging agent, AI settings and webhooks are sections of it now.
  | 'integrations'
  | 'lead_sources_settings'
  | 'branch_workspaces'
  | 'branches_settings'
  | 'notif_inbox'
  | 'staff_announcements'
  | 'content_hub'
  | 'hub_advanced'
  // «تصميم الموقع» — a page of صفحات الموقع (content_hub/site_design), like hub_advanced.
  | 'site_design'
  | 'staff_home';

type DashboardMenuItem = {
  key: TabKey;
  label: string;
  icon: LucideIcon;
  /** The screen that replaced this one: whoever may open it is shown that one instead; everyone else keeps this entry. */
  supersededBy?: TabKey;
};

type DashboardMenuGroup = {
  key: string;
  label: string;
  /** What the top bar shows when the full label is too wide for it. */
  short?: string;
  icon: LucideIcon;
  color: string;
  items: DashboardMenuItem[];
};

/**
 * Entries that stand on the bar by themselves, outside every group, for the manager job only (24 Nov 2026, the owner: «قاعدة العملاء» stands outside for
 * Hazem — the manager account — and stays inside «الأونلاين» for the administration). The admin role keeps it in its group; the role bars list it themselves
 * (customer service's). Drawn first on the management bar, on the desktop and in the phone menu (shell/dashboardRules.ts placeTopLevel).
 */
export const TOP_LEVEL_MENU_ITEMS: DashboardMenuItem[] = [
  { key: 'client', label: 'قاعدة العملاء', icon: UserSearch },
];

/** The job whose management bar draws TOP_LEVEL_MENU_ITEMS outside the groups. */
export const TOP_LEVEL_MENU_ROLE = 'manager';

export const DASHBOARD_MENU_GROUPS: DashboardMenuGroup[] = [
  // «كل الحسابات لازم يظهرلها واتسابي ولوحة المهام» (29 Nov 2026): the two screens every employee has, in a group of their own — in «الإدارة» and «المبيعات» they
  // would have put those whole sections in the menu of an account that has nothing else there.
  {
    key: 'admin',
    label: 'الإدارة',
    icon: LayoutDashboard,
    color: 'text-slate-700',
    items: [
      // «صفحة إدارة واحدة قوية» (16 Nov 2026): one page for what «نظرة عامة», «تقارير الإدارة», «لوحة KPI» and «مين فاتح السيستم دلوقتي» each showed a piece of.
      // The four were deleted on 18 Nov 2026 (the owner's decision): their addresses, and every link to them, open the first screen of the account's own menu (/dashboard).
      { key: 'management_hub', label: 'لوحة الإدارة', icon: BarChart3 },
      // «صفحه للتقارير خاصه بالادارة فقط» (5 Dec 2026): back, as the administration's own.
      { key: 'admin_reports', label: 'تقارير الإدارة', icon: FileText },
      { key: 'activity', label: 'سجل النشاط', icon: Activity },
      // Sits under الإدارة by request. It previously had its own heading
      // because ask_ai is also granted to sales and support, so for those roles
      // an "الإدارة" heading now appears carrying this single item — the menu
      // renders a group whenever any of its items is permitted.
      { key: 'ask_ai', label: 'مساعد AI', icon: Zap },
      // «في قسم الإدارة أبعت رسالة فيديو أو صور أو كلام بشكل مميز يظهر بوب أب للموظفين».
      { key: 'staff_announcements', label: 'رسالة للموظفين', icon: Megaphone },
      // Every employee's two: their own WhatsApp and their own tasks (29 Nov 2026, the owner: inside «الإدارة», not a menu of their own).
      { key: 'tasks_board', label: 'لوحة المهام', icon: FileText },
      { key: 'whatsapp_web', label: 'واتسابي', icon: MessageCircle },
    ],
  },
  {
    key: 'sales',
    label: 'المبيعات',
    icon: TrendingUp,
    color: 'text-emerald-600',
    items: [
      { key: 'leads', label: 'العملاء المحتملون', icon: UserPlus },
      { key: 'team_inbox', label: 'صندوق الرسائل', icon: Inbox },
      // The Dokki courses a rep can still sell: not started, or on lecture 1–2.
      { key: 'sales_daqqi_schedule', label: 'جدول الدقي', icon: CalendarDays },
      // The team's numbers in one page: the leads screen's «أداء الفريق», this
      // hub and «أداء فريق المبيعات» (tabs/SalesPerformancePage.tsx).
      { key: 'sales_hub', label: 'فريق وتقارير المبيعات', icon: TrendingUp },
    ],
  },
  {
    key: 'online',
    label: 'الأونلاين',
    icon: Monitor,
    color: 'text-blue-600',
    items: [
      { key: 'online_clients', label: 'عملاء الأونلاين', icon: UserCheck },
      { key: 'client', label: 'قاعدة العملاء', icon: UserSearch },
      { key: 'online_hub', label: 'فريق الأونلاين والتحصيل', icon: Monitor },
      { key: 'subscriptions', label: 'الاشتراكات المتكررة', icon: RotateCcw },
    ],
  },
  {
    key: 'daqqi',
    label: 'الدقي',
    icon: CalendarDays,
    color: 'text-teal-600',
    items: [
      { key: 'daqqi_schedule', label: 'الجدول والعملاء', icon: CalendarDays },
      { key: 'daqqi_clients', label: 'عملاء الدقي', icon: Users },
      // «فريق الدقي» and «تقارير الدقي» are one page (17 Nov 2026): the period's figures, the team, the late clients, the rotation and the certificates; a badge counts the late ones.
      { key: 'daqqi_team', label: 'فريق وتقارير الدقي', icon: Users },
      { key: 'ratings', label: 'تقييمات العملاء', icon: Star },
      { key: 'daqqi_accounting', label: 'محاسبة الدقي', icon: CreditCard },
      { key: 'daqqi_stats', label: 'الإحصائيات والحضور', icon: BarChart3 },
    ],
  },
  {
    // Hidden until the Tagamoa branch is turned on in الإعدادات ← الفروع (Dashboard.tsx).
    key: 'tagamoa',
    label: 'التجمع',
    icon: CalendarDays,
    color: 'text-cyan-600',
    items: [
      { key: 'tagamoa_schedule', label: 'الجدول والعملاء', icon: CalendarDays },
      { key: 'tagamoa_clients', label: 'عملاء التجمع', icon: Users },
      { key: 'tagamoa_team', label: 'فريق وتقارير التجمع', icon: Users },
      { key: 'tagamoa_accounting', label: 'محاسبة التجمع', icon: CreditCard },
      { key: 'tagamoa_stats', label: 'الإحصائيات والحضور', icon: BarChart3 },
    ],
  },
  {
    key: 'cx_group',
    label: 'خدمة العملاء',
    // Shortened in the bar only — see DashboardNavigation. The dropdown this
    // opens has room for the full name, and «خ العملاء» as a panel heading
    // reads like a typo.
    short: 'خ العملاء',
    icon: Headphones,
    color: 'text-rose-500',
    items: [
      { key: 'customer_inbox', label: 'مشاكل العملاء والتذاكر', icon: Headphones },
      // «صفحه جديده اسمها اللايفات» (19 Nov 2026): make a live and tell its clients.
      { key: 'cs_lives', label: 'اللايفات', icon: Video },
      // The section's team screen: figures only, so it can be granted on its own.
      { key: 'cx_team', label: 'أداء فريق خدمة العملاء', icon: Headphones },
      // «صفحه اسمها التقييمات لخدمه العملاء وللادارة ولفرع الدقي» (8 Oct 2026).
      { key: 'ratings', label: 'التقييمات', icon: Star },
      // Was 8 items (tickets/faq_manager/refund_requests/cert_requests/
      // contacts/consultations/nps_dashboard each a separate page) — all
      // moved into ServiceHubTab as subtabs, unchanged, so nothing lost.
      { key: 'service_hub', label: 'الدعم والجودة', icon: Star },
      // Refunds and consultations were subtabs buried inside الدعم والجودة as
      // well as being their own workflows; they are money and calendar
      // decisions people go to directly, so they sit at this level and appear
      // in exactly one place. Consultations now carries its own calendar.
      { key: 'refund_requests', label: 'طلبات الاسترداد', icon: RotateCcw },
      { key: 'consultations', label: 'الاستشارات', icon: CalendarDays },
      // Certificates are a customer request workflow, not site content — they were
      // under المحتوى, which meant seeing them required manage_content and the
      // whole page-editor section with it.
      { key: 'cert_requests', label: 'طلبات الشهادات', icon: FileText },
    ],
  },
  {
    key: 'finance',
    label: 'الحسابات',
    icon: CreditCard,
    color: 'text-amber-600',
    items: [
      { key: 'financial', label: 'النظام المحاسبي', icon: BarChart3 },
      { key: 'orders', label: 'الطلبات والمدفوعات', icon: CreditCard },
      // FinancialReportsHub already holds the balance sheet, cash flow,
      // recurring expenses, budget tracker and revenue forecast — along with
      // the chart of accounts and the journal, which were never listed here.
      // The menu was repeating its contents as five more entries beside it.
      { key: 'financial_reports', label: 'التقارير المالية', icon: BarChart3 },
    ],
  },
  {
    key: 'hr_group',
    label: 'الموارد البشرية',
    short: 'م البشرية',
    icon: Briefcase,
    color: 'text-purple-600',
    items: [
      // 'نظام HR' and 'الموظفون' were two menu items rendering the identical
      // component with identical props (HrTab, whose default sub-tab is the staff
      // directory) — the same page twice. One entry, named for both jobs, and the
      // staff_management key is gone now that the links into it point here.
      { key: 'hr', label: 'نظام HR والموظفون', icon: Briefcase },
      // The leaves and the salary advances waiting for HR, with their count on the entry (it was a section inside the HR system).
      { key: 'hr_requests', label: 'الطلبات والإجازات', icon: Inbox },
      // Ranks every role against leads, conversions and revenue, with a role
      // filter — wider than the performance section inside the HR screen, which
      // reads the HR record alone.
      { key: 'staff_performance', label: 'أداء الموظفين', icon: TrendingUp },
      { key: 'offboarding', label: 'إنهاء الخدمة', icon: UserMinus },
      { key: 'instructors', label: 'المحاضرون والخبراء', icon: GraduationCap },
      // Two entries into the one screen, each opening its own list —
      // «خلي صفحه طلبات الانضمام للمحاضر غير الموظفين» (12 Oct 2026).
      { key: 'join_us', label: 'طلبات انضمام الموظفين', icon: Briefcase },
      { key: 'lecturer_applications', label: 'طلبات انضمام المحاضرين', icon: GraduationCap },
      { key: 'interviews', label: 'انترفيوهات الموظفين', icon: CalendarCheck2 },
    ],
  },
  {
    key: 'marketing',
    label: 'التسويق',
    icon: Megaphone,
    color: 'text-rose-600',
    items: [
      { key: 'marketing_hub', label: 'مركز التسويق الشامل', icon: Megaphone },
      // The same job down four pipes — WhatsApp/Messenger, email, SMS, drip.
      // Choosing a channel for a segment meant opening all four to see what
      // each had sent. All on manage_channel_settings. See tabs/CampaignsTab.tsx.
      { key: 'campaigns', label: 'صندوق الرسائل والحملات', icon: Megaphone }, // it opens on the inbox (the owner, 4 Nov 2026); the name says so (6 Dec 2026, U3)
      { key: 'notif_inbox', label: 'إدارة صندوق الإشعارات', icon: Bell },
    ],
  },
  {
    key: 'site_content',
    label: 'المحتوى',
    icon: FileText,
    color: 'text-violet-600',
    items: [
      { key: 'content_hub', label: 'صفحات الموقع', icon: Globe },
      { key: 'courses', label: 'الكورسات والدبلومات', icon: BookOpen },
      { key: 'lectures', label: 'المحاضرات', icon: ListOrdered },
      { key: 'bundles', label: 'المسارات والباقات', icon: FolderKanban },
      { key: 'quizzes', label: 'الاختبارات', icon: FileText },
      { key: 'course_waitlist', label: 'انتظار الكورسات', icon: Clock },
      { key: 'live_streams', label: 'البث المباشر', icon: Video },
      { key: 'community', label: 'إدارة المجتمع', icon: MessageSquareText },
    ],
  },
  {
    key: 'settings',
    label: 'الإعدادات',
    icon: Settings2,
    color: 'text-gray-600',
    items: [
      // مركز الإعدادات already lists every one of these as a card, and it says so
      // itself: "نقطة الدخول الموحدة للإعدادات ... بدل التنقل بين صفحات متفرقة".
      // Repeating all fourteen in the sidebar was the exact fragmentation the hub
      // was built to remove, and it made الإعدادات the largest group in the menu.
      // Every route still resolves, so links and bookmarks keep working.
      { key: 'settings_hub', label: 'مركز الإعدادات', icon: Settings2 },
      { key: 'system_settings', label: 'إعدادات الإدارة', icon: Settings2 },
      // Seven entries — payment gateways, OTP, email, SMS, the AI messaging
      // agent, AI settings, webhooks — behind one, each still its own section.
      // Setting the institute up meant visiting all seven, with no way to see
      // which were configured without opening each in turn. The retired routes
      // redirect to the matching section; see tabs/IntegrationsTab.tsx.
      { key: 'integrations', label: 'التكاملات', icon: Zap },
      { key: 'lead_sources_settings', label: 'مصادر الليد والداتا', icon: UserPlus },
      // The branch list itself — what appears in booking, payment and course
      // interest. Distinct from مساحات عمل الفروع, which arranges the dashboard
      // per branch rather than defining which branches exist.
      { key: 'branches_settings', label: 'الفروع', icon: Building2 },
      { key: 'branch_workspaces', label: 'مساحات عمل الفروع', icon: FolderKanban },
      // لوحة الأمان and قائمة IP المسموحة answer the same question from two
      // sides — what happened, and who is allowed in — and مراقبة السيرفر with
      // ترحيل قاعدة البيانات are that pairing for the machine underneath.
      // Four entries, one place. See tabs/SecurityCenterTab.tsx.
      { key: 'security_center', label: 'الأمان والصيانة', icon: Shield },
    ],
  },
];

/**
 * Runtime guard for a tab name that arrived as a plain string.
 *
 * Several panels type their navigation callback as `(tab: string) => void`
 * because they build the name from data rather than from a literal. Handing them
 * `setActiveTabState` directly does not type-check, and rightly so: it accepts
 * only TabKey, so any of them could set the dashboard to a tab that does not
 * exist and blank the screen. Checking against the menu the sidebar is built
 * from means the two can never disagree.
 */
const KNOWN_TAB_KEYS: ReadonlySet<string> = new Set([
  ...TOP_LEVEL_MENU_ITEMS.map(item => item.key),
  ...DASHBOARD_MENU_GROUPS.flatMap(group => group.items.map(item => item.key)),
]);

export function isTabKey(value: string): value is TabKey {
  return KNOWN_TAB_KEYS.has(value);
}
