// The shapes this app shares with the panel live in shared/types/core.ts; they are re-exported here so every existing import keeps working.
export type {
  Currency,
  MeetingProvider,
  WeekDayKey,
  Price,
  TherapistAvailabilitySlot,
  TherapistPortalCredentials,
  TherapistConsultationSettings,
  CourseMaterial,
  Therapist,
  BranchType,
  InterestLevel,
  LeadType,
  LeadStatus,
  PaymentItemType,
  ExtraCertificateType,
  AccessMode,
  CourseAccessSetting,
  DaqqiDayOfWeek,
  DaqqiTimeSlot,
  ContactMessage,
  CourseChapterItem,
  TestimonialItem,
  CommunityComment,
  CommunityLibraryItem,
  CommunityVideoItem,
  ActivityLogItem,
  UserSessionData,
  InstallmentEntry,
  PaymentProofStatus,
  PaymentProofMethod,
  AutomationTrigger,
  AutomationAction,
  AutomationCondition,
  AutomationWorkflow,
  AiProvider,
  AiKnowledgeEntry,
  MessagingChannel,
  WebChatConfig,
  InboxMessage,
  InboxConversation,
  FacebookLeadFormEntry,
  FacebookLeadAdsConfig,
  QuizQuestion,
  CourseQuiz,
  QuizAttempt,
  LiveStream,
} from '../shared/types/core';
import type {
  Currency,
  MeetingProvider,
  Price,
  CourseMaterial,
  BranchType,
  InterestLevel,
  LeadType,
  LeadStatus,
  PaymentItemType,
  ExtraCertificateType,
  CourseAccessSetting,
  DaqqiDayOfWeek,
  DaqqiTimeSlot,
  CommunityComment,
  InstallmentEntry,
  PaymentProofStatus,
  PaymentProofMethod,
  AiProvider,
  AiKnowledgeEntry,
  WebChatConfig,
} from '../shared/types/core';

/** Custom auth user — replaces Firebase User type */
export interface AuthUser {
  uid: string;
  email: string;
  displayName?: string;
  isAdmin?: boolean;
  /** false while the sign-up email waits for its link or code; absent from older answers. */
  emailVerified?: boolean;
  /** Whether the account is a member of staff (asked with the sign-in check, so no second request); absent from older answers. */
  isStaff?: boolean;
}

export interface Course {
  id: string;
  courseCode?: string;  // Numeric code starting from 3000
  slug?: string;
  title: string;
  titleEn?: string;     // English title for certificate display
  description: string;
  shortDescription: string;
  instructor: string;
  instructorId?: string;
  thumbnail: string;
  category: 'Therapy' | 'Diagnosis' | 'Child' | 'General';
  type: 'Recorded' | 'Live' | 'Mix';
  price: Price;
  originalPrice: Price;
  rating: number;
  students: number;
  modules: string[];
  duration: string;
  level: string;
  detailsContent?: Record<string, string>;
  promoVideoUrl?: string;
  liveSessionUrl?: string;
  galleryImages?: string[];
  certificateTemplateUrl?: string;
  certificateTemplateName?: string;
  courseModules?: { title: string; items: string[] }[];
  materials?: CourseMaterial[];
  titleAr?: string;
  hours?: number;
  createdAt?: string;
  aliases?: string[];  // alternative names for Facebook lead matching
}

export interface Bundle {
  id: string;
  title: string;
  titleEn?: string;
  slug?: string;
  videoUrl?: string;
  thumbnail?: string;
  shortDescription?: string;
  courses: Course[];
  price: Price;
  originalPrice: Price;
  description: string;
  detailsContent?: Record<string, string>;
  isPublished?: boolean;
  sortOrder?: number;
  seo_title?: string;
  seo_description?: string;
  // Months of access a subscription to the track gets (bundles.access_months); none means each course's own, a year.
  accessMonths?: number;
}

export interface ConsultationItem {
  id: string;
  clientName: string;
  clientEmail?: string;
  clientPhone?: string;
  therapistId: string;
  therapistName: string;
  sessionType: 'individual' | 'couple' | 'family';
  sessionDate: string;
  slotId?: string;
  slotLabel?: string;
  timezone?: string;
  status: 'pending' | 'confirmed' | 'completed' | 'cancelled';
  notes: string;
  amount?: number;
  currency?: Currency;
  sessionDurationMinutes?: number;
  meetingProvider?: MeetingProvider;
  meetingLink?: string;
  createdAt?: string;
}

export interface CommunicationRecord {
  id: string;
  type: 'call' | 'whatsapp' | 'email' | 'meeting' | 'note' | 'payment_followup' | 'new_course_sale' | 'certificate';
  date: string;
  notes: string;
  outcome?: string;
  nextFollowUp?: string;
}

export interface SubscriberCertificate {
  id: string;
  courseId: string;
  certificateNumber: string;
  issuedAt: string;
  note?: string;
}

export interface ExtraCertificateRequest {
  id: string;
  courseId?: string;
  type: ExtraCertificateType;
  customName?: string;
  nameAr?: string;
  nameEn?: string;
  nationality?: 'egyptian' | 'non_egyptian_egypt' | 'saudi_resident' | 'international';
  idNumber?: string;
  status: 'pending' | 'priced' | 'paid' | 'in_progress' | 'not_sent' | 'issued' | 'shipped' | 'at_branch' | 'delivered';
  price?: number;
  paidAmount?: number;
  currency?: 'EGP' | 'SAR' | 'USD';
  requestedAt: string;
  issuedAt?: string;
  note?: string;
  adminNote?: string;
  courseTitle?: string | null;
  pendingAmount?: number;
}

export interface PaymentRecord {
  id: string;
  amount: number;
  currency: 'EGP' | 'SAR' | 'USD';
  courseId: string;
  date: string;
  note?: string;
  paymentType?: PaymentItemType;
  paymentMethod?: string;
  transactionId?: string;
}

export interface LeadItem {
  id: string;
  clientCode?: string;   // Stable unified client URL code, e.g. "CLT-A1B2C3"
  name: string;
  email: string;
  phone: string;
  source: string;
  status: LeadStatus;
  createdAt: string;
  leadType: LeadType;
  enrolledCourseId?: string;
  interestedCourseIds?: string[];
  branch?: BranchType;
  rawBranch?: string;   // Raw branch text from sheet when ENUM mapping fails
  interestLevel?: InterestLevel;
  assignedSalesId?: string;
  assignedSalesName?: string;
  assignedCsId?: string;
  assignedCsName?: string;
  communications?: CommunicationRecord[];
  notes?: string;
  lastFollowUp?: string;
  lastContactNote?: string;
  nextFollowUpDate?: string;
  loginEmail?: string;
  paymentRecords?: PaymentRecord[];
  promoCode?: string;
  hidden?: boolean;
  fbLeadId?: string;       // Facebook Lead ID for deduplication
  fbFormId?: string;       // Facebook Form ID this lead came from
  fbFormName?: string;     // Facebook Form display name
  tags?: string[];         // Custom tags / labels (e.g. "اهتمام قوي", "VIP", "مرجأ")
  dealValue?: number;      // Manual deal value in EGP (set by sales rep)
  waOptOut?: boolean;      // Lead opted out of WhatsApp messages
}

export type StaffRole = 'instructor' | 'trainer' | 'expert' | 'sales' | 'manager' | 'admin' | 'support' | 'reception_daqqi' | 'daqqi_manager' | 'collection' | 'accountant' | 'consultant' | 'other';

export type StaffPermission =
  // Dashboard overview
  | 'view_dashboard'
  // Leads — potential clients
  | 'view_leads'
  | 'manage_leads'
  | 'delete_leads'
  | 'export_leads'
  // Subscribers — enrolled clients
  | 'view_subscribers'
  | 'manage_subscribers'
  | 'delete_subscribers'
  | 'export_subscribers'
  // Courses & catalog
  | 'view_courses'
  | 'manage_courses'
  | 'manage_lectures'
  | 'manage_instructors'
  | 'manage_bundles'
  | 'manage_testimonials'
  | 'manage_discounts'
  // Consultations
  | 'view_consultations'
  | 'manage_consultations'
  // Community
  | 'view_community'
  | 'manage_community'
  // Content & website
  | 'manage_content'
  // Staff management
  | 'view_staff'
  | 'manage_staff'
  // Orders & payments
  | 'view_orders'
  | 'manage_orders'
  | 'view_financial'
  | 'manage_financial'
  // Reports & analytics
  | 'view_reports'
  // Messaging & inbox
  | 'manage_inbox'
  | 'manage_notifications'
  | 'manage_channel_settings'
  // Communication records
  | 'view_join_us'
  | 'manage_join_us'
  | 'view_contacts'
  | 'manage_contacts'
  // Operations
  | 'view_activity'
  | 'view_presence'
  | 'manage_daqqi'
  | 'manage_automation'
  // Client database (unified view — admin/manager only)
  | 'view_client_db'
  // AI
  | 'ask_ai'
  | 'manage_ai_settings'
  | 'ai_dev';

export interface StaffMember {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: StaffRole;
  image?: string;
  specialization?: string;
  joinedAt: string;
  status: 'active' | 'inactive';
  notes?: string;
  commissionRate?: number;   // percentage, e.g. 10 = 10%
  firebaseUid?: string;
  permissions?: StaffPermission[];
}

export interface PaymentHistoryEntry {
  id: string;
  amount: number;
  currency: 'EGP' | 'SAR' | 'USD';
  note?: string;
  paymentType?: PaymentItemType;
  paymentMethod?: string;       // e.g. خزنة الفرع، فودافون كاش، انستا باي …
  fromAccountNumber?: string;   // Bank account / wallet number the transfer was made FROM
  transactionId?: string;       // Payment transaction / operation reference number
  isInstallment?: boolean;      // false/undefined = new booking, true = installment
  courseId?: string;            // Which course this payment applies to
  courseExpected?: number;      // Total expected for this course (set on new_booking)
  discount?: number;            // Discount applied on this new_booking
  certId?: string;              // Certificate request ID (if paymentType=certificate)
  certType?: string;            // Certificate type name (e.g. شهادة حضور، شهادة معتمدة)
  itemTitle?: string;           // Human-readable item name (course title / cert name / etc.)
  source?: 'web' | 'staff' | 'reception' | 'daqqi' | 'paymob' | 'system'; // Where payment originated
  at: string;
  staffId?: string;             // Staff who recorded this payment
  staffName?: string;           // Display name of staff who recorded it
  status?: 'pending' | 'paid' | 'failed' | 'refunded'; // undefined/missing = paid (backward compat)
  invoiceNumber?: string | null; // Immutable tenant/branch-scoped financial document number
}

/**
 * One course or track the client holds: the price agreed, paid here, paid
 * before the system, and left — in the item's own currency.
 */
export interface ItemBalance {
  item: string;
  courseId: string | null;
  /** A part of a bigger track he holds: only the money recorded on it (13 Nov 2026). */
  partOf?: string | null;
  bundleId: string | null;
  title: string;
  currency: string;
  expected: number;
  paid: number;
  priorPaid: number;
  remaining: number;
}

export interface SubscriberItem {
  id: string;
  clientCode?: string;   // Stable unified client URL code, preserved from lead if converted
  leadId?: string;
  firebaseUid?: string;  // Firebase Auth UID — auto-linked on first login
  name: string;
  nameEn?: string;      // English name for certificate display
  nameAr?: string;      // Explicit Arabic name (same as name by default)
  email: string;
  phone: string;
  isActive?: boolean;    // Authoritative subscribers.is_active flag from the API
  enrolledCourseIds: string[];
  courseAccess?: Record<string, 'preview' | 'full' | CourseAccessSetting>;
  lectureProgress?: Record<string, number>;
  paymentHistory?: PaymentHistoryEntry[];
  expectedTotals?: { EGP?: number; SAR?: number; USD?: number };  // Expected total payments
  branch?: BranchType;
  assignedSalesId?: string;
  assignedSalesName?: string;
  assignedCsId?: string;
  assignedCsName?: string;
  discount?: number;  // Discount amount in EGP
  status: 'active' | 'active_new' | 'active_paid' | 'active_late' | 'paused' | 'blocked';
  createdAt: string;
  communications?: CommunicationRecord[];
  certificates?: SubscriberCertificate[];
  extraCertificateRequests?: ExtraCertificateRequest[];
  installmentPlans?: InstallmentPlan[];
  /** What is owed per course or track, from the server's one rule (GET /api/me/subscriber). */
  balances?: ItemBalance[];
  notes?: string;
  nationalId?: string;   // رقم قومي — set on booking from staff modal
  /** The id on the client's file as its last four digits (GET /api/me/subscriber): the certificate form does not ask for it again. */
  nationalIdOnFile?: string | null;
  updatedAt?: string;    // Server-side updated_at for optimistic concurrency control
  nextFollowUpDate?: string;  // Next follow-up date for collection/sales follow-up tracking
  lastFollowUp?: string;  // Last contact date
}

export interface DaqqiRoundAttendee {
  subscriberId: string;
  name: string;
  phone: string;
  bookedAt: string;
  amountPaid: number;
  attendedLectures?: number;
  // The client has since been archived. The booking and its attendance stay on
  // the round as history — the row is labelled, never dropped from the list.
  archived?: boolean;
}

export interface DaqqiRound {
  id: string;
  code: string;
  courseId: string;
  instructorId: string;
  instructorName: string;
  receptionId: string;
  receptionName: string;
  dayOfWeek: DaqqiDayOfWeek;
  startDate: string;
  timeSlot: DaqqiTimeSlot;
  status: 'new' | 'active' | 'finished';
  currentLecture?: number;
  attendees: DaqqiRoundAttendee[];
  postponedWeeks?: string[];
  createdAt: string;
}

export interface JoinUsApplication {
  id: string;
  name: string;
  email: string;
  phone: string;
  specialty: string;
  experience: string;
  type: 'instructor' | 'consultant' | 'employee';
  linkedin?: string;
  message?: string;
  status: 'new' | 'reviewed' | 'accepted' | 'rejected';
  createdAt: string;
  adminNote?: string;
  /** Which branch they want to work at (branch_key). */
  branch?: string;
  /** Highest qualification, as the applicant states it. */
  education?: string;
  /** Where they have worked before, free text. */
  experiencePlaces?: string;
  /** none | under_1 | 1-3 | 3-5 | 5-10 | 10plus — the form's own values. */
  experienceYears?: string;
  /** The specific job posting applied to (employee applications only) — lets
   * the submission attach directly to that job instead of the generic talent
   * pool. Optional: instructor/consultant applications and free-form employee
   * applications with no listing picked leave this unset. */
  jobId?: string;
  /** Which page sent it — 'teaching' (/join) or 'staff' (/join-us). The API files
   * the application under the lecturers or the employees by this. */
  form?: 'teaching' | 'staff';
  /** «هل اشتغلت محاضر قبل كده؟» — lecturer form only. */
  lecturedBefore?: boolean;
  /** «هل اشتغلت في جلسات نفسية مع عملاء قبل كده؟» — lecturer form only. */
  sessionsBefore?: boolean;
  /** Published course ids the lecturer can teach; the API reads their titles back. */
  programs?: string[];
  /** «برامج تانية بتقدّمها» — free text. */
  programsOther?: string;
}

export interface CourseLectureItem {
  id: string;
  courseId: string;
  chapterId?: string;
  title: string;
  lectureType: 'recorded' | 'live';
  videoUrl: string;
  duration: string;
  order: number;
  // Marked free by the admin: open to everyone, wherever it sits in the course.
  isPreview?: boolean;
  thumbnail?: string;
}

export interface OrderItem {
  id: string;
  subscriberId?: string;  // Subscriber who made this payment
  type: 'course' | 'bundle' | 'consultation';
  itemId: string;
  itemTitle: string;
  amount: number;
  currency: 'EGP' | 'SAR' | 'USD';
  paymentMethod: 'card' | 'wallet' | 'cash' | 'transfer' | 'vodafone_cash' | 'instapay' | 'online_paymob' | 'other' | string;
  customerName: string;
  customerEmail?: string;
  status: 'paid' | 'failed' | 'refunded' | 'pending';
  createdAt: string;
  transactionId?: string;
  paidAt?: string;
  couponCode?: string;
  staffId?: string;    // Staff who processed / confirmed this order
  staffName?: string;  // Display name
}

export interface CommunityPostItem {
  id: string;
  authorName: string;
  authorRole: string;
  authorImage: string;
  title: string;
  body: string;
  tag: string;
  likes: number;
  comments: number;
  createdAt: string;
  pinned?: boolean;
  commentsList?: CommunityComment[];
  status?: 'pending' | 'approved' | 'rejected'; // moderation status; undefined/approved = visible
  isOwner?: boolean;
}

export interface CommunityEventItem {
  id: string;
  /** The event's own address: /community/events/<slug>. */
  slug?: string;
  dateLabel: string;
  title: string;
  eventType: string;
  /** A guest not among the instructors; the instructors are `speakers`. */
  speaker: string;
  platform: string;
  eventDate?: string;    // ISO date (YYYY-MM-DD) for calendar display
  eventTime?: string;    // HH:MM, Cairo
  description?: string;  // the one line the lists show
  content?: string;      // the event page's full text
  imageUrl?: string;
  isOnline?: boolean;
  locationName?: string;
  speakers?: { id: string; name: string; title: string; image: string }[];
  registrations?: number;
}

export interface DiscountRule {
  id: string;
  type: 'course' | 'bundle' | 'all_courses' | 'therapist_consultation' | 'all_consultations';
  targetId?: string;
  discountPercent: number;
  label?: string;
  promoCode?: string;
  active: boolean;
  expiresAt?: string;
  createdAt: string;
}

export interface NotificationBroadcast {
  id: string;
  title: string;
  body: string;
  type: 'info' | 'offer' | 'update';
  createdAt: string;
  active: boolean;
}

export type ExpenseCategory = 'رواتب' | 'تسويق' | 'إيجار' | 'برمجيات' | 'معدات' | 'أخرى';

export interface ExpenseItem {
  id: string;
  category: ExpenseCategory;
  description: string;
  amount: number;
  currency: Currency;
  date: string;
  receiptUrl?: string;
  branchType?: BranchType;   // which branch this expense belongs to
  paymentMethod?: string;    // cash, bank transfer, etc.
  createdAt: string;
}

export interface InstallmentPlan {
  id: string;
  courseId?: string;
  courseTitle?: string;
  totalAmount: number;
  currency: Currency;
  downPayment?: number;    // first payment already made
  entries: InstallmentEntry[];
  notes?: string;
  createdAt: string;
}

// ── Sales Targets ────────────────────────────────────────────────────────────

export interface SalesTarget {
  staffId: string;
  month: string;           // YYYY-MM
  targetEGP: number;
}

export interface PaymentProof {
  id: string;
  subscriber_id: string;
  subscriber_name?: string;
  subscriber_phone?: string;
  subscriber_email?: string;
  course_id?: string | null;
  course_title?: string;
  amount: number;
  currency: 'EGP' | 'SAR' | 'USD';
  payment_method: PaymentProofMethod | string;
  proof_image?: string | null;  // base64 data URL
  note?: string | null;
  status: PaymentProofStatus;
  reviewer_id?: string | null;
  reviewer_note?: string | null;
  submitted_at: string;
  review_due_at?: string | null;
  risk_level?: 'standard' | 'high';
  second_review_required?: boolean | 0 | 1;
  first_reviewer_id?: string | null;
  first_review_note?: string | null;
  first_reviewed_at?: string | null;
  sla_state?: 'within_sla' | 'due_soon' | 'breached' | 'completed';
  reviewed_at?: string | null;
}

export interface AdminAiConfig {
  provider: string;
  apiKey: string;
  model: string;
  temperature: number;
  maxTokens: number;
  systemPrompt: string;
}

export interface AiAgentConfig {
  id: string;
  name: string;
  provider: AiProvider;
  apiKey: string;
  model: string;
  systemPrompt: string;
  temperature: number;
  maxTokens: number;
  enabled: boolean;
  enabledPages: string[]; // which pages to show the agent on
  knowledgeBase: AiKnowledgeEntry[];
  updatedAt: string;
}

export interface WhatsAppChannelConfig {
  enabled: boolean;
  phoneNumberId: string;
  whatsappBusinessAccountId: string;
  accessToken: string;
  webhookVerifyToken: string;
  businessName: string;
  welcomeMessage: string;
  awayMessage: string;
  aiEnabled: boolean;
  aiReplyMode: 'always' | 'away_only' | 'disabled';
}

export interface MessengerChannelConfig {
  enabled: boolean;
  pageId: string;
  pageAccessToken: string;
  appSecret: string;
  webhookVerifyToken: string;
  welcomeMessage: string;
  aiEnabled: boolean;
  aiReplyMode: 'always' | 'away_only' | 'disabled';
}

export interface InstagramChannelConfig {
  enabled: boolean;
  instagramAccountId: string;
  accessToken: string;
  appSecret: string;
  webhookVerifyToken: string;
  welcomeMessage: string;
  aiEnabled: boolean;
  aiReplyMode: 'always' | 'away_only' | 'disabled';
}

export interface MessagingChannelsConfig {
  whatsapp: WhatsAppChannelConfig;
  messenger: MessengerChannelConfig;
  instagram: InstagramChannelConfig;
  webchat: WebChatConfig;
  updatedAt: string;
}
