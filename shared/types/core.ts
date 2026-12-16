// The data shapes the site and the panel both use, defined once. client/types.ts and admin/types.ts re-export them,
// so `import { Price } from '../types'` keeps working everywhere; a shape that only one app has stays in that app's types.ts.
export type Currency = 'EGP' | 'SAR' | 'USD';

export type MeetingProvider = 'zoom' | 'google_meet' | 'custom';

export type WeekDayKey = 'saturday' | 'sunday' | 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday';

export interface Price {
  EGP: number;
  SAR: number;
  USD: number;
}

export interface TherapistAvailabilitySlot {
  id: string;
  day: WeekDayKey;
  startTime: string;
  endTime: string;
  timezone: string;
  label?: string;
  meetingLink?: string;
  isActive: boolean;
}

export interface TherapistPortalCredentials {
  username: string;
  password: string;
  temporaryPassword?: boolean;
  lastLoginAt?: string;
}

export interface TherapistConsultationSettings {
  enabled: boolean;
  sessionDurationMinutes: number;
  sessionPrice: Price;
  meetingProvider: MeetingProvider;
  providerBaseUrl: string;
  autoCreateMeetingLink: boolean;
  intakeFormUrl?: string;
  bookingNotes?: string;
  /** Weekly hours: they repeat every week. */
  availableSlots: TherapistAvailabilitySlot[];
  /** Days ('YYYY-MM-DD') the lecturer is away — none of the weekly hours can be booked on them. */
  blockedDates?: string[];
  portal: TherapistPortalCredentials;
}

export interface CourseMaterial {
  id: string;
  title: string;
  url: string;           // Direct PDF URL (Firebase Storage or external)
  accessLevel: 'partial' | 'full';  // 'partial' = any subscriber, 'full' = full-access only
}

export interface Therapist {
  id: string;
  staffId?: string;
  name: string;
  specialty: string;
  image: string;
  experience: number;
  rating: number;
  price: Price;
  title?: string;
  bio?: string;
  /** The search title and description of the instructor's page; empty takes the name, job title and bio. */
  seoTitle?: string;
  seoDescription?: string;
  featured?: boolean;
  sortOrder?: number;
  showOnHome?: boolean;
  showOnAbout?: boolean;
  languages?: string[];
  focusAreas?: string[];
  qualifications?: string[];
  consultationSettings?: TherapistConsultationSettings;
}

export type BranchType = string;

export type InterestLevel = 'low' | 'medium' | 'high';

export type LeadType = 'course' | 'consultation' | 'general';

export type LeadStatus = 'new' | 'contacted' | 'interested' | 'not_interested' | 'no_answer' | 'closed' | 'converted' | 'lost'
  | 'interested_booking' | 'interested_followup' | 'postpone_month'
  | 'no_answer_wa' | 'no_answer_nowa' | 'wrong_number'
  | 'with_colleague' | 'not_interested_hidden' | 'other';

export type PaymentItemType = 'course' | 'certificate' | 'consultation' | 'book' | 'carneh' | 'other';

// A code from «تسعير الشهادات» (content extra_cert_pricing): the eight it
// started with, or one customer service added — 'social_solidarity', '016'.
export type ExtraCertificateType = string;

// ---------- Shared platform types ----------

export type AccessMode = 'preview' | 'full' | 'limited';

export interface CourseAccessSetting {
  mode: AccessMode;
  lectureLimit?: number;
}

export type DaqqiDayOfWeek = 'الأحد' | 'الاثنين' | 'الثلاثاء' | 'الأربعاء' | 'الخميس' | 'الجمعة' | 'السبت';

export type DaqqiTimeSlot = 'صباحاً' | 'ظهراً' | 'مساءً';

export interface ContactMessage {
  id: string;
  name: string;
  email?: string;
  phone: string;
  subject?: string;
  message: string;
  status: 'new' | 'read' | 'replied';
  createdAt: string;
  adminNote?: string;
}

export interface CourseChapterItem {
  id: string;
  courseId: string;
  title: string;
  order: number;
}

export interface TestimonialItem {
  id: number;
  name: string;
  role: string;
  text: string;
  image: string;
}

export interface CommunityComment {
  id: string;
  author: string;
  body: string;
  at: string;
}

export interface CommunityLibraryItem {
  id: string;
  title: string;
  description: string;
  fileType: string;
  fileSize: string;
  downloadUrl: string;
}

export interface CommunityVideoItem {
  id: string;
  title: string;
  duration: string;
  viewsLabel: string;
  thumbnail: string;
  videoUrl?: string;
  description?: string;
}

export interface ActivityLogItem {
  id: string;
  action: string;
  entity: string;
  label: string;
  at: string;
  actor?: string;       // email or uid of the user who performed the action
  actorName?: string;   // display name of actor
  section?: string;     // department/section label in Arabic
}

export interface UserSessionData {
  uid: string;
  token: string;
  loginAt: string;
  lastActiveAt: string;
  visitCount: number;
  email?: string;
  displayName?: string;
}

// ── Installment / Receivables types ─────────────────────────────────────────

export interface InstallmentEntry {
  id: string;
  amount: number;
  currency: Currency;
  dueDate: string;         // YYYY-MM-DD — target payment date
  paidAt?: string;         // ISO date when paid
  paidAmount?: number;     // actual paid (may differ from amount)
  note?: string;
}

// ── Payment Proofs — client-submitted transfer / instapay receipts ────────────

export type PaymentProofStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export type PaymentProofMethod = 'instapay' | 'bank_transfer' | 'vodafone_cash' | 'fawry' | 'other';

// ── Automation / Workflow types ──────────────────────────────────────────────

export type AutomationTrigger =
  // ── العملاء والمشتركون ──────────────────────────────
  | 'new_subscriber'           // عميل جديد يسجل
  | 'new_lead'                 // عميل محتمل جديد
  | 'lead_converted'           // عميل محتمل يتحول لمشترك
  | 'lead_status_changed'      // تغيير حالة العميل المحتمل
  | 'lead_score_threshold'     // ليد وصل لسكور معين
  | 'subscriber_paused'        // مشترك يصبح متوقف
  | 'subscriber_resumed'       // مشترك يستأنف الاشتراك
  | 'subscriber_upgraded'      // مشترك يترقى للباقة الأعلى
  | 'subscriber_birthday'      // عيد ميلاد مشترك
  | 'subscriber_inactive_x_days' // مشترك غير نشط X أيام
  | 'subscription_expiring_soon' // اشتراك على وشك الانتهاء
  | 'no_contact_x_days'        // عميل لم يتواصل معه منذ X أيام
  // ── المدفوعات والمالية ──────────────────────────────
  | 'new_payment'              // دفعة جديدة ناجحة
  | 'payment_failed'           // فشل عملية الدفع
  | 'payment_partial'          // دفع جزئي
  | 'refund_requested'         // طلب استرداد المبلغ
  | 'refund_approved'          // موافقة على الاسترداد
  // ── الكورسات والتعلم ──────────────────────────────
  | 'course_enrolled'          // تسجيل في كورس
  | 'subscriber_course_completed' // مشترك أنهى كورساً كاملاً
  | 'course_lecture_watched'   // مشاهدة محاضرة
  | 'course_progress_stalled'  // توقف التقدم في الكورس
  | 'course_exam_passed'       // نجاح في الامتحان
  | 'course_exam_failed'       // رسوب في الامتحان
  | 'certificate_requested'    // عميل يطلب شهادة
  // ── الاستشارات ──────────────────────────────────────
  | 'new_consultation'         // طلب استشارة جديد
  | 'consultation_confirmed'   // استشارة مؤكدة
  | 'consultation_cancelled'   // استشارة ملغاة
  | 'consultation_completed'   // استشارة مكتملة
  | 'consultation_no_show'     // عدم حضور الاستشارة
  | 'consultation_rescheduled' // إعادة جدولة الاستشارة
  // ── المجتمع ──────────────────────────────────────────
  | 'community_post_pending'   // منشور مجتمعي ينتظر المراجعة
  | 'community_comment'        // تعليق جديد في المجتمع
  | 'new_testimonial'          // تقييم أو شهادة جديدة
  // ── التواصل والانضمام ────────────────────────────────
  | 'new_join_request'         // طلب انضمام جديد
  | 'new_contact_message'      // رسالة تواصل جديدة
  // ── الدقي ────────────────────────────────────────────
  | 'new_daqqi_round'          // روند دقي جديد يُنشأ
  | 'daqqi_payment_due'        // موعد دفعة دقي
  | 'daqqi_subscriber_missed'  // مشترك دقي مفوَّت
  | 'daqqi_round_completed'    // روند دقي مكتمل
  // ── قنوات الرسائل ────────────────────────────────────
  | 'whatsapp_message_received'    // رسالة واتساب واردة جديدة
  | 'messenger_message_received'   // رسالة ماسنجر واردة جديدة
  | 'instagram_dm_received'        // رسالة إنستجرام واردة جديدة
  | 'webchat_message_received'     // رسالة شات الموقع واردة جديدة
  // ── AI Agent ─────────────────────────────────────────
  | 'ai_agent_responded'           // AI agent رد تلقائياً
  | 'ai_agent_escalated'           // AI agent طلب تدخل بشري
  | 'ai_agent_no_response'         // AI agent لم يتمكن من الرد
  // ── المحادثات ────────────────────────────────────────
  | 'conversation_unassigned'      // محادثة بدون موظف مسؤول
  | 'conversation_idle_x_hours'    // محادثة خاملة X ساعات
  | 'conversation_closed'          // محادثة مغلقة
  | 'conversation_reopened';
       // محادثة أُعيد فتحها

export type AutomationAction =
  // ── الإشعارات والتواصل ───────────────────────────────
  | 'notify_admin'             // إشعار للمسؤول في لوحة التحكم
  | 'send_whatsapp'            // إرسال رسالة واتساب للعميل
  | 'send_messenger'           // إرسال رسالة ماسنجر للعميل
  | 'send_instagram_dm'        // إرسال رسالة إنستجرام للعميل
  | 'send_webchat_message'     // إرسال رسالة في شات الموقع
  | 'send_email'               // إرسال بريد إلكتروني
  | 'send_notification'        // إرسال إشعار مباشر للعميل
  | 'send_template_message'    // إرسال رسالة من قالب جاهز
  | 'send_to_all_channels'     // إرسال لكل القنوات دفعة واحدة
  // ── إدارة العميل ────────────────────────────────────
  | 'add_note'                 // إضافة ملاحظة للعميل تلقائياً
  | 'update_lead_status'       // تحديث حالة العميل المحتمل
  | 'add_followup_reminder'    // إضافة تذكير للمتابعة
  | 'enroll_course'            // تسجيل العميل في كورس
  | 'assign_staff'             // تعيين موظف للعميل
  | 'create_lead'              // إنشاء ليد جديد تلقائياً
  | 'pause_subscriber'         // إيقاف اشتراك مؤقتاً
  | 'resume_subscriber'        // استئناف الاشتراك
  // ── إدارة المحادثات ─────────────────────────────────
  | 'tag_conversation'         // وضع تاج على المحادثة
  | 'assign_conversation'      // تعيين المحادثة لموظف
  | 'close_conversation'       // إغلاق المحادثة
  | 'reopen_conversation'      // إعادة فتح المحادثة
  | 'escalate_to_human'        // تحويل للرد البشري
  | 'ai_auto_reply'            // رد AI تلقائي
  // ── الإجراءات الأخرى ────────────────────────────────
  | 'cancel_consultation'      // إلغاء الاستشارة تلقائياً
  | 'generate_certificate'     // إصدار شهادة تلقائياً
  | 'issue_refund';
            // إصدار استرداد

export interface AutomationCondition {
  field: string;
  operator: 'equals' | 'contains' | 'greater_than' | 'less_than' | 'is_empty' | 'is_not_empty';
  value: string;
}

export interface AutomationWorkflow {
  id: string;
  name: string;
  description?: string;
  trigger: AutomationTrigger;
  conditions?: AutomationCondition[];
  action: AutomationAction;
  actionConfig: Record<string, string>; // e.g. { message, template, staffId, courseId, days }
  enabled: boolean;
  createdAt: string;
  lastTriggeredAt?: string;
  triggerCount?: number;
}

// ── AI Agent types ────────────────────────────────────────────────────────────

export type AiProvider = 'gemini' | 'openai' | 'claude';

export interface AiKnowledgeEntry {
  id: string;
  type: 'faq' | 'document' | 'context';
  title: string;
  content: string;
  createdAt: string;
}

// ── Messaging Channels types ──────────────────────────────────────────────────

export type MessagingChannel = 'whatsapp' | 'messenger' | 'instagram' | 'webchat';

export interface WebChatConfig {
  enabled: boolean;
  widgetTitle: string;
  widgetSubtitle: string;
  widgetColor: string;
  primaryColor: string;
  widgetPosition: 'bottom-right' | 'bottom-left';
  welcomeMessage: string;
  awayMessage: string;
  agentName: string;
  agentAvatar: string;
  aiEnabled: boolean;
  aiReplyMode: 'always' | 'away_only' | 'disabled';
  showOnPages: string[];
}

// ── Unified Inbox types ───────────────────────────────────────────────────────

export interface InboxMessage {
  id: string;
  conversationId: string;
  channel: MessagingChannel;
  direction: 'inbound' | 'outbound';
  senderName: string;
  senderId: string;
  content: string;
  messageType: 'text' | 'image' | 'audio' | 'document' | 'template';
  timestamp: string;
  status: 'sent' | 'delivered' | 'read' | 'failed';
  isFromAgent: boolean;
  staffId?: string;
}

export interface InboxConversation {
  id: string;
  channel: MessagingChannel;
  contactName: string;
  contactId: string;
  contactAvatar?: string;
  lastMessage: string;
  lastMessageAt: string;
  unreadCount: number;
  status: 'open' | 'pending' | 'resolved' | 'spam';
  assignedToStaffId?: string;
  assignedToStaffName?: string;
  tags: string[];
  messages: InboxMessage[];
  linkedLeadId?: string;
  linkedSubscriberId?: string;
  createdAt: string;
}

// ── Facebook Lead Ads Integration ─────────────────────────────────────────────

export interface FacebookLeadFormEntry {
  formId: string;
  formName: string;
  enabled: boolean;
  lastLeadCount?: number;
  courseId?: string;
  branch?: BranchType;
}

export interface FacebookLeadAdsConfig {
  enabled: boolean;
  pageId: string;
  pageAccessToken: string;
  appId?: string;
  webhookVerifyToken: string;
  adForms: FacebookLeadFormEntry[];
  defaultLeadType: LeadType;
  defaultStatus: LeadStatus;
  defaultInterestedCourseId?: string;
  defaultBranch?: BranchType;
  defaultAssignedSalesId?: string;
  autoSyncEnabled: boolean;    // not used server-side, just a flag
  lastSyncAt?: string;
  totalImported?: number;
  updatedAt: string;
}

// ── Quiz System ────────────────────────────────────────────────────────────────

export interface QuizQuestion {
  id: string;
  question: string;
  options: [string, string, string, string]; // exactly 4 options
  correctIndex: 0 | 1 | 2 | 3;
  explanation?: string;
}

export interface CourseQuiz {
  id: string;
  courseId: string;
  title: string;
  questions: QuizQuestion[];
  passingScore: number; // percentage 0-100
  requiredForCompletion?: boolean;
  createdAt: string;
  updatedAt: string;
  generatedByAI: boolean;
  sourceMaterial?: string;
}

export interface QuizAttempt {
  id: string;
  subscriberId: string;
  courseId: string;
  quizId: string;
  answers: number[]; // selected option index per question
  score: number; // percentage 0-100
  passed: boolean;
  takenAt: string;
}

export interface LiveStream {
  id: string;
  title: string;
  instructorId?: string;
  instructorName: string;
  scheduledAt: string; // ISO datetime
  durationMinutes?: number;
  streamUrl: string;
  platform?: 'zoom' | 'youtube' | 'meet' | 'other';
  visibility: 'all_subscribers' | 'course_subscribers' | 'community_all' | 'community_and_subscribers';
  targetCourseIds: string[]; // empty means all courses
  status: 'upcoming' | 'live' | 'ended';
  recordingUrl?: string;
  description?: string;
  createdAt: string;
}
