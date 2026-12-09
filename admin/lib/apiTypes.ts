// The shapes the admin's API calls speak (lib/mysqlapi.ts holds the calls and the transport). Types only: nothing here runs.
export type AR = Record<string, unknown>;

/** «نظام المكافآت» (api/lib/bonusPlan.js): the institute's rules, kept as data. */
export interface BonusPlan {
  bookingWeights: { min: number; minIncluded: boolean; weight: number }[];
  bookingLadder: { bookings: number; amount: number }[];
  extraPerBooking: { from: number; to: number | null; amount: number }[];
  courseSalesBonusEnabled: boolean;
  /** The reps' ladder runs per month, or per half month (1–15 and 16 to the end), each half on the whole ladder. */
  salesPeriod?: 'MONTH' | 'HALF_MONTH';
}
/** A collector's level: from this much collected (EGP), a percentage of the month's whole or a fixed amount. */
export interface BonusLevel { from: number; kind: 'percent' | 'fixed'; value: number }
/** One of the owner's changes to a month's bonuses (api/lib/bonusAdjustments.js): who, when and why. */
export type BonusAdjustmentKind = 'EXCLUDE_BOOKING' | 'REASSIGN_BOOKING' | 'WEIGHT_BOOKING' | 'TOTAL_OVERRIDE' | 'ROUND_SPLIT' | 'ROUND_OVERRIDE' | 'COUNT_IN_MONTH';
export interface BonusAdjustment {
  id: string; year: number; month: number; kind: BonusAdjustmentKind; kindLabel: string; staffId: string | null; paymentId: string | null; toStaffId: string | null;
  weight: number | null; amount: number | null; splitDay: number | null; round?: number | null; reason: string; by: string | null; at: string; revokedAt?: string | null;
  client?: string | null; clientCode?: string | null; item?: string | null; staffName?: string | null; toStaffName?: string | null;
}
export type BonusBooking = {
  paymentId: string; client: string; clientCode: string; title: string; day: string; currency: string; price: number; priceEgp: number; weight?: number; computedWeight?: number; deskBonus?: number; round?: string | null;
  /** Paid in another month and counted in this one (COUNT_IN_MONTH): the day it was really paid. */
  movedIn?: { adjustmentId: string; staffId: string; paidDay: string };
  /** Paid in this month and counted in another (COUNT_IN_MONTH): the month ('YYYY-MM') it is counted in. */
  countedElsewhere?: { adjustmentId: string; staffId: string; month: string };
};
/** One round of a rep's month: its dates, the weighted bookings, the bonus (the owner's figure when set, the plan's beside it). */
export interface BonusRound {
  round: number; label: string; from: string | null; to: string | null; bookings: number; amount: number; computedAmount: number;
  override: { id: string; amount: number; reason: string; by: string | null } | null;
}
/** GET /admin/hr/monthly-bonuses — every employee on a scheme and how their month's bonus is made up (api/lib/monthlyBonuses.js). */
export interface MonthlyBonuses {
  year: number; month: number; from: string; to: string; total: number; computedTotal: number;
  /** The day the second round starts for every rep this month (the 16th unless the owner set another). */
  splitDay: number; plan: { salesPeriod?: 'MONTH' | 'HALF_MONTH' };
  adjustments: BonusAdjustment[];
  /** This month's own bookings the owner counted in another month (not in any rep's count here). */
  movedOut?: (BonusBooking & { staffName: string | null })[];
  employees: {
    staffId: string; name: string; role: string; scheme: string; schemeLabel: string; total: number; summary: string;
    computedTotal: number; override: { id: string; amount: number; reason: string; by: string | null; at: string } | null;
    excludedBookings: BonusBooking[]; adjustments: string[];
    /** The day this rep's second round starts (the 16th unless the owner set another); null when the plan is monthly or the employee is not a rep. */
    splitDay: number | null; splitSource: 'rep' | 'month' | 'default' | null;
    ladder: { bookings: number; amount: number; tier: { bookings: number; amount: number } | null; extraBookings: number; extraAmount: number; firstTarget: number | null;
      rounds?: BonusRound[] } | null;
    collection: { amount: number; collected: number; payments: number; level: BonusLevel | null } | null;
    deskBonus: number | null;
    bookings: BonusBooking[];
  }[];
}

/** A first payment of the month before or after, that can be counted in the month asked for. */
export interface LateBooking {
  paymentId: string; client: string; clientCode: string; title: string; day: string; month: string; priceEgp: number; weight: number;
  repId: string | null; repName: string | null; countedIn: string | null;
}
/** GET /admin/hr/staff/:id/round-progress — a rep's current round. */
export type RoundProgress = { onRounds: false; scheme: string } | {
  onRounds: true; scheme: string; month: string; today: string; halfMonths: boolean; firstTarget: number | null;
  current: BonusRound & { stepReached: { bookings: number; amount: number } | null; nextStep: { bookings: number; amount: number; remaining: number } | null; nextBookingWorth: number | null };
  previous: BonusRound[]; monthBookings: number; monthTotal: number;
};
/** The payroll month sheet's bonus figures of one employee (attendance summary → bonus_plan). */
export interface SheetBonusPlan {
  scheme: string; schemeLabel: string; halfMonths: boolean; splitDay: number | null; splitSource: 'rep' | 'month' | 'default' | null;
  rounds: BonusRound[] | null; collection: { collected: number; amount: number; from: number | null } | null; deskBonus: number | null;
  computedTotal: number; total: number; totalOverride: { id: string; amount: number; reason: string; by: string | null } | null;
}

/** POST /admin/hr/collection-sheet-reconciliation — the collection employees' sheet against the system's payments (api/lib/collectionSheetReconcile.js). */
export type CollectionCategory = 'FOUND_SAME' | 'OTHER_EMPLOYEE' | 'TYPE_MISMATCH' | 'DIFFERENT' | 'NOT_IN_SYSTEM' | 'UNPAID_IN_SYSTEM' | 'NOT_REGISTERED';
export interface CollectionSheetReport {
  month: string; from: string; to: string;
  totals: Record<CollectionCategory | 'rows' | 'TYPE_FLAGS' | 'outsideMonth' | 'missingFromSheet' | 'systemPayments' | 'sheetAmount' | 'systemAmount', number>;
  tabs: { tab: string; employee: { id: string; name: string } | null; ambiguous: string[] }[];
  rows: { tab: string; rowNumber: number; name: string; phones: string[]; senderPhones: string[]; text: string; kinds: string[]; amount: number; day: string | null; category: CollectionCategory;
    flags: string[]; notes: string[]; diffs?: { field: string; sheet: unknown; system: unknown; gap?: number | null }[];
    client: { code: string; name: string; by: string } | null; payments: { day: string; amountEgp: number; type: string; staff: { name: string } | null }[] }[];
  missingFromSheet: { employee: { name: string } | null; employeeHasTab: boolean; client: string; clientCode: string; day: string; amountEgp: number; type: string; title: string | null; claimedByTab: string | null }[];
  perCollector: { tab: string; employee: { id: string; name: string } | null; rows: number; counts: Record<CollectionCategory, number>; sheetTotal: number; sheetOutsideMonth: number;
    systemTotal: number; systemPayments: number; difference: number | null; missingFromTab: { count: number; amount: number }; reasons: { kind: string; label: string; rows: number; amount: number }[] }[];
  unreadable: { tab: string; rowNumber: number; reason: string }[];
}

/** POST /admin/hr/sales-sheet-reconciliation — the owner's sales sheet against the system (api/lib/salesSheetReconcile.js). */
export type SheetCategory = 'MATCHED' | 'DIFFERENT' | 'REFUNDED' | 'VOIDED' | 'NO_PAID_BOOKING' | 'NOT_REGISTERED' | 'OTHER_REP';
export interface SalesSheetReport {
  month: string; from: string; to: string;
  totals: Record<SheetCategory | 'rows' | 'missingFromSheet' | 'systemBookings', number>;
  tabs: { tab: string; staff: { id: string; name: string } | null; ambiguous: string[] }[];
  rows: { tab: string; rowNumber: number; name: string; phones: string[]; course: string; day: string | null; price: number; category: SheetCategory;
    client: { code: string; name: string; by: string } | null; diffs: { field: string; sheet: unknown; system: unknown; gap?: number; note?: string }[]; notes: string[];
    system: { title?: string; agreed?: number; rep?: { name: string } | null } | null }[];
  missingFromSheet: { owner: { name: string } | null; ownerHasTab: boolean; client: string; clientCode: string; item: string; day: string; priceEgp: number }[];
  perRep: { tab: string; sheetMarker: { day: number | null; overlap: number; note: string | null }; systemSplit: number;
    staff: { id: string; name: string; firstTarget: number | null; scheme: string } | null; rows: number; rowsByRound: Record<string, number>; counts: Record<SheetCategory, number>;
    sheet: { byMarker: { bookings: number; amount: number }; byDate: { amount: number }; byFirstTarget: Record<string, number> };
    system: { bookings: number; amount: number; total: number; onScheme: boolean; splitDay: number } | null; difference: number | null; reasons: { kind: string; label: string; rows: number; weight: number }[] }[];
  unreadable: { tab: string; rowNumber: number; reason: string }[];
}

/** GET /admin/finance/revenue-breakdown — the paid payments' own EGP by type, by course (top 30), by month (twelve) and, for the asked month, by box. */
export interface RevenueBreakdown {
  month: string;
  byType: Record<'course' | 'bundle' | 'consultation' | 'certificate' | 'book' | 'carneh' | 'other', number>;
  byCourse: Array<{ id: string; title: string; online: number; manual: number; total: number }>;
  monthly: Array<{ month: string; online: number; manual: number }>;
  online: number;
  channels: Record<string, number>;
}

/** GET /admin/orders/page — one page of «الطلبات والمدفوعات» (rows shaped like GET /admin/orders), what the tab and the filters count, and the whole book's head figures. */
export interface OrdersPage {
  tab: 'review' | 'accepted' | 'failed';
  page: number;
  pageSize: number;
  rows: AR[];
  total: number;
  /** Amounts of the tab's rows under the filters, per currency (the screen converts at its rates). */
  totals: Record<'EGP' | 'SAR' | 'USD', number>;
  counts: Record<'review' | 'accepted' | 'failed', number>;
  stats: {
    total: number; paid: number; pending: number; failed: number; refunded: number;
    revenue: Record<'EGP' | 'SAR' | 'USD', number>;
    /** each day and the month per currency, and `egp`: every payment at its own pound value, as the management page and the accounts add them */
    daily: Array<{ day: string; egp?: number } & Record<'EGP' | 'SAR' | 'USD', number>>;
    today: { day: string } & Record<'EGP' | 'SAR' | 'USD', number>;
    month: { egp?: number } & Record<'EGP' | 'SAR' | 'USD', number>;
  };
  facets: { staff: string[]; methods: string[]; methodChannels?: Record<string, string>; branches?: string[] };
}

/** GET /admin/leads/segments — the audience a set of filters picks out: its size, its first rows, the two drop-downs' lists, and the leads in scope. */
export interface LeadSegment {
  total: number;
  /** The count stopped at 10,000: the audience is at least that big. */
  capped?: boolean;
  base: number;
  rows: Array<{ id: string; name: string; phone: string; status: string; source: string; score: number; createdAt: string }>;
  facets: { statuses: Array<{ value: string; count: number }>; sources: Array<{ value: string; count: number }> };
}

/** One page of expenses and the figures over all of them: how many match, what they add up to per currency, and the whole scope's amounts by category label. */
export interface ExpensesPage {
  rows: AR[];
  total: number;
  filteredTotals: Array<{ currency: string; amount: number }>;
  byCategory: Array<{ category: string; currency: string; amount: number }>;
}

// ── Messaging channels ────────────────────────────────────────────────────────
export type MessagingChannelKind = 'whatsapp' | 'messenger';
export type MessagingChannelStatus = 'pending' | 'connected' | 'disconnected' | 'error';

export interface RegistrationItem {
  id: string;
  email: string | null;
  phone: string | null;
  name: string | null;
  created_at: string;
  /** 'محلي' (Egyptian mobile) | 'دولي' (kept its own country code) | null (no usable phone) */
  origin: 'محلي' | 'دولي' | null;
}

export interface MessagingChannel {
  id: string;
  kind: MessagingChannelKind;
  provider: 'meta' | 'green-api' | 'wapilot' | 'messenger';
  /** null = the company's own channel; otherwise the employee who owns it */
  owner_staff_id: string | null;
  ownerName?: string | null;
  label: string;
  display_number: string | null;
  status: MessagingChannelStatus;
  last_verified_at: string | null;
  last_error: string | null;
  is_default: 0 | 1;
  is_active: 0 | 1;
  daily_send_limit: number;
  sent_today: number;
  sent_today_date: string | null;
  isConnected: boolean;
  /** Whether credentials are stored — never what they are. */
  hasCredentials: boolean;
  /** The identifiers saved with them (not secrets), and the last four characters of the token, so an edit form is not blank. */
  credentialHints?: { metaPhoneId?: string; metaWabaId?: string; pageId?: string; instanceId?: string; instance?: string; secretTail?: string } | null;
}

export interface WapilotInstance {
  uniqueName: string;
  name: string;
  status: string;
  number: string | null;
  displayName: string | null;
  subscriptionStatus: string | null;
  /** A lapsed subscription stops delivery while the session still reports WORKING. */
  subscriptionEndsAt: string | null;
}

export interface MessagingChannelInput {
  kind: MessagingChannelKind;
  provider: string;
  label: string;
  displayNumber?: string;
  credentials?: Record<string, string>;
  ownerStaffId?: string | null;
  dailySendLimit?: number;
  makeDefault?: boolean;
}

export interface WhatsappCampaign {
  id: string;
  name: string;
  message_template: string;
  channel_id: string | null;
  audience: 'leads' | 'subscribers' | 'all' | 'manual' | 'segment';
  audience_filter: Record<string, unknown>;
  throttle_per_minute: number;
  status: 'draft' | 'scheduled' | 'sending' | 'sent' | 'failed' | 'cancelled';
  scheduled_at: string | null;
  sent_at: string | null;
  recipient_count: number;
  sent_count: number;
  fail_count: number;
  skipped_count: number;
  /** WhatsApp's receipts and the customer writing back after the send. */
  delivered_count?: number;
  read_count?: number;
  replied_count?: number;
  template_name?: string | null;
  template_language?: string | null;
  variables?: string[];
  created_at: string;
}

export interface WhatsappCampaignInput {
  name: string;
  messageTemplate: string;
  audience?: WhatsappCampaign['audience'];
  audienceFilter?: Record<string, unknown>;
  channelId?: string | null;
  throttlePerMinute?: number;
  scheduledAt?: string | null;
  // An approved Meta template; params fill its {{1}}, {{2}}… in order.
  templateName?: string | null;
  templateLanguage?: string | null;
  templateParams?: string[];
}

export interface WhatsappCampaignPreview {
  recipientCount: number;
  skippedCount: number;
  capReached: boolean;
  estimatedMinutes: number;
  samples: { name: string | null; phone: string; message: string }[];
  skipReasons: { name: string | null; phone: string; reason: string }[];
}

export interface WhatsappCampaignRecipient {
  id: string;
  subject_type: 'lead' | 'subscriber' | 'manual';
  phone: string;
  name: string | null;
  status: 'queued' | 'sent' | 'failed' | 'skipped';
  skip_reason: string | null;
  delivery_status: string | null;
  provider_status: string | null;
  last_error: string | null;
  delivered?: number | boolean | null;
  was_read?: number | boolean | null;
  replied?: number | boolean | null;
}

// ── Shared inbox ──────────────────────────────────────────────────────────────
export interface InboxConversation {
  lead_id: string | null;
  subscriber_id: string | null;
  name: string | null;
  phone: string | null;
  psid: string | null;
  last_at: string;
  last_message: string | null;
  last_direction: 'IN' | 'OUT';
  inbound_count: number;
  /** false once 24h have passed since the customer last wrote — Meta rejects plain text after that */
  messengerWindowOpen: boolean;
}

export type ExtraStage = 'new' | 'printing' | 'office' | 'at_branch' | 'shipped' | 'delivered' | 'returned';
export interface ExtraRequestRow {
  id: string;
  subscriberId: string | null;
  subscriberName: string;
  subscriberPhone: string;
  clientCode: string | null;
  kind: 'carnet' | 'book' | 'attestation';
  title: string | null;
  amount: number;
  currency: string;
  status: string;
  date: string;
  method: string | null;
  takenBy: string | null;
  branch: string | null;
  note: string | null;
  /** Where it is (30 Nov 2026): 'new' until its first move; the stages this one goes through; and whether the client's photo is on file (a carnet needs it). */
  stage: ExtraStage; stages: ExtraStage[]; dokki: boolean; photo: boolean;
  shippingAddress: string | null; governorate: string | null; shippedAt: string | null; deliveredAt: string | null;
  lastChange: { status: string; from: string | null; by: string; at: string } | null;
}

export interface InboxMessage {
  id: string;
  type: 'WHATSAPP' | 'MESSENGER' | string;
  direction: 'IN' | 'OUT';
  date: string;
  notes: string;
  staff_name: string | null;
  channel_label: string | null;
}

// ── Moved here from mysqlapi.ts ──
export type PulseFigures = {
  bookings: number; installments: number; moneyEgp: number; newLeads: number; contacts: number;
  calls: number; whatsapp: number; followUpsDue: number; followUpsOverdue: number;
};
/** One period of an employee's target (api/lib/myTarget.js periodOf): a sales round, or a collector's month. */
export type TargetPeriod = {
  label: string; from: string; to: string; state: 'done' | 'current' | 'upcoming';
  target: number; achieved: number; pct: number | null; remaining: number;
  days: number; dayIn: number | null; daysLeft: number; perDay: number;
  milestone: 50 | 80 | 100 | null; bonus: number; bonusAtTarget: number;
};
/** The signed-in employee's target (GET /api/staff/my-target): bookings for a sales rep's rounds, money for a collector's month. */
export type MyTarget = { hasTarget: false } | {
  hasTarget: true; unit: 'bookings' | 'egp'; scheme: string; today: string;
  current: TargetPeriod; periods: TargetPeriod[]; previous: TargetPeriod[];
  next: { at: number; left: number; bonus: number } | null;
  /** Recorded this month and not counted yet: still with the accounts desk, or sent back by it (api/lib/myTarget.js). */
  notCounted?: { waiting: number; waitingEgp: number; refused: number };
  levels?: { from: number; kind: string; value: number; bonus: number }[];
};

/** A rep's own month, today, target and latest events — «إحصائياتي». */
export type SalesPulse = {
  today: string; monthStart: string; dayOfMonth: number; daysInMonth: number;
  month: PulseFigures; todayFigures: PulseFigures;
  /** The rep's target as their bonus counts it (api/lib/myTarget.js), the same as «أدائي». */
  goal: MyTarget;
  streak: number;
  bestDay: { day: string; bookings: number; moneyEgp: number } | null;
  recent: Array<{ kind: 'booking' | 'installment' | 'refund' | 'lead'; id: string; at: string; day?: string; name: string; item?: string; amountEgp?: number }>;
};

/** One round of «جدول الدقي» — the schedule a rep can sell, never who sits in it. */
export type SalesScheduleRound = {
  id: string; code: string; branch: string; courseId: string; courseTitle: string; instructorId: string; instructorName: string; receptionName: string;
  dayOfWeek: string; timeSlot: string; room: string; startDate: string;
  /** 0 = not started yet; 1 or 2 = the lecture it is on. */
  lecture: number;
  nextSession: string | null;
};


export type CourseDocumentTier = 'FREE' | 'FIRST_PAYMENT' | 'EIGHTY_PERCENT';
export interface CourseDocument { tier: CourseDocumentTier; title: string; fileName: string; size: number; updatedAt: string; originalSize?: number | null; onDrive?: boolean }


/**
 * Staff-built tabs, per section. Kept structural rather than importing the
 * page's type: lib/ is below pages/ and must not depend upwards on it. The
 * page normalises what comes back regardless, so the shape here only has to be
 * honest about the transport.
 */
export type SectionTabsWire = Record<string, Array<{
  id: string;
  label: string;
  source: string | null;
  sections: Record<string, boolean>;
}>>;

