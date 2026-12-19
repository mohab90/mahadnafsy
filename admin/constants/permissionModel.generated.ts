// Written by tools/gen-permission-model.mjs from api/constants/permissions.js. Do not edit by hand: change the server's file and run the tool.
export const ROLES = {
  "ADMIN": "admin",
  "MANAGER": "manager",
  "ONLINE_MANAGER": "online_manager",
  "SALES_COLLECTION_MANAGER": "sales_collection_manager",
  "SALES": "sales",
  "COLLECTION": "collection",
  "SALES_COLLECTION": "sales_collection",
  "SUPPORT": "support",
  "DAQQI_MANAGER": "daqqi_manager",
  "RECEPTION_DAQQI": "reception_daqqi",
  "TAGAMOA_MANAGER": "tagamoa_manager",
  "RECEPTION_TAGAMOA": "reception_tagamoa",
  "HR": "hr",
  "MARKETING_MANAGER": "marketing_manager",
  "ACCOUNTANT": "accountant",
  "CONSULTANT": "consultant",
  "EXPERT": "expert",
  "TRAINER": "trainer",
  "INSTRUCTOR": "instructor",
  "OTHER": "other"
} as const;
export const PERMISSIONS = {
  "VIEW_SALARIES": "view_salaries",
  "MANAGE_PAYROLL": "manage_payroll",
  "MANAGE_ATTENDANCE": "manage_attendance",
  "MANAGE_HR_POLICIES": "manage_hr_policies",
  "MANAGE_LEAVES": "manage_leaves",
  "MANAGE_LEAVE_BALANCES": "manage_leave_balances",
  "MANAGE_ADVANCES": "manage_advances",
  "MANAGE_BONUSES": "manage_bonuses",
  "MANAGE_INSTRUCTOR_PAY": "manage_instructor_pay",
  "MANAGE_APPRAISALS": "manage_appraisals",
  "MANAGE_DISCIPLINARY": "manage_disciplinary",
  "MANAGE_HR_DOCUMENTS": "manage_hr_documents",
  "MANAGE_RECRUITMENT": "manage_recruitment",
  "HIRE_STAFF": "hire_staff",
  "MANAGE_ONBOARDING": "manage_onboarding",
  "MANAGE_OFFBOARDING": "manage_offboarding",
  "EDIT_STAFF_FILE": "edit_staff_file",
  "MESSAGE_STAFF": "message_staff",
  "VIEW_STAFF_DOCUMENTS": "view_staff_documents",
  "VIEW_STAFF_ACTIVITY": "view_staff_activity",
  "MANAGE_EXPENSES": "manage_expenses",
  "WITHDRAW_FROM_BOXES": "withdraw_from_boxes",
  "MANAGE_BOXES": "manage_boxes",
  "IMPORT_TRANSFERS": "import_transfers",
  "MANAGE_JOURNAL": "manage_journal",
  "CLOSE_PERIODS": "close_periods",
  "MANAGE_VENDORS": "manage_vendors",
  "RECONCILE_ACCOUNTS": "reconcile_accounts",
  "MANAGE_BUDGETS": "manage_budgets",
  "CREATE_PAYMENT_LINKS": "create_payment_links",
  "MANAGE_INSTALLMENTS": "manage_installments",
  "PAY_SALARIES": "pay_salaries",
  "SET_STAFF_PAY": "set_staff_pay",
  "SET_SITE_PRICES": "set_site_prices",
  "VIEW_BOXES": "view_boxes",
  "VIEW_EXPENSES": "view_expenses",
  "VIEW_PROFIT_REPORTS": "view_profit_reports",
  "VIEW_RECEIVABLES": "view_receivables",
  "VIEW_TEAM_DUES": "view_team_dues",
  "EXPORT_FINANCIALS": "export_financials",
  "ASSIGN_LEADS": "assign_leads",
  "IMPORT_LEADS": "import_leads",
  "ARCHIVE_LEADS": "archive_leads",
  "MERGE_LEADS": "merge_leads",
  "CONVERT_LEADS": "convert_leads",
  "MANAGE_PIPELINE": "manage_pipeline",
  "MANAGE_SEQUENCES": "manage_sequences",
  "MANAGE_QUOTES": "manage_quotes",
  "MANAGE_REGISTRATIONS": "manage_registrations",
  "VIEW_REGISTRATIONS": "view_registrations",
  "VIEW_SALES_SCHEDULE": "view_sales_schedule",
  "VIEW_LEAD_REPORTS": "view_lead_reports",
  "ASSIGN_COLLECTION": "assign_collection",
  "IMPORT_CLIENTS": "import_clients",
  "GRANT_COURSE_ACCESS": "grant_course_access",
  "MANAGE_CLIENT_DEVICES": "manage_client_devices",
  "CONVERT_TO_LEAD": "convert_to_lead",
  "VIEW_CLIENT_HISTORY": "view_client_history",
  "SHIP_CERTIFICATES": "ship_certificates",
  "ISSUE_CERTIFICATES": "issue_certificates",
  "MANAGE_WAREHOUSE_CERTIFICATES": "manage_warehouse_certificates",
  "SET_CERTIFICATE_PRICES": "set_certificate_prices",
  "MANAGE_EXTRA_REQUESTS": "manage_extra_requests",
  "REMOVE_CERTIFICATE_REQUESTS": "remove_certificate_requests",
  "MANAGE_QUIZZES": "manage_quizzes",
  "MANAGE_COHORTS": "manage_cohorts",
  "MANAGE_WAITLIST": "manage_waitlist",
  "MANAGE_COMPLETIONS": "manage_completions",
  "SET_COURSE_PRICES": "set_course_prices",
  "MANAGE_COURSE_FILES": "manage_course_files",
  "UPLOAD_VIDEOS": "upload_videos",
  "MANAGE_ROUNDS": "manage_rounds",
  "TAKE_ATTENDANCE": "take_attendance",
  "MANAGE_CLASSROOMS": "manage_classrooms",
  "MANAGE_INVENTORY": "manage_inventory",
  "VIEW_BRANCH_CLIENTS": "view_branch_clients",
  "VIEW_BRANCH_REPORTS": "view_branch_reports",
  "VIEW_ATTENDANCE_REPORTS": "view_attendance_reports",
  "VIEW_CLIENT_RATINGS": "view_client_ratings",
  "ADD_CLIENT_RATINGS": "add_client_ratings",
  "REPLY_TICKETS": "reply_tickets",
  "ASSIGN_TICKETS": "assign_tickets",
  "REQUEST_REFUNDS": "request_refunds",
  "MANAGE_FAQ": "manage_faq",
  "MANAGE_CANNED_RESPONSES": "manage_canned_responses",
  "EDIT_SYSTEM_CONFIG": "edit_system_config",
  "MANAGE_MESSAGE_CHANNELS": "manage_message_channels",
  "MANAGE_WA_CAMPAIGNS": "manage_wa_campaigns",
  "MANAGE_WEBHOOKS": "manage_webhooks",
  "PUBLISH_POSTS": "publish_posts",
  "MANAGE_INBOX_BOT": "manage_inbox_bot",
  "MANAGE_PAGE_AUDIENCE": "manage_page_audience",
  "MANAGE_COMMUNITY_QUIZZES": "manage_community_quizzes",
  "MANAGE_COMMUNITY_EVENTS": "manage_community_events",
  "MANAGE_COMMUNITY_LIBRARY": "manage_community_library",
  "WRITE_SESSION_NOTES": "write_session_notes",
  "REMOVE_CONSULTATIONS": "remove_consultations",
  "SET_SALES_TARGETS": "set_sales_targets",
  "MANAGE_SALES_OFFERS": "manage_sales_offers",
  "CREATE_STAFF_LOGINS": "create_staff_logins",
  "SEND_ANNOUNCEMENTS": "send_announcements",
  "REMOVE_JOIN_US": "remove_join_us",
  "EDIT_HOME_PAGE": "edit_home_page",
  "EDIT_SITE_PAGES": "edit_site_pages",
  "EDIT_COURSE_PAGES": "edit_course_pages",
  "EDIT_POLICIES": "edit_policies",
  "EDIT_SITE_DESIGN": "edit_site_design",
  "EDIT_SEO": "edit_seo",
  "SEND_PAYMENT_REMINDERS": "send_payment_reminders",
  "RUN_AUTOMATIONS": "run_automations",
  "EXPORT_AUDIT_LOG": "export_audit_log",
  "VIEW_DASHBOARD": "view_dashboard",
  "VIEW_LEADS": "view_leads",
  "MANAGE_LEADS": "manage_leads",
  "DELETE_LEADS": "delete_leads",
  "EXPORT_LEADS": "export_leads",
  "VIEW_SUBSCRIBERS": "view_subscribers",
  "MANAGE_SUBSCRIBERS": "manage_subscribers",
  "DELETE_SUBSCRIBERS": "delete_subscribers",
  "EXPORT_SUBSCRIBERS": "export_subscribers",
  "VIEW_COURSES": "view_courses",
  "MANAGE_COURSES": "manage_courses",
  "MANAGE_LECTURES": "manage_lectures",
  "MANAGE_INSTRUCTORS": "manage_instructors",
  "MANAGE_BUNDLES": "manage_bundles",
  "MANAGE_TESTIMONIALS": "manage_testimonials",
  "MANAGE_DISCOUNTS": "manage_discounts",
  "VIEW_CONSULTATIONS": "view_consultations",
  "MANAGE_CONSULTATIONS": "manage_consultations",
  "USE_LECTURER_PORTAL": "use_lecturer_portal",
  "VIEW_COMMUNITY": "view_community",
  "MANAGE_COMMUNITY": "manage_community",
  "VIEW_STAFF": "view_staff",
  "MANAGE_STAFF": "manage_staff",
  "VIEW_HR": "view_hr",
  "MANAGE_HR": "manage_hr",
  "VIEW_PERF_SALES": "view_perf_sales",
  "VIEW_PERF_ONLINE": "view_perf_online",
  "VIEW_PERF_DAQQI": "view_perf_daqqi",
  "VIEW_PERF_CX": "view_perf_cx",
  "BRANCH_HR": "branch_hr",
  "BRANCH_BOOKS": "branch_books",
  "VIEW_ORDERS": "view_orders",
  "MANAGE_ORDERS": "manage_orders",
  "MANAGE_PAYMENTS": "manage_payments",
  "SET_CLIENT_PRICE": "set_client_price",
  "CONFIRM_TRANSFERS": "confirm_transfers",
  "APPROVE_REFUNDS": "approve_refunds",
  "CORRECT_PAYMENTS": "correct_payments",
  "VIEW_FINANCIAL": "view_financial",
  "MANAGE_FINANCIAL": "manage_financial",
  "VIEW_REPORTS": "view_reports",
  "VIEW_ACTIVITY": "view_activity",
  "VIEW_PRESENCE": "view_presence",
  "MANAGE_SALES_TEAM": "manage_sales_team",
  "MANAGE_CERTIFICATES": "manage_certificates",
  "MANAGE_LIVES": "manage_lives",
  "USE_TEAM_INBOX": "use_team_inbox",
  "MANAGE_INBOX": "manage_inbox",
  "MANAGE_NOTIFICATIONS": "manage_notifications",
  "MANAGE_CHANNEL_SETTINGS": "manage_channel_settings",
  "BULK_WHATSAPP": "bulk_whatsapp",
  "VIEW_JOIN_US": "view_join_us",
  "MANAGE_JOIN_US": "manage_join_us",
  "VIEW_CONTACTS": "view_contacts",
  "MANAGE_CONTACTS": "manage_contacts",
  "MANAGE_CONTENT": "manage_content",
  "MANAGE_DAQQI": "manage_daqqi",
  "VIEW_CLIENT_DB": "view_client_db",
  "ASK_AI": "ask_ai",
  "MANAGE_AI_SETTINGS": "manage_ai_settings",
  "MANAGE_AUTOMATION": "manage_automation",
  "VIEW_SECURITY": "view_security",
  "MANAGE_SECURITY": "manage_security",
  "VIEW_SETTINGS": "view_settings",
  "MANAGE_SETTINGS": "manage_settings",
  "VIEW_MANAGEMENT": "view_management"
} as const;
/** The parts of the broad keys: api/constants/finePermissions.js. */
export const FINE_PERMISSIONS_DATA = [
  {
    "key": "view_salaries",
    "parent": "manage_hr",
    "needs": "view_hr",
    "label": "مشاهدة المرتبات والمكافآت",
    "does": "قراءة مرتبات الموظفين ومسيرات الشهر والمكافآت والعمولات ومستحقات المحاضرين."
  },
  {
    "key": "manage_payroll",
    "parent": "manage_hr",
    "needs": "view_hr",
    "label": "حساب مسير المرتبات",
    "does": "حساب مرتبات الشهر وإعادة حسابها وتعديل بنودها وهياكل الراتب."
  },
  {
    "key": "manage_attendance",
    "parent": "manage_hr",
    "needs": "view_hr",
    "label": "تسجيل الحضور ورفع البصمة",
    "does": "تسجيل يوم حضور أو غياب بالإيد، ورفع شيت جهاز البصمة، وتشغيل الغياب التلقائي."
  },
  {
    "key": "manage_hr_policies",
    "parent": "manage_hr",
    "needs": "view_hr",
    "label": "سياسة الحضور والإجازات الرسمية",
    "does": "تعديل مواعيد العمل والخصومات وإضافة ومسح الإجازات الرسمية."
  },
  {
    "key": "manage_leaves",
    "parent": "manage_hr",
    "needs": "view_hr",
    "label": "الموافقة على الإجازات والأذونات",
    "does": "تسجيل إجازة أو إذن لموظف، والموافقة عليها أو رفضها وتغيير نوعها."
  },
  {
    "key": "manage_leave_balances",
    "parent": "manage_hr",
    "needs": "view_hr",
    "label": "أرصدة الإجازات وبدل الرصيد",
    "does": "تعديل الرصيد المستخدم من الإجازات وصرف بدل الرصيد المتبقي."
  },
  {
    "key": "manage_advances",
    "parent": "manage_hr",
    "needs": "view_hr",
    "label": "السلف: تسجيل وموافقة",
    "does": "تسجيل سلفة لموظف والموافقة عليها أو رفضها. صرف الفلوس نفسه صلاحية تانية."
  },
  {
    "key": "manage_bonuses",
    "parent": "manage_hr",
    "needs": "view_hr",
    "label": "المكافآت والخصومات",
    "does": "تسجيل مكافأة أو خصم لموظف واعتمادها أو إلغاؤها واعتماد مكافآت الشهر."
  },
  {
    "key": "manage_instructor_pay",
    "parent": "manage_hr",
    "needs": "view_hr",
    "label": "مستحقات المحاضرين وأسعارهم",
    "does": "تحديد سعر المحاضر وتسجيل مستحقاته واعتمادها أو رفضها."
  },
  {
    "key": "manage_appraisals",
    "parent": "manage_hr",
    "needs": "view_hr",
    "label": "تقييمات الموظفين",
    "does": "كتابة تقييم موظف وتعديله واعتماده."
  },
  {
    "key": "manage_disciplinary",
    "parent": "manage_hr",
    "needs": "view_hr",
    "label": "الجزاءات والإنذارات",
    "does": "تسجيل إنذار أو جزاء لموظف وتعديله ومسحه."
  },
  {
    "key": "manage_hr_documents",
    "parent": "manage_hr",
    "needs": "view_hr",
    "label": "رفع ومسح مستندات الموظفين",
    "does": "إضافة عقد أو مستند لملف الموظف ومسحه."
  },
  {
    "key": "manage_recruitment",
    "parent": "manage_hr",
    "needs": "view_hr",
    "label": "التوظيف والانترفيوهات",
    "does": "إضافة وظيفة مطلوبة ومتقدمين، ونقل المتقدم بين المراحل، وتقييم الانترفيو والتواصل معاه."
  },
  {
    "key": "hire_staff",
    "parent": "manage_hr",
    "needs": "view_hr",
    "label": "تعيين متقدم موظف",
    "does": "تحويل المتقدم المقبول لموظف على السيستم."
  },
  {
    "key": "manage_onboarding",
    "parent": "manage_hr",
    "needs": "view_hr",
    "label": "خطوات استلام الموظف الجديد",
    "does": "تجهيز قوائم خطوات الموظف الجديد ومتابعتها."
  },
  {
    "key": "manage_offboarding",
    "parent": "manage_hr",
    "needs": "view_hr",
    "label": "إنهاء الخدمة والاستقالات",
    "does": "تسجيل إنهاء خدمة موظف ومتابعته والرد على الاستقالات."
  },
  {
    "key": "edit_staff_file",
    "parent": "manage_hr",
    "needs": "view_hr",
    "label": "تعديل ملف الموظف الأساسي",
    "does": "تعديل بيانات الموظف ورقم البصمة والقسم. الراتب نفسه صلاحية تانية."
  },
  {
    "key": "message_staff",
    "parent": "manage_hr",
    "needs": "view_hr",
    "label": "مراسلة الموظفين",
    "does": "إرسال رسالة لموظف أو لفريق كامل من نظام الموارد البشرية."
  },
  {
    "key": "view_staff_documents",
    "parent": "view_hr",
    "needs": "view_hr",
    "label": "مشاهدة مستندات الموظفين",
    "does": "فتح عقود ومستندات الموظفين وتحميلها."
  },
  {
    "key": "view_staff_activity",
    "parent": "view_hr",
    "needs": "view_hr",
    "label": "مشاهدة نشاط الموظف",
    "does": "قراءة سجل اللي عمله الموظف على السيستم من ملفه."
  },
  {
    "key": "manage_expenses",
    "parent": "manage_financial",
    "needs": "view_financial",
    "label": "تسجيل وتعديل المصروفات",
    "does": "إضافة مصروف وتعديله ومسحه وربط المصروفات اللي من غير خزنة."
  },
  {
    "key": "withdraw_from_boxes",
    "parent": "manage_financial",
    "needs": "view_financial",
    "label": "السحب من الخزائن",
    "does": "تسجيل سحب من خزنة وإلغاؤه."
  },
  {
    "key": "manage_boxes",
    "parent": "manage_financial",
    "needs": "view_financial",
    "label": "ضبط الخزائن ودمجها",
    "does": "تصفير خزنة أو تصحيح رصيدها أو دمجها أو مسحها."
  },
  {
    "key": "import_transfers",
    "parent": "manage_financial",
    "needs": "view_financial",
    "label": "استيراد ومسح التحويلات الواردة",
    "does": "استيراد كشف التحويلات ودمج حساباتها ومسح تحويل."
  },
  {
    "key": "manage_journal",
    "parent": "manage_financial",
    "needs": "view_financial",
    "label": "القيود وشجرة الحسابات",
    "does": "كتابة قيد يومية وتعديل شجرة الحسابات."
  },
  {
    "key": "close_periods",
    "parent": "manage_financial",
    "needs": "view_financial",
    "label": "إقفال الفترات المحاسبية",
    "does": "فتح فترة محاسبية وطلب إقفالها وإقفالها."
  },
  {
    "key": "manage_vendors",
    "parent": "manage_financial",
    "needs": "view_financial",
    "label": "الموردين والفواتير المستحقة",
    "does": "إضافة مورد وتسجيل فاتورته واعتمادها وسدادها."
  },
  {
    "key": "reconcile_accounts",
    "parent": "manage_financial",
    "needs": "view_financial",
    "label": "مطابقة البنك وباي موب",
    "does": "مطابقة كشف البنك وتسويات باي موب وإعادة العمليات المتعطلة."
  },
  {
    "key": "manage_budgets",
    "parent": "manage_financial",
    "needs": "view_financial",
    "label": "الميزانية والتوقعات",
    "does": "تحديد ميزانية الشهر وافتراضات التوقعات المالية."
  },
  {
    "key": "create_payment_links",
    "parent": "manage_financial",
    "needs": "view_financial",
    "label": "إنشاء لينكات دفع",
    "does": "عمل لينك دفع أونلاين لعميل."
  },
  {
    "key": "manage_installments",
    "parent": "manage_financial",
    "needs": "view_financial",
    "label": "خطط الأقساط",
    "does": "عمل خطة تقسيط للعميل وتعديل أقساطها وتسجيل سداد قسط ومسحها."
  },
  {
    "key": "pay_salaries",
    "parent": "manage_financial",
    "needs": "view_financial",
    "label": "اعتماد وصرف المرتبات والسلف",
    "does": "اعتماد مسير الشهر وصرف المرتبات والسلف من الخزنة وإلغاء الصرف."
  },
  {
    "key": "set_staff_pay",
    "parent": "manage_financial",
    "needs": "view_financial",
    "label": "تحديد الراتب ونظام المكافأة",
    "does": "تعديل راتب الموظف ونظام مكافأته وخطة المكافآت والعمولات."
  },
  {
    "key": "set_site_prices",
    "parent": "manage_financial",
    "needs": "view_financial",
    "label": "أسعار الموقع وأسعار الصرف",
    "does": "تعديل أسعار المصريين على الموقع وتحديث سعر الصرف."
  },
  {
    "key": "view_boxes",
    "parent": "view_financial",
    "needs": "view_financial",
    "label": "مشاهدة الخزائن وأرصدتها",
    "does": "قراءة أرصدة الخزائن وكشف حساب كل خزنة والسحوبات."
  },
  {
    "key": "view_expenses",
    "parent": "view_financial",
    "needs": "view_financial",
    "label": "مشاهدة المصروفات",
    "does": "قراءة المصروفات المسجلة وتفاصيلها."
  },
  {
    "key": "view_profit_reports",
    "parent": "view_financial",
    "needs": "view_financial",
    "label": "الأرباح والقوائم المالية",
    "does": "قراءة الأرباح والخسائر والميزانية العمومية والتدفق النقدي والتقرير الشهري."
  },
  {
    "key": "view_receivables",
    "parent": "view_financial",
    "needs": "view_financial",
    "label": "المديونيات والأقساط المستحقة",
    "does": "قراءة الأرصدة المستحقة والأقساط المتأخرة وتقرير التقادم."
  },
  {
    "key": "view_team_dues",
    "parent": "view_financial",
    "needs": "view_financial",
    "label": "عمولات الفريق وسلفهم",
    "does": "قراءة عمولات المبيعات وسلف الموظفين وحسابات المحاضرين من شاشة الحسابات."
  },
  {
    "key": "export_financials",
    "parent": "view_financial",
    "needs": "view_financial",
    "label": "تصدير ملفات الحسابات",
    "does": "تحميل المدفوعات والمصروفات في ملف."
  },
  {
    "key": "assign_leads",
    "parent": "manage_leads",
    "needs": "view_leads",
    "label": "توزيع ونقل الداتا على الموظفين",
    "does": "توزيع الليدات على السيلز والتحصيل ونقلها من موظف لموظف."
  },
  {
    "key": "import_leads",
    "parent": "manage_leads",
    "needs": "view_leads",
    "label": "استيراد الداتا والشيتات",
    "does": "ربط شيتات جوجل ومزامنتها واستيراد داتا الدقي."
  },
  {
    "key": "archive_leads",
    "parent": "manage_leads",
    "needs": "view_leads",
    "label": "أرشفة وإخفاء الليدات",
    "does": "نقل الليدات للأرشيف وإخفاؤها وإظهارها."
  },
  {
    "key": "merge_leads",
    "parent": "manage_leads",
    "needs": "view_leads",
    "label": "دمج الليدات المكررة",
    "does": "دمج الليدات والمصادر المكررة وفك الدمج."
  },
  {
    "key": "convert_leads",
    "parent": "manage_leads",
    "needs": "view_leads",
    "label": "تحويل ليد لعميل",
    "does": "تحويل الليد لعميل مسجل."
  },
  {
    "key": "manage_pipeline",
    "parent": "manage_leads",
    "needs": "view_leads",
    "label": "مراحل البيع وبيانات الحملة",
    "does": "تعديل مراحل البيع ومصدر الحملة المسجل على الليد."
  },
  {
    "key": "manage_sequences",
    "parent": "manage_leads",
    "needs": "view_leads",
    "label": "سلاسل المتابعة",
    "does": "عمل سلسلة متابعة وتعديلها ومسحها وإدخال الليدات فيها."
  },
  {
    "key": "manage_quotes",
    "parent": "manage_leads",
    "needs": "view_leads",
    "label": "عروض الأسعار",
    "does": "عمل عرض سعر لعميل محتمل ومتابعته وتحويله."
  },
  {
    "key": "manage_registrations",
    "parent": "manage_leads",
    "needs": "view_leads",
    "label": "تسجيلات الموقع: تحويل ومسح",
    "does": "تحويل تسجيل الموقع لعميل أو ليد وربطه ومسحه."
  },
  {
    "key": "view_registrations",
    "parent": "view_leads",
    "needs": "view_leads",
    "label": "مشاهدة تسجيلات الموقع",
    "does": "قراءة اللي سجلوا على الموقع ولسه ما اتحولوش."
  },
  {
    "key": "view_sales_schedule",
    "parent": "view_leads",
    "needs": "view_leads",
    "label": "جدول الدقي للمبيعات",
    "does": "قراءة مواعيد وأماكن روندات الدقي من غير بيانات عملاء."
  },
  {
    "key": "view_lead_reports",
    "parent": "view_leads",
    "needs": "view_leads",
    "label": "أداء السيلز وتقييم الليدات",
    "does": "قراءة إيراد كل سيلز وتقارير الفريق اليومية وتقييم الليدات."
  },
  {
    "key": "assign_collection",
    "parent": "manage_subscribers",
    "needs": "view_subscribers",
    "label": "توزيع العملاء على التحصيل",
    "does": "تحديد مسئول التحصيل لعميل أو لمجموعة وتعديل نظام التوزيع."
  },
  {
    "key": "import_clients",
    "parent": "manage_subscribers",
    "needs": "view_subscribers",
    "label": "استيراد العملاء من شيت",
    "does": "استيراد عملاء الأونلاين والداتا القديمة ومزامنة شيتات التحصيل."
  },
  {
    "key": "grant_course_access",
    "parent": "manage_subscribers",
    "needs": "view_subscribers",
    "label": "فتح وقفل الكورسات للعميل",
    "does": "تحديد اللي العميل يشوفه من الكورس."
  },
  {
    "key": "manage_client_devices",
    "parent": "manage_subscribers",
    "needs": "view_subscribers",
    "label": "أجهزة العميل",
    "does": "قراءة الأجهزة اللي العميل داخل منها ومسحها."
  },
  {
    "key": "convert_to_lead",
    "parent": "manage_subscribers",
    "needs": "view_subscribers",
    "label": "إرجاع عميل لليدات",
    "does": "تحويل عميل مسجل لعميل محتمل تاني."
  },
  {
    "key": "view_client_history",
    "parent": "view_subscribers",
    "needs": "view_subscribers",
    "label": "تاريخ العميل ورسايله",
    "does": "قراءة اللي حصل مع العميل خطوة بخطوة والرسائل اللي اتبعتت له."
  },
  {
    "key": "ship_certificates",
    "parent": "manage_certificates",
    "needs": "manage_certificates",
    "label": "شحن الشهادات",
    "does": "تجهيز دفعات الشحن والبوالص ومتابعة المتشحن."
  },
  {
    "key": "issue_certificates",
    "parent": "manage_certificates",
    "needs": "manage_certificates",
    "label": "إصدار شهادات المعهد",
    "does": "إضافة شهادة معهد وتعديلها وتغيير حالتها وتصميمها."
  },
  {
    "key": "manage_warehouse_certificates",
    "parent": "manage_certificates",
    "needs": "manage_certificates",
    "label": "شهادات المخزن",
    "does": "متابعة الشهادات الموجودة في المخزن وربطها بالعملاء."
  },
  {
    "key": "set_certificate_prices",
    "parent": "manage_certificates",
    "needs": "manage_certificates",
    "label": "تعديل أسعار الشهادات",
    "does": "تغيير سعر كل نوع شهادة."
  },
  {
    "key": "manage_extra_requests",
    "parent": "manage_certificates",
    "needs": "manage_certificates",
    "label": "طلبات الكتب والكارنيهات",
    "does": "متابعة طلبات الكتب والكارنيهات ورصيد الكتب."
  },
  {
    "key": "remove_certificate_requests",
    "parent": "manage_certificates",
    "needs": "manage_certificates",
    "label": "مسح طلب شهادة",
    "does": "مسح طلب شهادة اتسجل غلط."
  },
  {
    "key": "manage_quizzes",
    "parent": "manage_courses",
    "needs": "view_courses",
    "label": "اختبارات الكورسات",
    "does": "إضافة اختبار لكورس وتعديله ومسحه."
  },
  {
    "key": "manage_cohorts",
    "parent": "manage_courses",
    "needs": "view_courses",
    "label": "مجموعات الكورسات وشروطها",
    "does": "عمل مجموعة لكورس وإضافة عملاء لها وشروط دخول الكورس."
  },
  {
    "key": "manage_waitlist",
    "parent": "manage_courses",
    "needs": "view_courses",
    "label": "انتظار الكورسات والأماكن",
    "does": "متابعة قوائم الانتظار وتحديد عدد الأماكن."
  },
  {
    "key": "manage_completions",
    "parent": "manage_courses",
    "needs": "view_courses",
    "label": "إتمام الكورسات",
    "does": "تسجيل إن العميل خلّص الكورس وإلغاء ده وإعادة إصداره."
  },
  {
    "key": "set_course_prices",
    "parent": "manage_courses",
    "needs": "view_courses",
    "label": "تعديل أسعار الكورسات",
    "does": "تغيير سعر كورس أو مسار لكل فرع ودولة."
  },
  {
    "key": "manage_course_files",
    "parent": "manage_courses",
    "needs": "view_courses",
    "label": "ملفات الكورس",
    "does": "رفع ملفات الكورس ومسحها."
  },
  {
    "key": "upload_videos",
    "parent": "manage_lectures",
    "needs": "manage_lectures",
    "label": "رفع فيديوهات المحاضرات",
    "does": "رفع فيديو محاضرة على الخادم."
  },
  {
    "key": "manage_rounds",
    "parent": "manage_daqqi",
    "needs": "manage_daqqi",
    "label": "إنشاء وتعديل الروندات",
    "does": "عمل روند وتعديله وإضافة عميل له أو نقله أو شيله."
  },
  {
    "key": "take_attendance",
    "parent": "manage_daqqi",
    "needs": "manage_daqqi",
    "label": "تسجيل حضور العملاء",
    "does": "تسجيل حضور وغياب عملاء الروند."
  },
  {
    "key": "manage_classrooms",
    "parent": "manage_daqqi",
    "needs": "manage_daqqi",
    "label": "القاعات وحجزها",
    "does": "إضافة قاعة وحجزها."
  },
  {
    "key": "manage_inventory",
    "parent": "manage_daqqi",
    "needs": "manage_daqqi",
    "label": "مخزون الفرع",
    "does": "قراءة مخزون الفرع وإضافة صنف وتسجيل الوارد والمنصرف."
  },
  {
    "key": "view_branch_clients",
    "parent": "manage_daqqi",
    "needs": "manage_daqqi",
    "label": "مشاهدة عملاء الفرع",
    "does": "فتح قائمة عملاء الدقي أو التجمع."
  },
  {
    "key": "view_branch_reports",
    "parent": "manage_daqqi",
    "needs": "manage_daqqi",
    "label": "تقارير الفرع والتحصيل المتأخر",
    "does": "قراءة تقارير الفرع الأسبوعية واليومية والمتأخرات."
  },
  {
    "key": "view_attendance_reports",
    "parent": "manage_daqqi",
    "needs": "manage_daqqi",
    "label": "تقارير حضور العملاء",
    "does": "قراءة تقرير الحضور وتحميله."
  },
  {
    "key": "view_client_ratings",
    "parent": "manage_daqqi",
    "needs": "manage_daqqi",
    "label": "مشاهدة تقييمات العملاء",
    "does": "قراءة تقييمات العملاء واللي معرضين يسيبونا."
  },
  {
    "key": "add_client_ratings",
    "parent": "manage_daqqi",
    "needs": "manage_daqqi",
    "label": "تسجيل تقييم عميل",
    "does": "إضافة تقييم لعميل من الروند."
  },
  {
    "key": "reply_tickets",
    "parent": "manage_inbox",
    "needs": "manage_inbox",
    "label": "الرد على التذاكر وتغيير حالتها",
    "does": "الرد على مشكلة عميل والتواصل معاه وقفلها."
  },
  {
    "key": "assign_tickets",
    "parent": "manage_inbox",
    "needs": "manage_inbox",
    "label": "توزيع وتصعيد التذاكر",
    "does": "تحويل التذكرة لموظف أو قسم وتغيير أولويتها وربطها بعميل."
  },
  {
    "key": "request_refunds",
    "parent": "manage_inbox",
    "needs": "manage_inbox",
    "label": "تحويل مشكلة لطلب استرداد",
    "does": "عمل طلب استرداد من تذكرة. الموافقة عليه للإدارة."
  },
  {
    "key": "manage_faq",
    "parent": "manage_inbox",
    "needs": "manage_inbox",
    "label": "تعديل الأسئلة الشائعة",
    "does": "إضافة سؤال وإجابة وتعديلهم ومسحهم."
  },
  {
    "key": "manage_canned_responses",
    "parent": "manage_inbox",
    "needs": "manage_inbox",
    "label": "الردود الجاهزة",
    "does": "إضافة رد جاهز وتعديله ومسحه."
  },
  {
    "key": "edit_system_config",
    "parent": "manage_settings",
    "needs": "manage_settings",
    "label": "تعديل بيانات المعهد والقوائم",
    "does": "تعديل إعدادات المعهد واللوجو والقوائم زي طرق الدفع والمصادر."
  },
  {
    "key": "manage_message_channels",
    "parent": "manage_settings",
    "needs": "manage_settings",
    "label": "ربط أرقام الواتساب والقنوات",
    "does": "إضافة رقم أو قناة رسائل وتعديلها ومسحها."
  },
  {
    "key": "manage_wa_campaigns",
    "parent": "manage_settings",
    "needs": "manage_settings",
    "label": "حملات الواتساب وقوالبها",
    "does": "عمل حملة واتساب وإرسالها وإلغاؤها وإدارة القوالب."
  },
  {
    "key": "manage_webhooks",
    "parent": "manage_settings",
    "needs": "manage_settings",
    "label": "الربط مع أنظمة خارجية",
    "does": "إضافة ربط خارجي وتجربته وإعادة الأحداث اللي فشلت."
  },
  {
    "key": "publish_posts",
    "parent": "manage_channel_settings",
    "needs": "manage_channel_settings",
    "label": "نشر وجدولة البوستات",
    "does": "كتابة بوست فيسبوك أو إنستجرام وجدولته وإلغاؤه."
  },
  {
    "key": "manage_inbox_bot",
    "parent": "manage_channel_settings",
    "needs": "manage_channel_settings",
    "label": "بوت الرد على العملاء",
    "does": "تعديل ردود البوت ومعلوماته وتجربته."
  },
  {
    "key": "manage_page_audience",
    "parent": "manage_channel_settings",
    "needs": "manage_channel_settings",
    "label": "جمهور الصفحة",
    "does": "قراءة جمهور صفحة فيسبوك واستيراده ومراسلته."
  },
  {
    "key": "manage_community_quizzes",
    "parent": "manage_community",
    "needs": "view_community",
    "label": "اختبارات المجتمع التفاعلية",
    "does": "عمل اختبار تفاعلي بلينك خاص وتعديله ومسحه."
  },
  {
    "key": "manage_community_events",
    "parent": "manage_community",
    "needs": "view_community",
    "label": "فعاليات المجتمع",
    "does": "إضافة فعالية وتعديلها ومسحها."
  },
  {
    "key": "manage_community_library",
    "parent": "manage_community",
    "needs": "view_community",
    "label": "مكتبة وفيديوهات المجتمع",
    "does": "إضافة كتاب أو فيديو للمجتمع ومسحه."
  },
  {
    "key": "write_session_notes",
    "parent": "manage_consultations",
    "needs": "view_consultations",
    "label": "كتابة ملاحظات الجلسة",
    "does": "كتابة وتعديل ملاحظات جلسة العميل."
  },
  {
    "key": "remove_consultations",
    "parent": "manage_consultations",
    "needs": "view_consultations",
    "label": "مسح استشارة",
    "does": "مسح حجز استشارة."
  },
  {
    "key": "set_sales_targets",
    "parent": "manage_sales_team",
    "needs": "manage_sales_team",
    "label": "تحديد تارجت المبيعات",
    "does": "كتابة تارجت كل موظف في الشهر."
  },
  {
    "key": "manage_sales_offers",
    "parent": "manage_sales_team",
    "needs": "manage_sales_team",
    "label": "عروض المبيعات",
    "does": "إضافة عرض للفريق ومسحه."
  },
  {
    "key": "create_staff_logins",
    "parent": "manage_staff",
    "needs": "view_staff",
    "label": "إنشاء حساب دخول لموظف",
    "does": "عمل إيميل وكلمة مرور لموظف يدخل بيهم."
  },
  {
    "key": "send_announcements",
    "parent": "manage_staff",
    "needs": "view_staff",
    "label": "رسالة لكل الموظفين",
    "does": "كتابة رسالة تظهر لكل الموظفين ومسحها."
  },
  {
    "key": "remove_join_us",
    "parent": "manage_join_us",
    "needs": "view_join_us",
    "label": "مسح طلب انضمام",
    "does": "مسح طلب انضمام. المسح كمان محتاج يكون الحساب في «صلاحيات الحذف»."
  },
  {
    "key": "edit_home_page",
    "parent": "manage_content",
    "needs": "manage_content",
    "label": "الصفحة الرئيسية والعرض",
    "does": "تعديل كل كلام وأقسام الصفحة الرئيسية وعرضها."
  },
  {
    "key": "edit_site_pages",
    "parent": "manage_content",
    "needs": "manage_content",
    "label": "صفحات المعهد والتواصل",
    "does": "تعديل صفحات عن المعهد والتواصل والانضمام والمحاضرين والمجتمع والاستشارات."
  },
  {
    "key": "edit_course_pages",
    "parent": "manage_content",
    "needs": "manage_content",
    "label": "صفحات الكورسات والمسارات",
    "does": "تعديل كلام صفحات الكورسات والمسارات وتفاصيلها."
  },
  {
    "key": "edit_policies",
    "parent": "manage_content",
    "needs": "manage_content",
    "label": "الشروط والسياسات",
    "does": "تعديل سياسة الخصوصية والشروط والأحكام."
  },
  {
    "key": "edit_site_design",
    "parent": "manage_content",
    "needs": "manage_content",
    "label": "تصميم الموقع والفوتر والمعرض",
    "does": "تعديل شكل الموقع والفوتر وصور المعهد."
  },
  {
    "key": "edit_seo",
    "parent": "manage_content",
    "needs": "manage_content",
    "label": "الظهور في جوجل",
    "does": "تعديل عنوان ووصف كل صفحة في جوجل."
  },
  {
    "key": "send_payment_reminders",
    "parent": "manage_payments",
    "needs": "view_subscribers",
    "label": "تذكير العميل بالدفع",
    "does": "إرسال رسالة تذكير بالمبلغ المستحق."
  },
  {
    "key": "run_automations",
    "parent": "manage_automation",
    "needs": "manage_automation",
    "label": "تشغيل الأتمتة دلوقتي",
    "does": "تشغيل خطوات الأتمتة بالإيد من غير انتظار ميعادها."
  },
  {
    "key": "export_audit_log",
    "parent": "view_security",
    "needs": "view_security",
    "label": "تصدير سجل الأمان",
    "does": "تحميل سجل الأمان في ملف."
  }
] as const;
export type FinePermissionKey = typeof FINE_PERMISSIONS_DATA[number]['key'];
export const ROLE_DEFAULT_PERMISSIONS_DATA: Record<string, readonly string[] | '*'> = {
  "admin": "*",
  "manager": "*",
  "online_manager": [
    "view_dashboard",
    "manage_certificates",
    "view_leads",
    "manage_leads",
    "export_leads",
    "view_subscribers",
    "manage_subscribers",
    "export_subscribers",
    "view_orders",
    "manage_orders",
    "manage_payments",
    "set_client_price",
    "approve_refunds",
    "view_financial",
    "manage_financial",
    "view_reports",
    "view_activity",
    "manage_sales_team",
    "view_staff",
    "view_courses",
    "manage_courses",
    "manage_lectures",
    "view_consultations",
    "manage_consultations",
    "manage_inbox",
    "manage_notifications",
    "bulk_whatsapp",
    "ask_ai"
  ],
  "daqqi_manager": [
    "branch_hr",
    "branch_books",
    "view_dashboard",
    "view_leads",
    "manage_leads",
    "export_leads",
    "view_subscribers",
    "manage_subscribers",
    "export_subscribers",
    "view_orders",
    "manage_orders",
    "manage_payments",
    "set_client_price",
    "approve_refunds",
    "manage_financial",
    "view_reports",
    "manage_sales_team",
    "view_staff",
    "manage_inbox",
    "manage_notifications",
    "manage_daqqi",
    "bulk_whatsapp",
    "manage_certificates"
  ],
  "sales_collection_manager": [
    "view_dashboard",
    "view_leads",
    "manage_leads",
    "export_leads",
    "view_subscribers",
    "manage_subscribers",
    "export_subscribers",
    "view_orders",
    "manage_orders",
    "manage_payments",
    "set_client_price",
    "approve_refunds",
    "view_financial",
    "manage_financial",
    "view_reports",
    "view_activity",
    "manage_sales_team",
    "view_staff",
    "manage_inbox",
    "manage_notifications",
    "bulk_whatsapp",
    "ask_ai"
  ],
  "sales": [
    "view_dashboard",
    "view_leads",
    "manage_leads",
    "export_leads",
    "bulk_whatsapp",
    "view_subscribers",
    "view_orders",
    "manage_payments",
    "view_consultations",
    "manage_inbox",
    "manage_notifications",
    "ask_ai"
  ],
  "collection": [
    "view_dashboard",
    "view_leads",
    "manage_leads",
    "view_subscribers",
    "manage_subscribers",
    "export_subscribers",
    "view_orders",
    "manage_orders",
    "manage_payments",
    "view_financial",
    "manage_financial",
    "view_reports",
    "manage_inbox",
    "manage_notifications",
    "bulk_whatsapp",
    "ask_ai"
  ],
  "support": [
    "view_dashboard",
    "view_subscribers",
    "manage_subscribers",
    "view_client_db",
    "view_orders",
    "manage_payments",
    "confirm_transfers",
    "manage_daqqi",
    "manage_inbox",
    "manage_certificates",
    "manage_lives",
    "view_consultations",
    "manage_consultations",
    "view_contacts",
    "manage_contacts",
    "bulk_whatsapp",
    "ask_ai"
  ],
  "reception_daqqi": [
    "view_dashboard",
    "manage_certificates",
    "manage_payments",
    "view_leads",
    "manage_leads",
    "view_subscribers",
    "manage_subscribers",
    "view_orders",
    "manage_orders",
    "manage_inbox",
    "manage_daqqi"
  ],
  "hr": [
    "view_dashboard",
    "manage_payments",
    "view_staff",
    "manage_staff",
    "view_hr",
    "manage_hr",
    "view_reports",
    "view_activity",
    "view_join_us",
    "manage_join_us",
    "view_contacts",
    "manage_contacts",
    "ask_ai"
  ],
  "marketing_manager": [
    "view_dashboard",
    "view_leads",
    "manage_channel_settings",
    "manage_automation",
    "manage_content",
    "manage_discounts",
    "view_reports",
    "manage_notifications",
    "ask_ai"
  ],
  "accountant": [
    "view_dashboard",
    "view_orders",
    "manage_orders",
    "manage_payments",
    "approve_refunds",
    "correct_payments",
    "view_financial",
    "manage_financial",
    "view_reports",
    "manage_inbox",
    "manage_notifications"
  ],
  "consultant": [
    "view_dashboard",
    "use_lecturer_portal",
    "view_consultations",
    "manage_consultations",
    "view_subscribers",
    "view_leads",
    "view_reports"
  ],
  "trainer": [
    "view_dashboard",
    "use_lecturer_portal",
    "view_consultations",
    "manage_consultations"
  ],
  "expert": [
    "view_dashboard",
    "use_lecturer_portal",
    "view_consultations",
    "view_reports"
  ],
  "instructor": [
    "view_dashboard",
    "use_lecturer_portal",
    "view_consultations",
    "manage_consultations"
  ],
  "other": [
    "view_dashboard",
    "manage_payments"
  ],
  "tagamoa_manager": [
    "branch_hr",
    "branch_books",
    "view_dashboard",
    "view_leads",
    "manage_leads",
    "export_leads",
    "view_subscribers",
    "manage_subscribers",
    "export_subscribers",
    "view_orders",
    "manage_orders",
    "manage_payments",
    "set_client_price",
    "approve_refunds",
    "manage_financial",
    "view_reports",
    "manage_sales_team",
    "view_staff",
    "manage_inbox",
    "manage_notifications",
    "manage_daqqi",
    "bulk_whatsapp",
    "manage_certificates"
  ],
  "reception_tagamoa": [
    "view_dashboard",
    "manage_certificates",
    "manage_payments",
    "view_leads",
    "manage_leads",
    "view_subscribers",
    "manage_subscribers",
    "view_orders",
    "manage_orders",
    "manage_inbox",
    "manage_daqqi"
  ],
  "sales_collection": [
    "view_dashboard",
    "view_leads",
    "manage_leads",
    "export_leads",
    "bulk_whatsapp",
    "view_subscribers",
    "view_orders",
    "manage_payments",
    "view_consultations",
    "manage_inbox",
    "manage_notifications",
    "ask_ai",
    "manage_subscribers",
    "export_subscribers",
    "manage_orders",
    "view_financial",
    "manage_financial",
    "view_reports"
  ]
};
export const ROLE_DATA_SCOPE_DATA: Record<string, string> = {
  "admin": "all",
  "manager": "all",
  "online_manager": "all",
  "sales_collection_manager": "all",
  "daqqi_manager": "branch:DAQQI",
  "reception_daqqi": "branch:DAQQI",
  "tagamoa_manager": "branch:TAGAMOA",
  "reception_tagamoa": "branch:TAGAMOA",
  "sales": "assigned_sales",
  "collection": "assigned_cs",
  "sales_collection": "assigned_both",
  "support": "all",
  "hr": "none",
  "accountant": "all",
  "marketing_manager": "all",
  "consultant": "assigned_sales",
  "expert": "none",
  "trainer": "none",
  "instructor": "none",
  "other": "none"
};
export const FULL_ACCESS_ROLES_DATA: readonly string[] = [
  "admin",
  "manager"
];
export const SCREEN_ACTIONS_DATA: Record<string, readonly string[]> = {
  "view_financial": [
    "manage_financial",
    "manage_payments",
    "confirm_transfers",
    "approve_refunds"
  ],
  "view_orders": [
    "manage_orders",
    "manage_payments",
    "confirm_transfers"
  ],
  "view_subscribers": [
    "manage_subscribers",
    "manage_payments",
    "delete_subscribers",
    "export_subscribers"
  ],
  "view_client_db": [
    "manage_subscribers"
  ],
  "view_leads": [
    "manage_leads",
    "delete_leads",
    "export_leads"
  ],
  "view_courses": [
    "manage_courses",
    "manage_lectures",
    "manage_bundles",
    "manage_lives"
  ],
  "view_consultations": [
    "manage_consultations"
  ],
  "view_contacts": [
    "manage_contacts"
  ],
  "view_hr": [
    "manage_hr"
  ],
  "view_staff": [
    "manage_staff"
  ],
  "view_settings": [
    "manage_settings"
  ],
  "view_security": [
    "manage_security"
  ],
  "view_community": [
    "manage_community"
  ],
  "view_join_us": [
    "manage_join_us"
  ]
};
export const CLIENT_DB_ROLES_DATA: readonly string[] = [
  "admin",
  "manager",
  "support"
];
export const LECTURER_ROLES_DATA: readonly string[] = [
  "instructor",
  "trainer",
  "consultant",
  "expert"
];
