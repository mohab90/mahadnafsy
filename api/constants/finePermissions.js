'use strict';
/**
 * The fine permissions (19 Dec 2026, the owner: «محتاجه يكون فيه تفاصيل اكتر وبنود اكتر واقدر احدد ادق … عاوز اخلي الصلاحيات عددها الضعف واقدر اتحكم اكتر
 * وتبقي كل صلاحيه فعاله فعلا»).
 *
 * A broad key («إدارة الموارد البشرية») opened sixty server operations at once. Each fine key here is one part of a broad key (its `parent`), and the routes of that
 * part ask for the FINE key. This table is the one place a fine key is written: its parent, its Arabic label and what it allows; the admin panel reads a generated copy
 * (tools/gen-permission-model.mjs).
 *
 * How a list is read (expandGrid): a list that holds a parent holds its fine keys too, unless it says `no:<key>`. So every grid, role default and role override saved
 * before today keeps exactly what it had, with no data migration; the permission screen writes `no:<key>` for each part the owner unticks under a ticked parent. A fine
 * key can also be given alone, without its parent.
 *
 * `needs` is the key whose screen the part is worked from: the permission screen ticks it along, so a ticked part is never without its door.
 */

const DENY = 'no:';

// [key, label, what it allows]
const under = (parent, needs, rows) => rows.map(([key, label, does]) => ({ key, parent, needs, label, does }));

const FINE_PERMISSIONS = Object.freeze([
  ...under('manage_hr', 'view_hr', [
    ['view_salaries', 'مشاهدة المرتبات والمكافآت', 'قراءة مرتبات الموظفين ومسيرات الشهر والمكافآت والعمولات ومستحقات المحاضرين.'],
    ['manage_payroll', 'حساب مسير المرتبات', 'حساب مرتبات الشهر وإعادة حسابها وتعديل بنودها وهياكل الراتب.'],
    ['manage_attendance', 'تسجيل الحضور ورفع البصمة', 'تسجيل يوم حضور أو غياب بالإيد، ورفع شيت جهاز البصمة، وتشغيل الغياب التلقائي.'],
    ['manage_hr_policies', 'سياسة الحضور والإجازات الرسمية', 'تعديل مواعيد العمل والخصومات وإضافة ومسح الإجازات الرسمية.'],
    ['manage_leaves', 'الموافقة على الإجازات والأذونات', 'تسجيل إجازة أو إذن لموظف، والموافقة عليها أو رفضها وتغيير نوعها.'],
    ['manage_leave_balances', 'أرصدة الإجازات وبدل الرصيد', 'تعديل الرصيد المستخدم من الإجازات وصرف بدل الرصيد المتبقي.'],
    ['manage_advances', 'السلف: تسجيل وموافقة', 'تسجيل سلفة لموظف والموافقة عليها أو رفضها. صرف الفلوس نفسه صلاحية تانية.'],
    ['manage_bonuses', 'المكافآت والخصومات', 'تسجيل مكافأة أو خصم لموظف واعتمادها أو إلغاؤها واعتماد مكافآت الشهر.'],
    ['manage_instructor_pay', 'مستحقات المحاضرين وأسعارهم', 'تحديد سعر المحاضر وتسجيل مستحقاته واعتمادها أو رفضها.'],
    ['manage_appraisals', 'تقييمات الموظفين', 'كتابة تقييم موظف وتعديله واعتماده.'],
    ['manage_disciplinary', 'الجزاءات والإنذارات', 'تسجيل إنذار أو جزاء لموظف وتعديله ومسحه.'],
    ['manage_hr_documents', 'رفع ومسح مستندات الموظفين', 'إضافة عقد أو مستند لملف الموظف ومسحه.'],
    ['manage_recruitment', 'التوظيف والانترفيوهات', 'إضافة وظيفة مطلوبة ومتقدمين، ونقل المتقدم بين المراحل، وتقييم الانترفيو والتواصل معاه.'],
    ['hire_staff', 'تعيين متقدم موظف', 'تحويل المتقدم المقبول لموظف على السيستم.'],
    ['manage_onboarding', 'خطوات استلام الموظف الجديد', 'تجهيز قوائم خطوات الموظف الجديد ومتابعتها.'],
    ['manage_offboarding', 'إنهاء الخدمة والاستقالات', 'تسجيل إنهاء خدمة موظف ومتابعته والرد على الاستقالات.'],
    ['edit_staff_file', 'تعديل ملف الموظف الأساسي', 'تعديل بيانات الموظف ورقم البصمة والقسم. الراتب نفسه صلاحية تانية.'],
    ['message_staff', 'مراسلة الموظفين', 'إرسال رسالة لموظف أو لفريق كامل من نظام الموارد البشرية.'],
  ]),
  ...under('view_hr', 'view_hr', [
    ['view_staff_documents', 'مشاهدة مستندات الموظفين', 'فتح عقود ومستندات الموظفين وتحميلها.'],
    ['view_staff_activity', 'مشاهدة نشاط الموظف', 'قراءة سجل اللي عمله الموظف على السيستم من ملفه.'],
  ]),
  ...under('manage_financial', 'view_financial', [
    ['manage_expenses', 'تسجيل وتعديل المصروفات', 'إضافة مصروف وتعديله ومسحه وربط المصروفات اللي من غير خزنة.'],
    ['withdraw_from_boxes', 'السحب من الخزائن', 'تسجيل سحب من خزنة وإلغاؤه.'],
    ['manage_boxes', 'ضبط الخزائن ودمجها', 'تصفير خزنة أو تصحيح رصيدها أو دمجها أو مسحها.'],
    ['import_transfers', 'استيراد ومسح التحويلات الواردة', 'استيراد كشف التحويلات ودمج حساباتها ومسح تحويل.'],
    ['manage_journal', 'القيود وشجرة الحسابات', 'كتابة قيد يومية وتعديل شجرة الحسابات.'],
    ['close_periods', 'إقفال الفترات المحاسبية', 'فتح فترة محاسبية وطلب إقفالها وإقفالها.'],
    ['manage_vendors', 'الموردين والفواتير المستحقة', 'إضافة مورد وتسجيل فاتورته واعتمادها وسدادها.'],
    ['reconcile_accounts', 'مطابقة البنك وباي موب', 'مطابقة كشف البنك وتسويات باي موب وإعادة العمليات المتعطلة.'],
    ['manage_budgets', 'الميزانية والتوقعات', 'تحديد ميزانية الشهر وافتراضات التوقعات المالية.'],
    ['create_payment_links', 'إنشاء لينكات دفع', 'عمل لينك دفع أونلاين لعميل.'],
    ['manage_installments', 'خطط الأقساط', 'عمل خطة تقسيط للعميل وتعديل أقساطها وتسجيل سداد قسط ومسحها.'],
    ['pay_salaries', 'اعتماد وصرف المرتبات والسلف', 'اعتماد مسير الشهر وصرف المرتبات والسلف من الخزنة وإلغاء الصرف.'],
    ['set_staff_pay', 'تحديد الراتب ونظام المكافأة', 'تعديل راتب الموظف ونظام مكافأته وخطة المكافآت والعمولات.'],
    ['set_site_prices', 'أسعار الموقع وأسعار الصرف', 'تعديل أسعار المصريين على الموقع وتحديث سعر الصرف.'],
  ]),
  ...under('view_financial', 'view_financial', [
    ['view_boxes', 'مشاهدة الخزائن وأرصدتها', 'قراءة أرصدة الخزائن وكشف حساب كل خزنة والسحوبات.'],
    ['view_expenses', 'مشاهدة المصروفات', 'قراءة المصروفات المسجلة وتفاصيلها.'],
    ['view_profit_reports', 'الأرباح والقوائم المالية', 'قراءة الأرباح والخسائر والميزانية العمومية والتدفق النقدي والتقرير الشهري.'],
    ['view_receivables', 'المديونيات والأقساط المستحقة', 'قراءة الأرصدة المستحقة والأقساط المتأخرة وتقرير التقادم.'],
    ['view_team_dues', 'عمولات الفريق وسلفهم', 'قراءة عمولات المبيعات وسلف الموظفين وحسابات المحاضرين من شاشة الحسابات.'],
    ['export_financials', 'تصدير ملفات الحسابات', 'تحميل المدفوعات والمصروفات في ملف.'],
  ]),
  ...under('manage_leads', 'view_leads', [
    ['assign_leads', 'توزيع ونقل الداتا على الموظفين', 'توزيع الليدات على السيلز والتحصيل ونقلها من موظف لموظف.'],
    ['import_leads', 'استيراد الداتا والشيتات', 'ربط شيتات جوجل ومزامنتها واستيراد داتا الدقي.'],
    ['archive_leads', 'أرشفة وإخفاء الليدات', 'نقل الليدات للأرشيف وإخفاؤها وإظهارها.'],
    ['merge_leads', 'دمج الليدات المكررة', 'دمج الليدات والمصادر المكررة وفك الدمج.'],
    ['convert_leads', 'تحويل ليد لعميل', 'تحويل الليد لعميل مسجل.'],
    ['manage_pipeline', 'مراحل البيع وبيانات الحملة', 'تعديل مراحل البيع ومصدر الحملة المسجل على الليد.'],
    ['manage_sequences', 'سلاسل المتابعة', 'عمل سلسلة متابعة وتعديلها ومسحها وإدخال الليدات فيها.'],
    ['manage_quotes', 'عروض الأسعار', 'عمل عرض سعر لعميل محتمل ومتابعته وتحويله.'],
    ['manage_registrations', 'تسجيلات الموقع: تحويل ومسح', 'تحويل تسجيل الموقع لعميل أو ليد وربطه ومسحه.'],
  ]),
  ...under('view_leads', 'view_leads', [
    ['view_registrations', 'مشاهدة تسجيلات الموقع', 'قراءة اللي سجلوا على الموقع ولسه ما اتحولوش.'],
    ['view_sales_schedule', 'جدول الدقي للمبيعات', 'قراءة مواعيد وأماكن روندات الدقي من غير بيانات عملاء.'],
    ['view_lead_reports', 'أداء السيلز وتقييم الليدات', 'قراءة إيراد كل سيلز وتقارير الفريق اليومية وتقييم الليدات.'],
  ]),
  ...under('manage_subscribers', 'view_subscribers', [
    ['assign_collection', 'توزيع العملاء على التحصيل', 'تحديد مسئول التحصيل لعميل أو لمجموعة وتعديل نظام التوزيع.'],
    ['import_clients', 'استيراد العملاء من شيت', 'استيراد عملاء الأونلاين والداتا القديمة ومزامنة شيتات التحصيل.'],
    ['grant_course_access', 'فتح وقفل الكورسات للعميل', 'تحديد اللي العميل يشوفه من الكورس.'],
    ['manage_client_devices', 'أجهزة العميل', 'قراءة الأجهزة اللي العميل داخل منها ومسحها.'],
    ['convert_to_lead', 'إرجاع عميل لليدات', 'تحويل عميل مسجل لعميل محتمل تاني.'],
  ]),
  ...under('view_subscribers', 'view_subscribers', [
    ['view_client_history', 'تاريخ العميل ورسايله', 'قراءة اللي حصل مع العميل خطوة بخطوة والرسائل اللي اتبعتت له.'],
  ]),
  ...under('manage_certificates', 'manage_certificates', [
    ['ship_certificates', 'شحن الشهادات', 'تجهيز دفعات الشحن والبوالص ومتابعة المتشحن.'],
    ['issue_certificates', 'إصدار شهادات المعهد', 'إضافة شهادة معهد وتعديلها وتغيير حالتها وتصميمها.'],
    ['manage_warehouse_certificates', 'شهادات المخزن', 'متابعة الشهادات الموجودة في المخزن وربطها بالعملاء.'],
    ['set_certificate_prices', 'تعديل أسعار الشهادات', 'تغيير سعر كل نوع شهادة.'],
    ['manage_extra_requests', 'طلبات الكتب والكارنيهات', 'متابعة طلبات الكتب والكارنيهات ورصيد الكتب.'],
    ['remove_certificate_requests', 'مسح طلب شهادة', 'مسح طلب شهادة اتسجل غلط.'],
  ]),
  ...under('manage_courses', 'view_courses', [
    ['manage_quizzes', 'اختبارات الكورسات', 'إضافة اختبار لكورس وتعديله ومسحه.'],
    ['manage_cohorts', 'مجموعات الكورسات وشروطها', 'عمل مجموعة لكورس وإضافة عملاء لها وشروط دخول الكورس.'],
    ['manage_waitlist', 'انتظار الكورسات والأماكن', 'متابعة قوائم الانتظار وتحديد عدد الأماكن.'],
    ['manage_completions', 'إتمام الكورسات', 'تسجيل إن العميل خلّص الكورس وإلغاء ده وإعادة إصداره.'],
    ['set_course_prices', 'تعديل أسعار الكورسات', 'تغيير سعر كورس أو مسار لكل فرع ودولة.'],
    ['manage_course_files', 'ملفات الكورس', 'رفع ملفات الكورس ومسحها.'],
  ]),
  ...under('manage_lectures', 'manage_lectures', [
    ['upload_videos', 'رفع فيديوهات المحاضرات', 'رفع فيديو محاضرة على الخادم.'],
  ]),
  ...under('manage_daqqi', 'manage_daqqi', [
    ['manage_rounds', 'إنشاء وتعديل الروندات', 'عمل روند وتعديله وإضافة عميل له أو نقله أو شيله.'],
    ['take_attendance', 'تسجيل حضور العملاء', 'تسجيل حضور وغياب عملاء الروند.'],
    ['manage_classrooms', 'القاعات وحجزها', 'إضافة قاعة وحجزها.'],
    ['manage_inventory', 'مخزون الفرع', 'قراءة مخزون الفرع وإضافة صنف وتسجيل الوارد والمنصرف.'],
    ['view_branch_clients', 'مشاهدة عملاء الفرع', 'فتح قائمة عملاء الدقي أو التجمع.'],
    ['view_branch_reports', 'تقارير الفرع والتحصيل المتأخر', 'قراءة تقارير الفرع الأسبوعية واليومية والمتأخرات.'],
    ['view_attendance_reports', 'تقارير حضور العملاء', 'قراءة تقرير الحضور وتحميله.'],
    ['view_client_ratings', 'مشاهدة تقييمات العملاء', 'قراءة تقييمات العملاء واللي معرضين يسيبونا.'],
    ['add_client_ratings', 'تسجيل تقييم عميل', 'إضافة تقييم لعميل من الروند.'],
  ]),
  ...under('manage_inbox', 'manage_inbox', [
    ['reply_tickets', 'الرد على التذاكر وتغيير حالتها', 'الرد على مشكلة عميل والتواصل معاه وقفلها.'],
    ['assign_tickets', 'توزيع وتصعيد التذاكر', 'تحويل التذكرة لموظف أو قسم وتغيير أولويتها وربطها بعميل.'],
    ['request_refunds', 'تحويل مشكلة لطلب استرداد', 'عمل طلب استرداد من تذكرة. الموافقة عليه للإدارة.'],
    ['manage_faq', 'تعديل الأسئلة الشائعة', 'إضافة سؤال وإجابة وتعديلهم ومسحهم.'],
    ['manage_canned_responses', 'الردود الجاهزة', 'إضافة رد جاهز وتعديله ومسحه.'],
  ]),
  ...under('manage_settings', 'manage_settings', [
    ['edit_system_config', 'تعديل بيانات المعهد والقوائم', 'تعديل إعدادات المعهد واللوجو والقوائم زي طرق الدفع والمصادر.'],
    ['manage_message_channels', 'ربط أرقام الواتساب والقنوات', 'إضافة رقم أو قناة رسائل وتعديلها ومسحها.'],
    ['manage_wa_campaigns', 'حملات الواتساب وقوالبها', 'عمل حملة واتساب وإرسالها وإلغاؤها وإدارة القوالب.'],
    ['manage_webhooks', 'الربط مع أنظمة خارجية', 'إضافة ربط خارجي وتجربته وإعادة الأحداث اللي فشلت.'],
  ]),
  ...under('manage_channel_settings', 'manage_channel_settings', [
    ['publish_posts', 'نشر وجدولة البوستات', 'كتابة بوست فيسبوك أو إنستجرام وجدولته وإلغاؤه.'],
    ['manage_inbox_bot', 'بوت الرد على العملاء', 'تعديل ردود البوت ومعلوماته وتجربته.'],
    ['manage_page_audience', 'جمهور الصفحة', 'قراءة جمهور صفحة فيسبوك واستيراده ومراسلته.'],
  ]),
  ...under('manage_community', 'view_community', [
    ['manage_community_quizzes', 'اختبارات المجتمع التفاعلية', 'عمل اختبار تفاعلي بلينك خاص وتعديله ومسحه.'],
    ['manage_community_events', 'فعاليات المجتمع', 'إضافة فعالية وتعديلها ومسحها.'],
    ['manage_community_library', 'مكتبة وفيديوهات المجتمع', 'إضافة كتاب أو فيديو للمجتمع ومسحه.'],
  ]),
  ...under('manage_consultations', 'view_consultations', [
    ['write_session_notes', 'كتابة ملاحظات الجلسة', 'كتابة وتعديل ملاحظات جلسة العميل.'],
    ['remove_consultations', 'مسح استشارة', 'مسح حجز استشارة.'],
  ]),
  ...under('manage_sales_team', 'manage_sales_team', [
    ['set_sales_targets', 'تحديد تارجت المبيعات', 'كتابة تارجت كل موظف في الشهر.'],
    ['manage_sales_offers', 'عروض المبيعات', 'إضافة عرض للفريق ومسحه.'],
  ]),
  ...under('manage_staff', 'view_staff', [
    ['create_staff_logins', 'إنشاء حساب دخول لموظف', 'عمل إيميل وكلمة مرور لموظف يدخل بيهم.'],
    ['send_announcements', 'رسالة لكل الموظفين', 'كتابة رسالة تظهر لكل الموظفين ومسحها.'],
  ]),
  ...under('manage_join_us', 'view_join_us', [
    ['remove_join_us', 'مسح طلب انضمام', 'مسح طلب انضمام. المسح كمان محتاج يكون الحساب في «صلاحيات الحذف».'],
  ]),
  ...under('manage_content', 'manage_content', [
    ['edit_home_page', 'الصفحة الرئيسية والعرض', 'تعديل كل كلام وأقسام الصفحة الرئيسية وعرضها.'],
    ['edit_site_pages', 'صفحات المعهد والتواصل', 'تعديل صفحات عن المعهد والتواصل والانضمام والمحاضرين والمجتمع والاستشارات.'],
    ['edit_course_pages', 'صفحات الكورسات والمسارات', 'تعديل كلام صفحات الكورسات والمسارات وتفاصيلها.'],
    ['edit_policies', 'الشروط والسياسات', 'تعديل سياسة الخصوصية والشروط والأحكام.'],
    ['edit_site_design', 'تصميم الموقع والفوتر والمعرض', 'تعديل شكل الموقع والفوتر وصور المعهد.'],
    ['edit_seo', 'الظهور في جوجل', 'تعديل عنوان ووصف كل صفحة في جوجل.'],
  ]),
  ...under('manage_payments', 'view_subscribers', [
    ['send_payment_reminders', 'تذكير العميل بالدفع', 'إرسال رسالة تذكير بالمبلغ المستحق.'],
  ]),
  ...under('manage_automation', 'manage_automation', [
    ['run_automations', 'تشغيل الأتمتة دلوقتي', 'تشغيل خطوات الأتمتة بالإيد من غير انتظار ميعادها.'],
  ]),
  ...under('view_security', 'view_security', [
    ['export_audit_log', 'تصدير سجل الأمان', 'تحميل سجل الأمان في ملف.'],
  ]),
].map(Object.freeze));

const PARENT_OF = Object.freeze(Object.fromEntries(FINE_PERMISSIONS.map(fine => [fine.key, fine.parent])));
const PARTS_OF = {};
for (const fine of FINE_PERMISSIONS) (PARTS_OF[fine.parent] = PARTS_OF[fine.parent] || []).push(fine.key);
Object.freeze(PARTS_OF);

/** `no:<fine key>` — a part the owner took off a broad key. */
const isDenial = entry => typeof entry === 'string' && entry.startsWith(DENY);
const isKnownDenial = entry => isDenial(entry) && Boolean(PARENT_OF[entry.slice(DENY.length)]);

/** The list with the parts of every broad key it holds, less the ones it denies. The denials stay in the answer, so expanding it again changes nothing. */
function expandGrid(list) {
  if (!Array.isArray(list)) return list;
  const denied = new Set(list.filter(isDenial).map(entry => entry.slice(DENY.length)));
  const out = new Set(list);
  for (const key of list) for (const part of PARTS_OF[key] || []) out.add(part);
  for (const key of denied) out.delete(key);
  return [...out];
}

/** Keys with all their parts: a rule written for a broad key (the two-step sign-in, the permissions review) covers its parts. */
const withParts = keys => [...new Set([...keys].flatMap(key => [key, ...(PARTS_OF[key] || [])]))];

module.exports = { DENY, FINE_PERMISSIONS, PARENT_OF, PARTS_OF, expandGrid, isDenial, isKnownDenial, withParts };
