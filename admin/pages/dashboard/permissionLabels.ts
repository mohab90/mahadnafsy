import type { StaffPermission } from '../../types';
import { FINE_LABELS } from '../../constants/finePermissions';

export const PERMISSION_LABELS: Record<StaffPermission, string> = {
  ...FINE_LABELS,
  // Dashboard overview
  view_dashboard: 'عرض اللوحة الرئيسية',
  // Leads
  view_leads: 'عرض العملاء المحتملين (قراءة فقط)',
  manage_leads: 'إدارة العملاء المحتملين (تعديل)',
  delete_leads: 'حذف العملاء المحتملين',
  export_leads: 'تصدير بيانات العملاء المحتملين',
  // Subscribers
  view_subscribers: 'عرض عملاء الأونلاين (قراءة فقط)',
  manage_subscribers: 'إدارة عملاء الأونلاين (تعديل)',
  delete_subscribers: 'حذف عملاء الأونلاين',
  export_subscribers: 'تصدير بيانات عملاء الأونلاين',
  // Courses & catalog
  view_courses: 'عرض الكورسات (قراءة فقط)',
  manage_courses: 'إدارة الكورسات والمحتوى',
  manage_lectures: 'إدارة المحاضرات',
  manage_instructors: 'إدارة المحاضرين والخبراء',
  manage_bundles: 'إدارة الباقات / المسارات',
  manage_testimonials: 'إدارة آراء العملاء',
  manage_discounts: 'إدارة الخصومات والكوبونات',
  // Consultations
  view_consultations: 'عرض الاستشارات (قراءة فقط)',
  manage_consultations: 'إدارة الاستشارات',
  use_lecturer_portal: 'بوابة المحاضر',
  // Community
  view_community: 'عرض المجتمع (قراءة فقط)',
  manage_community: 'إدارة المجتمع',
  // Content & website
  manage_content: 'تعديل محتوى الموقع',
  // Staff
  view_staff: 'عرض الموظفين (قراءة فقط)',
  manage_staff: 'إدارة الموظفين والصلاحيات',
  view_hr: 'عرض الموارد البشرية',
  manage_hr: 'إدارة الموارد البشرية',
  view_perf_sales: 'أداء فريق المبيعات فقط (بدون تفاصيل القسم)',
  view_perf_online: 'أداء فريق الأونلاين فقط (بدون تفاصيل القسم)',
  view_perf_daqqi: 'أداء فريق الدقي فقط (بدون تفاصيل القسم)',
  view_perf_cx: 'أداء فريق خدمة العملاء فقط (بدون تفاصيل القسم)',
  branch_hr: 'الموارد البشرية لموظفين فرعه بس (مدير الفرع)',
  branch_books: 'حسابات فرعه: خزنة الفرع والفيزا وملخص الشهر (مدير الفرع)',
  // Orders & payments
  view_orders: 'عرض الطلبات والمدفوعات',
  manage_orders: 'إدارة الطلبات والمدفوعات',
  manage_payments: 'تسجيل وتعديل المدفوعات',
  set_client_price: 'تحديد سعر مختلف للعميل في الحجز',
  confirm_transfers: 'تأكيد التحويلات (تسجيل تحويل وربطه بالدفعة)',
  approve_refunds: 'اعتماد أو رفض الاستردادات',
  correct_payments: 'تصحيح الدفعات (تعديل مبلغ الدفعة أو الكورس أو الطريقة)',
  view_financial: 'عرض النظام المحاسبي',
  manage_financial: 'إدارة النظام المحاسبي (تعديل)',
  // Reports
  view_reports: 'عرض التقارير والإحصائيات',
  manage_certificates: 'الشهادات (الأسعار والطلبات)',
  manage_lives: 'اللايفات (إضافة وتعديل وإلغاء وإشعار العملاء)',
  manage_sales_team: 'إدارة فريق المبيعات (التارجت والعروض)',
  // Messaging & inbox
  use_team_inbox: 'صندوق الرسائل (واتساب الشركة وماسنجر)',
  manage_inbox: 'إدارة مشاكل العملاء والتذاكر والاستردادات',
  manage_notifications: 'إدارة الإشعارات',
  manage_channel_settings: 'إعدادات قنوات التواصل',
  bulk_whatsapp: 'إرسال واتساب جماعي',
  // Communication records
  view_join_us: 'عرض طلبات الانضمام',
  manage_join_us: 'إدارة طلبات الانضمام',
  view_contacts: 'عرض رسائل التواصل',
  manage_contacts: 'إدارة رسائل التواصل',
  // Operations
  view_activity: 'عرض سجل النشاط',
  view_presence: 'عرض مين فاتح السيستم دلوقتي',
  manage_daqqi: 'إدارة جدول كورسات الدقي',
  manage_automation: 'إدارة الأتوميشن والوركفلو',
  view_security: 'عرض الأمن والمراقبة',
  manage_security: 'إدارة الأمن والمراقبة',
  view_settings: 'عرض إعدادات النظام',
  manage_settings: 'إدارة إعدادات النظام',
  view_management: 'لوحة الإدارة (النظرة العامة على المعهد)',
  // Client database
  view_client_db: 'عرض قاعدة العملاء الموحدة',
  // AI
  ask_ai: 'استخدام المساعد الذكي (AI)',
  manage_ai_settings: 'إعدادات الذكاء الاصطناعي',
};
