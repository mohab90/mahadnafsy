export type Currency = 'EGP' | 'SAR' | 'USD';

/** Custom auth user — replaces Firebase User type */
export interface AuthUser {
  uid: string;
  email: string;
  displayName?: string;
  isAdmin?: boolean;
  /** What this account may do, from /api/auth/me: '*' for an admin, the
   *  employee's effective list for staff, null for a customer. Known before the
   *  first data request, which is what lets the boot ask only for what it
   *  holds instead of collecting a 403 for each list it may not read. */
  permissions?: string[] | '*' | null;
  /** Whether this account may delete anything (lib/deleteRights.js on the
   *  server): the owner and the people on «صلاحية الحذف», nobody else. */
  canDelete?: boolean;
  /** The owner, who alone sets that list. */
  canManageDeleteRights?: boolean;
  /** May delete a receipt or an expense: the owner and an admin-role account only (api/lib/deleteRights.js canDeleteMoneyRecords). */
  canDeleteMoney?: boolean;
}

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
  /** How many months a new enrolment keeps this course. Absent = unlimited. */
  accessMonths?: number | null;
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
  seo_title?: string;
  seo_description?: string;
  seo_keywords?: string;
  isPublished?: boolean;
  status?: string;
}

export interface Bundle {
  id: string;
  title: string;
  titleEn?: string;
  /** Training hours the track's certificate prints. */
  hours?: number;
  /** Months of access a subscription to the track gets; empty = each course's own (a year). */
  accessMonths?: number;
  slug?: string;
  videoUrl?: string;
  thumbnail?: string;
  shortDescription?: string;
  courses: Course[];
  price: Price;
  originalPrice: Price;
  description: string;
  detailsContent?: Record<string, string>;
  titleAr?: string;
  isPublished?: boolean;
  seo_title?: string;
  seo_description?: string;
  seo_keywords?: string;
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
  status: 'pending' | 'confirmed' | 'scheduled' | 'completed' | 'cancelled';
  notes: string;
  amount?: number;
  currency?: Currency;
  sessionDurationMinutes?: number;
  meetingProvider?: MeetingProvider;
  meetingLink?: string;
  createdAt?: string;
  scheduledAt?: string;
  date?: string;
  consultantId?: string;
  staffId?: string;
  name?: string;
  phone?: string;
  /** 'HH:MM' on Cairo's clock, when the booking has an hour. */
  sessionTime?: string;
  /** The order paying for a booking made on the site. */
  orderId?: string;
  paidAt?: string;
  /** site_express, site_regular, payment_link or admin. */
  source?: string;
  /** Booked on the site and not paid yet. */
  awaitingPayment?: boolean;
  /** A request that exists only as its order — booked before checkout opened consultations. */
  orderOnly?: boolean;
}

export type BranchType = string;
export type InterestLevel = 'low' | 'medium' | 'high';
export type LeadType = 'course' | 'consultation' | 'general';
export type LeadStatus = 'new' | 'contacted' | 'interested' | 'not_interested' | 'no_answer' | 'closed' | 'converted' | 'lost'
  | 'interested_booking' | 'interested_followup' | 'postpone_month'
  | 'no_answer_wa' | 'no_answer_nowa' | 'wrong_number'
  | 'with_colleague' | 'not_interested_hidden' | 'other';
export type PaymentItemType = 'course' | 'certificate' | 'consultation' | 'book' | 'carneh' | 'other';

export interface CommunicationRecord {
  id: string;
  type: 'call' | 'whatsapp' | 'email' | 'meeting' | 'note' | 'payment_followup' | 'new_course_sale' | 'certificate';
  date: string;
  notes: string;
  outcome?: string;
  nextFollowUp?: string;
  /** Who recorded it — the server writes it on every contact. */
  staffName?: string;
}

export interface SubscriberCertificate {
  id: string;
  courseId: string;
  certificateNumber: string;
  issuedAt: string;
  status?: 'active' | 'revoked';
  version?: number;
  revokedAt?: string;
  revokeReason?: string;
  note?: string;
  /** The course's (or track's) title, and whether this is a track's certificate. */
  title?: string;
  isTrack?: boolean;
  /** Printed at the institute: when, by whom, how many times. */
  printedAt?: string;
  printedBy?: string;
  printCount?: number;
  /** The client opened / downloaded it from their own account. */
  downloadedAt?: string;
  downloadCount?: number;
}

// A code from «تسعير الشهادات» (content extra_cert_pricing): the eight it
// started with, or one customer service added — 'social_solidarity', '016'.
export type ExtraCertificateType = string;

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
  /** What it is for, named by the server (api/lib/certificateData.js): a track has no courseId. */
  bundleId?: string;
  courseTitle?: string;
  courseStartDate?: string;
  courseEndDate?: string;
  /** Recorded on it and waiting for the accounts' confirmation — not in paidAmount yet. */
  pendingAmount?: number;
  /** «مدفوع قبل السيستم»: part of paidAmount. */
  priorPaid?: number;
}

export interface PaymentRecord {
  id: string;
  amount: number;
  amountEgp?: number;             // Immutable EGP equivalent captured by the server
  currency: 'EGP' | 'SAR' | 'USD';
  courseId: string;
  date: string;
  note?: string;
  paymentType?: PaymentItemType;
  paymentMethod?: string;
  transactionId?: string;
}

/**
 * What addLead actually needs. The row is POSTed straight to the API, which
 * assigns the id and fills the defaults, so requiring a whole LeadItem here was
 * wrong: bulk import legitimately creates leads that have no id yet. Only the
 * name is genuinely read on this side (for the activity feed).
 */
export type NewLeadDraft = Partial<LeadItem> & { name: string };

export interface LeadItem {
  id: string;
  /** The ad visit that brought them: «facebook · cpc · campaign» (api/lib/visitAttribution.js). */
  adSource?: string;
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
  /** null clears it: the API distinguishes an explicit null (unassign) from an absent key (leave alone). */
  assignedSalesId?: string | null;
  assignedSalesName?: string;
  assignedCsId?: string;
  assignedCsName?: string;
  communications?: CommunicationRecord[];
  communicationCount?: number;
  notes?: string;
  lastFollowUp?: string;
  lastContactNote?: string;
  nextFollowUpDate?: string;
  loginEmail?: string;
  paymentRecords?: PaymentRecord[];
  promoCode?: string;
  hidden?: boolean;
  /** Why it is in «محلي جديد» / «داتا سعودي», as the pool route sends it (leadSourceGroups poolReasonOf). */
  poolReason?: 'waiting' | 'closed' | 'archived' | 'hidden';
  fbLeadId?: string;       // Facebook Lead ID for deduplication
  fbFormId?: string;       // Facebook Form ID this lead came from
  fbFormName?: string;     // Facebook Form display name
  tags?: string[];         // Custom tags / labels (e.g. "اهتمام قوي", "VIP", "مرجأ")
  dealValue?: number;      // Manual deal value in EGP (set by sales rep)
  waOptOut?: boolean;      // Lead opted out of WhatsApp messages
  updatedAt?: string;      // The row's version as loaded; sent back with a save so a change made meanwhile by someone else is refused (api/routes/admin/leads/write.js)
  score?: number;          // Lead score
  internalQuickNote?: string; // Internal team-only note persisted in CRM JSON
}

export type StaffRole = 'instructor' | 'trainer' | 'expert' | 'sales' | 'sales_collection' | 'manager' | 'admin' | 'support' | 'reception_daqqi' | 'daqqi_manager' | 'reception_tagamoa' | 'tagamoa_manager' | 'collection' | 'accountant' | 'consultant' | 'sales_collection_manager' | 'hr' | 'marketing_manager' | 'online_manager' | 'other';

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
  | 'use_lecturer_portal'
  // Community
  | 'view_community'
  | 'manage_community'
  // Content & website
  | 'manage_content'
  // Staff management
  | 'view_staff'
  | 'manage_staff'
  | 'view_hr'
  | 'manage_hr'
  | 'view_perf_sales'
  | 'view_perf_online'
  | 'view_perf_daqqi'
  | 'view_perf_cx'
  | 'branch_hr'
  | 'branch_books'
  // Orders & payments
  | 'view_orders'
  | 'manage_orders'
  | 'manage_payments'
  | 'set_client_price'
  | 'confirm_transfers'
  | 'approve_refunds'
  | 'correct_payments'
  | 'view_financial'
  | 'manage_financial'
  // Reports & analytics
  | 'view_reports'
  // Running the sales team (targets, quotas, sales offers) — deliberately
  // separate from view_reports, which also opens company-wide analytics.
  | 'manage_sales_team'
  | 'manage_certificates'
  | 'manage_lives'
  // Messaging & inbox
  | 'use_team_inbox'
  | 'manage_inbox'
  | 'manage_notifications'
  | 'manage_channel_settings'
  | 'bulk_whatsapp'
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
  | 'view_security'
  | 'manage_security'
  | 'view_settings'
  | 'manage_settings'
  // «لوحة الإدارة» — the company-wide overview page, apart from the settings section.
  | 'view_management'
  // Client database (unified view — admin/manager only)
  | 'view_client_db'
  // AI
  | 'ask_ai'
  | 'manage_ai_settings';

export interface StaffMember {
  id: string;
  /** Set on the signed-in employee only, from /api/auth/me — see AuthUser.canDelete. */
  canDelete?: boolean;
  name: string;
  email: string;
  phone: string;
  role: StaffRole;
  image?: string;
  specialization?: string;
  joinedAt: string;
  status: 'active' | 'inactive';
  /** A test account (staff.is_test): never routed to, never an executor, never in a staff report. */
  isTest?: boolean;
  notes?: string;
  commissionRate?: number;   // percentage, e.g. 10 = 10%
  firebaseUid?: string;
  permissions?: StaffPermission[];
  /**
   * Overrides the role's default data reach. Empty string / undefined = use the
   * role default. Needed for hybrid jobs (HR lead who also runs sales), where
   * the single `role` column cannot express both.
   */
  dataScope?: '' | 'all' | 'none' | 'assigned_sales' | 'assigned_cs' | string;
  // ── HR fields ────────────────────────────────────────────────────────────
  salary?: number;                           // Monthly base salary (EGP)
  monthlyTargetType?: 'egp' | 'clients' | 'bookings';    // Target is revenue, client count or bookings
  monthlyTarget?: number;                    // Target value (EGP or count)
  monthlyLeadsTarget?: number;               // Monthly conversion/lead-count target
  monthlyBonus?: number;                     // Fixed monthly bonus on target hit (EGP)
  absences?: StaffAbsence[];                // Absence / leave records
  hrNotes?: string;                          // Private HR notes
  nationalId?: string;
  address?: string;
  department?: string;
  createdAt?: string;
  updatedAt?: string;
}

interface StaffAbsence {
  id: string;
  date: string;          // YYYY-MM-DD
  type: 'absence' | 'leave' | 'sick' | 'late';
  notes?: string;
  approvedBy?: string;   // staff id
}

// ---------- Shared platform types ----------

export type AccessMode = 'preview' | 'full' | 'limited';

export interface CourseAccessSetting {
  mode: AccessMode;
  lectureLimit?: number;
}

export interface PaymentHistoryEntry {
  id: string;
  amount: number;
  currency: 'EGP' | 'SAR' | 'USD';
  note?: string;
  paymentType?: PaymentItemType;
  paymentMethod?: string;       // e.g. خزنة الفرع، فودافون كاش، انستا باي …
  fromAccountNumber?: string;   // Bank account / wallet number the transfer was made FROM
  senderName?: string;          // Name of whoever sent the transfer
  proofUrl?: string;            // Google Drive link of the transfer screenshot the client uploaded
  transactionId?: string;       // Payment transaction / operation reference number
  incomeNo?: number;            // Its number in the institute's income receipts (given when the payment is confirmed)
  disbursementNo?: number;      // Its number in the disbursement receipts (a refund)
  isInstallment?: boolean;      // false/undefined = new booking, true = installment
  courseId?: string;            // Which course this payment applies to
  bundleId?: string;            // Which bundle/path this payment applies to
  courseExpected?: number;      // Total expected for this course (set on new_booking)
  discount?: number;            // Discount applied on this new_booking
  certId?: string;              // Certificate request ID (if paymentType=certificate)
  certType?: string;            // Certificate type name (e.g. شهادة حضور، شهادة معتمدة)
  nameEn?: string;              // The client's English name, required with a new certificate request (api/lib/certificatePayments.js)
  courseStartDate?: string;     // The course's start and end dates a new certificate request carries (api/lib/certificateRequestDetails.js)
  courseEndDate?: string;
  itemTitle?: string;           // Human-readable item name (course title / cert name / etc.)
  // Where the payment originated. 'paymob'/'web' came through the gateway,
  // 'manual_transfer' is an approved customer receipt, and the rest were typed
  // in by staff. Read it through paymentOrigin() rather than comparing here —
  // 105 rows on production predate the column and carry nothing at all.
  source?: 'web' | 'staff' | 'reception' | 'daqqi' | 'paymob' | 'system' | 'manual_transfer' | 'lead_conversion';
  at: string;
  staffId?: string;             // Staff who recorded this payment
  staffName?: string;           // Display name of staff who recorded it
  status?: 'pending' | 'paid' | 'failed' | 'refunded'; // undefined/missing = paid (backward compat)
  /** Where the money was taken (ONLINE_EGYPT, DAQQI …), which is not always the client's own branch. */
  branch?: string | null;
}

export interface SubscriberItem {
  id: string;
  latestSubscriptionAt?: string; // the newest subscription's day: what the client lists are ordered by
  clientCode?: string;   // Stable unified client URL code, preserved from lead if converted
  leadId?: string;
  firebaseUid?: string;  // Firebase Auth UID — auto-linked on first login
  name: string;
  nameEn?: string;      // English name for certificate display
  nameAr?: string;      // Explicit Arabic name (same as name by default)
  email: string;
  phone: string;
  /** The client's second number (same form as `phone`); never the first, never another client's. */
  phone2?: string;
  /** «تحويل جزئي لكورس معين»: a course or track placed in a branch other than the client's own — item → branch. */
  coursePlacements?: Record<string, string>;
  isActive?: boolean;    // Authoritative subscribers.is_active flag from the API
  enrolledCourseIds: string[];
  courseAccess?: Record<string, 'preview' | 'full' | CourseAccessSetting>;
  lectureProgress?: Record<string, number>;
  paymentHistory?: PaymentHistoryEntry[];
  /** What this client holds and owes, item by item, as the server worked it out (api/lib/clientItems.js) — lib/agreedPrice.ts. */
  moneyItems?: import('./lib/agreedPrice').MoneyLine[];
  expectedTotals?: { EGP?: number; SAR?: number; USD?: number };  // Expected total payments
  totalPaid?: number;        // Computed total EGP paid (may be included by server)
  branch?: BranchType;
  assignedSalesId?: string;
  assignedSalesName?: string;
  assignedCsId?: string;
  assignedCsName?: string;
  discount?: number;  // Discount amount in EGP
  status: 'active' | 'active_new' | 'active_paid' | 'active_late' | 'paused' | 'blocked' | 'finished' | 'refunded' | 'refund_pending';
  createdAt: string;
  communications?: CommunicationRecord[];
  certificates?: SubscriberCertificate[];
  extraCertificateRequests?: ExtraCertificateRequest[];
  installmentPlans?: InstallmentPlan[];
  notes?: string;
  nationalId?: string;   // رقم قومي — set on booking from staff modal
  /** egyptian / non_egyptian_egypt / saudi_resident / international — decides which ID a booking asks for (api/lib/bookingIdentity.js nationalIdIsEgyptian). */
  nationality?: string | null;
  /** Google Drive links of the pictures a certificate or a carnet asked for (api/lib/googleDrive.js). */
  personalPhotoUrl?: string | null;
  idPhotoUrl?: string | null;
  qualificationPhotoUrl?: string | null;
  updatedAt?: string;    // Server-side updated_at for optimistic concurrency control
  nextFollowUpDate?: string;  // Next follow-up date for collection/sales follow-up tracking
  lastFollowUp?: string;  // Last contact date
  clientStatus?: string;  // Online client lifecycle: active | finished | paused | refunded
  /** Where the client is with their site account (api/lib/clientSiteAccount.js), on the server-paged lists. */
  siteAccount?: 'active' | 'link_sent' | 'link_expired' | 'none';
  transferAnswers?: Record<string, unknown>;  // Answers recorded at time of conversion
  transferDate?: string;  // Date of conversion
  /** «محلي / سعودي / دولي», when the desk moved the client there by hand. */
  market?: 'local' | 'saudi' | 'intl';
  /** The price this client agreed per item (course id or 'bundle:<id>'); lib/agreedPrice.ts. */
  customPrices?: Record<string, number>;
  /** Tracks the client was enrolled in (enrollments.bundle_id). */
  enrolledBundleIds?: string[];
  /** «مدفوع قبل السيستم» per item — paid before their payments were recorded here; not revenue. */
  priorPaid?: Record<string, number>;
  subscribedAt?: string;
  totalValue?: number;
  collectionStaffId?: string | null;
  assignedStaffId?: string;
  consultantId?: string;
  enrolledCourseId?: string;
  internalQuickNote?: string; // Internal team-only note persisted in CRM JSON
}

export interface CustomerTimelineEvent {
  /** 'client': a course deleted or transferred, a refund asked for or made (api/lib/clientHistory.js). */
  category: 'order' | 'payment' | 'learning' | 'certificate' | 'support' | 'client' | 'contact' | 'lead' | 'rating' | 'shipping';
  event_type: string;
  entity_id: string;
  occurred_at: string;
  title: string;
  status?: string;
  amount?: number;
  currency?: string;
  /** Who did it. */
  actor?: string | null;
  /** How: a payment's method and instalment, a course's access level, a ticket's priority. */
  detail?: Record<string, unknown> | null;
}

export type DaqqiDayOfWeek = 'الأحد' | 'الاثنين' | 'الثلاثاء' | 'الأربعاء' | 'الخميس' | 'الجمعة' | 'السبت';
export type DaqqiTimeSlot = 'صباحاً' | 'ظهراً' | 'مساءً';

export interface DaqqiRoundAttendee {
  subscriberId: string;
  name: string;
  phone: string;
  bookedAt: string;
  amountPaid: number;
  /** Recorded for this course but not yet approved by accounts — not in amountPaid. */
  amountPending?: number;
  /** Collected course money that names no course or track, so it cannot be tied to a round. */
  amountUnlinked?: number;
  /** Paid for this course before the system (crm_json.priorPaid) — shown with المدفوع, not in revenue. */
  amountPrior?: number;
  /** The price this client agreed for the course, or for the track they hold it in. null → the catalogue. */
  agreedPrice?: number | null;
  /** The track the client holds this course in — their money and their price are the track's. */
  trackId?: string | null;
  trackTitle?: string | null;
  /** Collected money naming no course, counted toward this round because it is the client's only course. */
  amountUnlinkedApplied?: number;
  attendedLectures?: number;
  // The client has since been archived. The booking and its attendance stay on
  // the round as history — the row is labelled, never dropped from the list.
  archived?: boolean;
}

export interface DaqqiRound {
  id: string;
  code: string;
  /** The physical branch the round runs at — DAQQI, or TAGAMOA (api/lib/physicalBranches.js). */
  branch?: string;
  courseId: string;
  instructorId: string;
  instructorName: string;
  receptionId: string;
  receptionName: string;
  /** The reception filed on the round is no active member of staff (GET /api/admin/daqqi-rounds; 6 Dec 2026, R2) — the round wants one picked from the list. */
  receptionMissing?: boolean;
  dayOfWeek: DaqqiDayOfWeek;
  startDate: string;
  timeSlot: DaqqiTimeSlot;
  // The hall, as the API stores and returns it: daqqi_rounds.room, a plain name.
  // roomId/roomName are what the form used to send when there was no column to
  // put them in; the API still accepts either, but nothing ever sends back a
  // roomName, so anything reading roomName alone showed an empty hall for every
  // round that had one. Read `room` first.
  room?: string;
  roomId?: string;
  roomName?: string;
  status: 'new' | 'active' | 'finished';
  currentLecture?: number;
  attendees: DaqqiRoundAttendee[];
  postponedWeeks?: string[];
  /** From the server: the lecture it is on (the weeks marked held — 3 Dec 2026), the lectures held, the postponed sessions up to today and all its postponements. */
  lecture?: number;
  heldLectures?: number;
  postponedLectures?: number;
  postponedCount?: number;
  /** From the server: not started, or at most two lectures held — «الجديدة بس». */
  isNew?: boolean;
  /** Weeks the desk confirmed the lecture ran («اشتغلت تمام»). */
  heldWeeks?: string[];
  /** From the server (3 Dec 2026): each weekly session up to this week as the desk marked it, and the past ones nobody marked — overdue a week after their day. */
  sessions?: { week: string; date: string; state: 'held' | 'postponed' | 'unmarked'; overdue: boolean }[];
  unmarkedCount?: number;
  overdueCount?: number;
  /** How many clients were marked present at each lecture, by lecture number (from the attendance marks); a lecture nobody was marked on is absent. */
  presentByLecture?: Record<string, number>;
  createdAt: string;
}

export interface JoinUsApplication {
  id: string;
  name: string;
  email: string;
  phone: string;
  specialty: string;
  experience: string;
  type: 'instructor' | 'consultant' | 'staff' | 'INSTRUCTOR' | 'CONSULTANT' | 'STAFF' | string;
  linkedin?: string;
  message?: string;
  status: 'new' | 'pending' | 'reviewed' | 'accepted' | 'rejected' | 'contacted';
  createdAt: string;
  adminNote?: string;
  // Set by POST /admin/join-us/:id/contact. The decision controls are keyed
  // off this so they are not offered for an applicant nobody has spoken to.
  contactedAt?: string;
  contactedBy?: string;
  /** Who made the call, by name — contactedBy is a staff id and unreadable. */
  contactedByName?: string;
  /** What was written on the call, from the latest note of kind 'contact'. */
  contactNote?: string;
  contactNoteAt?: string;
  interviewAt?: string;
  convertedApplicantId?: string;
  applicantStage?: 'applied' | 'screening' | 'interview' | 'offer' | 'hired' | 'rejected';
  hiredStaffId?: string;
  /** From the application form, stored on the converted applicant record. */
  applicantBranch?: string;
  education?: string;
  experienceYears?: string;
  experiencePlaces?: string;
  jobId?: string;
  jobTitle?: string;
  /**
   * Which public page it came through — 'teaching' (/join, محاضر/استشاري) or
   * 'staff' (/join-us, موظف). The list it belongs on: «لازم تفرق بيينهم بشكل كبير»
   * (12 Oct 2026).
   */
  sourceForm?: 'teaching' | 'staff';
  /** «هل اشتغلت محاضر قبل كده؟» — null when the form did not ask. */
  lecturedBefore?: boolean | null;
  /** «هل اشتغلت في جلسات نفسية مع عملاء قبل كده؟» */
  sessionsBefore?: boolean | null;
  /** The institute's programmes the lecturer ticked. */
  programs?: { id: string | null; title: string }[];
  /** «برامج تانية بتقدّمها» — free text. */
  programsOther?: string;
  /** «تقييم أول مكالمة». */
  firstCallRating?: number | null;
  firstCallTags?: string[];
  firstCallNotes?: string;
  firstCallAt?: string;
  firstCallByName?: string;
  /** The applicant's phone screen on the interviews screen. */
  phoneInterviewResult?: 'passed' | 'failed' | 'no_answer' | null;
}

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

export interface CourseLectureItem {
  id: string;
  courseId: string;
  chapterId?: string;
  title: string;
  lectureType: 'recorded' | 'live';
  videoUrl: string;
  duration: string;
  order: number;
  thumbnail?: string;
  aiNotes?: string;        // AI-generated lecture notes (HTML)
  sortOrder?: number;
  description?: string;    // the lecture's written content, shown under the video
  isPublished?: boolean;   // false = a draft (a recorded lecture saved without a video)
}

export interface OrderItem {
  [key: string]: unknown;
  id: string;
  subscriberId?: string;  // Subscriber who made this payment
  type: 'course' | 'bundle' | 'consultation' | 'transfer';
  note?: string;
  itemId: string;
  itemTitle: string;
  amount: number;
  currency: 'EGP' | 'SAR' | 'USD';
  paymentMethod: 'card' | 'wallet' | 'cash' | 'transfer' | 'vodafone_cash' | 'instapay' | 'online_paymob' | 'other' | string;
  customerName: string;
  customerEmail?: string;
  customerPhone?: string;
  /** The transfer behind a desk payment: who sent it, and from which number or account. */
  senderName?: string;
  fromAccountNumber?: string;
  /** The client's transfer screenshot on Google Drive. */
  proofUrl?: string;
  status: 'paid' | 'failed' | 'refunded' | 'pending';
  createdAt: string;
  transactionId?: string;
  paidAt?: string;
  couponCode?: string;
  staffId?: string;    // Staff who processed / confirmed this order
  staffName?: string;  // Display name
  /** «راجعها الدقي»: who at the Dokki desk checked this payment against her receipts. */
  branchReviewedBy?: string;
  /** Every transfer that confirmed this payment (one payment may be paid by several): GET /api/admin/orders-page. */
  linkedTransfers?: { id: string; amount: number; currency: string; reference: string | null; method?: string | null; linkedBy?: string | null; linkedAt?: string | null }[];
  linkedTransferId?: string; // set once a bank transfer has confirmed this order (or vice versa) — a transfer can only be linked once
  // Legacy / extra server fields (may be present on older records)
  courseId?: string;
  bundleId?: string;
  courseName?: string;
  leadId?: string;
  /** The source of the lead behind this order, resolved server-side through the
   *  subscriber. Absent when the order has no subscriber or no lead. */
  leadSource?: string;
  source?: string;
  clientEmail?: string;
  /** branch-online-egypt, branch-daqqi … — as the server stores it. */
  branchId?: string;
  /** A payment taken in instalments rather than a first booking. */
  isInstallment?: boolean;
  /** The client had paid for nothing before this row's day (GET /api/admin/orders/page); null when the row names no client. */
  clientIsNew?: boolean | null;
  /** What the payment is (api/lib/paymentKinds.js) and whose it counts for — a sales rep or a collection officer, after any reassignment (10 Dec 2026). */
  kind?: string;
  ownerId?: string;
  ownerName?: string;
  ownerReassigned?: boolean;
  /** Another request of the same client, near the same amount and days, that this one may be a second copy of (api/lib/duplicateTransfers.js). */
  possibleDuplicateOf?: { id: string; amount: number; currency: string; status: string; at: string } | null;
  /** The viewer recorded this payment, so someone else confirms it (GET /api/admin/orders/page recorded_by_me; PAYMENT_SELF_APPROVAL). */
  recordedByMe?: boolean;
  /** The discount a desk booking was given below the official price, and the reason the booking wrote (4 Dec 2026). */
  discount?: number | null;
  discountReason?: string | null;
  /** The whole price of the course, track or certificate the row pays towards (GET /api/admin/orders/page full_price), for the accountant to check. */
  fullPrice?: number | null;
  /** The payment row the money is: the row itself for a desk payment, the payment a paid site order produced (GET /api/admin/orders/page payment_id). */
  paymentId?: string | null;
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

export interface CommunityEventItem {
  id: string;
  /** The event's own address: /community/events/<slug> (set by the server). */
  slug?: string;
  dateLabel: string;
  title: string;
  eventType: string;
  /** A guest not among the instructors; the instructors are speakerIds. */
  speaker: string;
  platform: string;
  eventDate?: string;    // ISO date (YYYY-MM-DD) for calendar display
  eventTime?: string;    // HH:MM, Cairo
  description?: string;  // the one line the lists show
  content?: string;      // the event page's full text
  imageUrl?: string;
  isOnline?: boolean;
  locationName?: string;
  speakerIds?: string[];
  speakers?: { id: string; name: string; title: string; image: string }[];
  registrations?: number;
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

export interface DiscountRule {
  id: string;
  type: 'course' | 'bundle' | 'all_courses' | 'therapist_consultation' | 'all_consultations' | 'percent' | 'fixed';
  targetId?: string;
  discountPercent: number;
  label?: string;
  promoCode?: string;
  active: boolean;
  expiresAt?: string;
  createdAt: string;
  code?: string;
  value?: number;
  isActive?: boolean;
  usageCount?: number;
  usageLimit?: number;
}

export interface NotificationBroadcast {
  id: string;
  title: string;
  body: string;
  type: 'info' | 'offer' | 'update';
  createdAt: string;
  active: boolean;
  isRead?: boolean;
  message?: string;
  sentAt?: string;
}

// The institute's own list (الإعدادات › فئات المصاريف, GET /admin/expense-categories).
export type ExpenseCategory = string;

export interface ExpenseItem {
  id: string;
  category: ExpenseCategory;
  description: string;
  amount: number;
  currency: Currency;
  date: string;
  receiptUrl?: string;
  /** The box (خزنة) the money left — chosen when the expense is recorded. */
  boxMethod?: string;
  /** One per opened form: a second save carrying it is answered with the first expense (api/lib/idempotency.js). */
  idempotencyKey?: string;
  branchType?: BranchType;   // which branch this expense belongs to
  paymentMethod?: string;    // cash, bank transfer, etc.
  staffName?: string | null; // «القائم بالعملية» — who entered it
  /** «رقم العملية» of a Dokki / Tagamoa expense: 1, 2, 3 … per branch; null for an online one. */
  expenseNo?: number | null;
  /** «صرف رقم»: the institute-wide disbursement receipt number of every expense. */
  disbursementNo?: number | null;
  receiptBranch?: string | null;
  createdAt: string;
  title?: string;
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
  payments?: InstallmentEntry[];
  nextDueDate?: string;
  startDate?: string;
}

export type NotifyFn = (type: 'success' | 'error' | 'info' | 'warning', message: string) => void;
export type CourseItem = Course;
export type BundleItem = Bundle;

// ── Sales Targets ────────────────────────────────────────────────────────────

export interface SalesTarget {
  staffId: string;
  month: string;           // YYYY-MM
  targetEGP: number;
  monthlyTarget?: number;  // Alias — same value, some server responses use this key
}

// ── Payment Proofs — client-submitted transfer / instapay receipts ────────────

export type PaymentProofStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export type PaymentProofMethod = 'instapay' | 'bank_transfer' | 'vodafone_cash' | 'fawry' | 'other';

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
  proof_url?: string | null;    // Google Drive link of the screenshot, when Drive took it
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
  | 'conversation_reopened';       // محادثة أُعيد فتحها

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
  | 'issue_refund';            // إصدار استرداد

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

export interface AdminAiConfig {
  /** Which secrets are saved on the server (it never sends them back): the last four characters, or true. */
  __savedSecrets?: Record<string, string | true>;
  provider: string;
  apiKey: string;
  model: string;
  temperature: number;
  maxTokens: number;
  systemPrompt: string;
}

export interface AiAgentConfig {
  /** Which secrets are saved on the server (it never sends them back): the last four characters, or true. */
  __savedSecrets?: Record<string, string | true>;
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

// ── Messaging Channels types ──────────────────────────────────────────────────

export type MessagingChannel = 'whatsapp' | 'messenger' | 'instagram' | 'webchat';

export interface WhatsAppChannelConfig {
  /** Which secrets are saved on the server (it never sends them back): the last four characters, or true. */
  __savedSecrets?: Record<string, string | true>;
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
  /** Which secrets are saved on the server (it never sends them back): the last four characters, or true. */
  __savedSecrets?: Record<string, string | true>;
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
  /** Which secrets are saved on the server (it never sends them back): the last four characters, or true. */
  __savedSecrets?: Record<string, string | true>;
  enabled: boolean;
  instagramAccountId: string;
  accessToken: string;
  appSecret: string;
  webhookVerifyToken: string;
  welcomeMessage: string;
  aiEnabled: boolean;
  aiReplyMode: 'always' | 'away_only' | 'disabled';
}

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

export interface MessagingChannelsConfig {
  whatsapp: WhatsAppChannelConfig;
  messenger: MessengerChannelConfig;
  instagram: InstagramChannelConfig;
  webchat: WebChatConfig;
  updatedAt: string;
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

/**
 * Whole-table lead totals, computed by the database rather than by counting a
 * fully-loaded array in the browser.
 *
 * Every `leads.length` / `leads.filter(...).length` in the CRM is only correct
 * while the context holds all 26,878 rows, and holding them is what makes the
 * dashboard heavy. These are the same numbers from /admin/leads/stats — verified
 * against production to match the array-computed values exactly, bucket for
 * bucket, before any consumer was migrated onto them.
 */
export interface LeadStats {
  total: number;
  byStatus: Record<string, number>;
  assigned: number;
  unassigned: number;
  totalDealValue: number;
  /** Lead count per assigned sales rep id. The unassigned bucket is deliberately
   *  absent — it is reported once as `unassigned`, so summing this map and
   *  adding that figure cannot double-count. */
  byOwner: Record<string, {
    total: number;
    converted: number;
    /** Mean lead score, weighted by lead count — not an average of averages. */
    avgScore: number;
    /** Communication count per lowercased channel ('call', 'whatsapp', …). */
    comms: Record<string, number>;
  }>;
  /** Mean score across every visible lead, by the same formula the browser
   *  applies per lead — computed in SQL, checked against the JavaScript original
   *  on all 26,888 production rows. */
  avgScore: number;
  /** Communications logged against visible leads, all channels. */
  totalCommunications: number;
  /** Lead count per source. '' is the bucket for leads with no source set. */
  bySource: Record<string, number>;
  /** The last six calendar months, keyed 'YYYY-MM'. Months with no leads are
   *  absent rather than zero — the caller builds the axis, not this map. */
  byMonth: Record<string, { total: number; converted: number }>;
  /** Leads created today, by the database's own date, not a string prefix. */
  createdToday: number;
  /** Collection officers holding leads, for the rep filter («بعد السيلز … اسماء التحصيل»). */
  collectionHolders?: Array<{ id: string; name: string; count: number }>;
  /** Open leads by score band (≥70, 40–69, <40), for the performance page's «توزيع السكور». */
  scoreBands?: { high: number; mid: number; low: number };
}
/** GET /admin/reports/sales-performance — this month per rep, computed in SQL.
 *  email and commission are absent for a caller who holds only the performance
 *  key: pay is a different question from performance. */
export interface SalesPerformanceRow {
  id: string;
  name: string;
  role: string;
  email?: string;
  commission_rate?: number | null;
  commission_due?: number | null;
  total_leads: number;
  converted_leads: number;
  revenue_egp: number | string;
  payment_count: number;
  conversion_rate: number | null;
}
export interface SalesTeamPerformance {
  from: string;
  to: string;
  canSeePay: boolean;
  staff: SalesPerformanceRow[];
}

/** GET /admin/cx-performance — how the service team is doing, computed in SQL.
 *  What a ticket records is what the team is measured on; no subject and no
 *  customer name is part of this shape, which is what lets the performance key
 *  open the screen on its own. */
export interface CxPerformance {
  totals: {
    tickets: number; open: number; resolved: number; slaBreached: number; unassigned: number;
    avgFirstResponseMinutes: number | null; avgCsat: number | null; csatAnswers: number;
  };
  byStatus: { status: string; count: number }[];
  byAgent: {
    id: string | null; name: string; tickets: number; open: number; resolved: number;
    slaBreached: number; avgFirstResponseMinutes: number | null; avgCsat: number | null; csatAnswers: number;
  }[];
  inbox: { id: string | null; name: string; conversations: number; unread: number }[];
  canSeeDetail: boolean;
}

/** GET /admin/online-performance — the online team's figures, computed in SQL. */
export interface OnlinePerformance {
  totals: { clients: number; activeClients: number; leads: number };
  months: { month: string; clients: number; leads: number }[];
  byStaff: { id: string; name: string; role: string; clients: number; leads: number; converted: number }[];
  canSeeDetail: boolean;
}

/** GET /admin/daqqi-performance — how the Dokki team is doing, computed in SQL.
 *  Nothing here names a student: the figures travel and the rows stay, which is
 *  what lets one person see a team's performance without its department. */
export interface DaqqiPerformance {
  rounds: { total: number; active: number; finished: number; new: number };
  students: number;
  revenue: number;
  byInstructor: { id: string | null; name: string; rounds: number; active: number; students: number; revenue: number }[];
  byReception: { id: string | null; name: string; rounds: number; active: number; students: number }[];
  /** Whether this caller may also see the rounds themselves. False hides the
   *  schedule rather than drawing an empty one from an array they cannot load. */
  canSeeDetail: boolean;
}

/** GET /admin/leads/scored — the lead-scoring screen's rows and summary, with
 *  the score computed in SQL rather than per lead in the browser. */
export interface ScoredLeadsResult {
  /** Only as many rows as the screen shows, already sorted and filtered. */
  rows: (LeadItem & { score: number })[];
  /** How many leads match the filter, so the screen can say "50 of N". */
  total: number;
  /** The histogram, over the whole table rather than the current filter — the
   *  same population the browser charted. */
  distribution: { hot: number; warm: number; medium: number; cold: number };
  avgScore: number;
  /** Filter-dropdown options, likewise over the whole table so a filter can
   *  always be undone. */
  sources: string[];
  statuses: string[];
}

/** GET /admin/subscribers/stats — the subscriber counts a screen needs without
 *  holding the table. Scoped by the same rule as the subscriber list. */
export interface SubscriberStats {
  total: number;
  /** Count per branch. '' is the bucket for subscribers with no branch set. */
  byBranch: Record<string, number>;
  /** With ?overview=1: the clients who joined today (Cairo day)… */
  createdToday?: number;
  /** …and each course's clients, keyed by course id (active enrolments). */
  byCourse?: Record<string, number>;
  /** With ?branchFigures=1: per branch ('other' = no branch) — who joined today, today's paid payments, and the EGP today, this month and all time. */
  branchFigures?: Record<string, { todayNew: number; todayPayments: number; todayRevenueEgp: number; monthRevenueEgp: number; revenueEgp: number }>;
}

/** One rep's week, as counted by the database rather than by filtering the
 *  leads array in the browser. */
interface CrmScorecardRow {
  staffId: string;
  calls: number;
  wa: number;
  meetings: number;
  totalComms: number;
  followupsDone: number;
  newLeadsThisWeek: number;
  overdueOwn: number;
}

/** A lead nobody has touched for `daysSilent` days. A whole LeadItem, because
 *  the panel's reassign button saves the object straight back. */
interface CrmRedistCandidate {
  lead: LeadItem;
  lastDate: string;
  daysSilent: number;
}

/** GET /admin/leads/crm-insights — everything the three CRM workspace panels
 *  used to compute by scanning all 26k leads client-side. */
export interface CrmInsights {
  idleDays: number;
  /** Whole leads, but only those with a follow-up date inside the panel's
   *  window — 14 rows on production, not 26,887. */
  reminders: LeadItem[];
  /** «محدش كلمهم» and «وعدوا بالدفع», queued by the server (older APIs omit them). */
  untouched?: LeadItem[];
  promised?: LeadItem[];
  remindersCompletionRate: number;
  /** Each follow-up group's count over every lead in scope (the lists are a day's work). */
  reminderTotals?: { overdue: number; today: number; week: number; promised: number; untouched: number } | null;
  scorecard: CrmScorecardRow[];
  redistCandidates: CrmRedistCandidate[];
  /** Open (non-closed) lead count per rep, used to suggest the least-loaded
   *  new owner for an idle lead. */
  openLoadByRep: Record<string, number>;
}

