/**
 * What a lead's status means, for every screen — the browser half of
 * api/lib/leadStatuses.js, kept identical by api/tests/leadStatusVocabulary.test.js.
 *
 * Before this, «closed» was written out by hand in a dozen places and no two
 * agreed: one screen counted a wrong number as still open, the HR report
 * counted «مغلق» as a sale, offboarding handed a colleague the leads that had
 * said no. A screen that needs one of these questions answered asks here.
 */

/** Every status a lead can be set to. */
export const LEAD_STATUSES = [
  'new', 'contacted', 'interested', 'interested_booking', 'interested_followup',
  'not_interested', 'not_interested_hidden', 'no_answer', 'no_answer_wa',
  'no_answer_nowa', 'wrong_number', 'closed', 'converted', 'lost', 'won',
  'unqualified', 'disqualified', 'archived', 'postpone_month', 'with_colleague', 'other',
] as const;

/** A lead in one of these is finished: nobody follows it up, it is never stale, it is not redistributed. */
export const TERMINAL_LEAD_STATUSES: ReadonlySet<string> = new Set([
  'converted', 'lost', 'won', 'closed', 'not_interested', 'not_interested_hidden',
  'wrong_number', 'unqualified', 'disqualified', 'archived',
]);

/** A sale. «مغلق» (closed) is not one: it ends the lead without a booking. */
export const CONVERTED_LEAD_STATUSES: ReadonlySet<string> = new Set(['converted', 'won']);

/** Any shade of interested, however finely the desk recorded it. */
export const INTERESTED_LEAD_STATUSES: ReadonlySet<string> = new Set([
  'interested', 'interested_booking', 'interested_followup',
]);

const norm = (status: unknown) => String(status ?? '').trim().toLowerCase();

/** Still worth a salesperson's time. */
export const isOpenLeadStatus = (status: unknown) => !TERMINAL_LEAD_STATUSES.has(norm(status));
export const isConvertedLeadStatus = (status: unknown) => CONVERTED_LEAD_STATUSES.has(norm(status));
export const isInterestedLeadStatus = (status: unknown) => INTERESTED_LEAD_STATUSES.has(norm(status));

/**
 * Each status in Arabic, as the lead screens write it (admin/pages/dashboard/dashboardShared.tsx crmStatusLabels). A widget that drew a status
 * from its own short list showed the rest raw — «آخر النشاطات» on the staff home read «not_interested» and «no_answer_wa» (live test, 18 Dec 2026).
 */
export const LEAD_STATUS_LABEL_AR: Readonly<Record<(typeof LEAD_STATUSES)[number], string>> = {
  new: 'جديد', contacted: 'تم التواصل', interested: 'مهتم', interested_booking: 'مهتم بالحجز', interested_followup: 'مهتم ومتابعة',
  not_interested: 'مش مهتم', not_interested_hidden: 'مش مهتم ومخفي', no_answer: 'لا يرد', no_answer_wa: 'لا يرد وبعتله واتس',
  no_answer_nowa: 'لا يرد ومفيش واتس', wrong_number: 'الرقم غلط/مقفول', closed: 'مغلق', converted: 'تحول لمشترك', lost: 'مفقود', won: 'اشترك',
  unqualified: 'غير مؤهل', disqualified: 'مستبعد', archived: 'مؤرشف', postpone_month: 'هيأجل أكثر من شهر', with_colleague: 'مع زميل آخر', other: 'أخرى',
};

/** A status in Arabic; never the raw code: an unknown one reads «حالة أخرى», none reads «—». */
export function leadStatusLabel(status: unknown): string {
  const key = norm(status);
  if (!key) return '—';
  return (LEAD_STATUS_LABEL_AR as Record<string, string>)[key] || 'حالة أخرى';
}
