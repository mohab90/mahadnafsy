// The payment drafts «قاعدة العملاء» opens when its book button is pressed: what a client or a lead starts with. Pure, so what is pre-filled is tested.
import { createClientPaymentDraft } from '../../../lib/clientActionDrafts';
import { currencyForBranch } from '../../../lib/branchCurrency';
import { realCourseIds } from '../tabs/leads/leadCourseLabel';

type BookableSubscriber = { branch?: string | null; enrolledCourseIds?: string[] | null };
type BookableLead = { branch?: string | null; email?: string | null; interestedCourseIds?: string[] | null; enrolledCourseId?: string | null };

/** A client who already holds a course pays an instalment; a client with none books a new course. */
export function subscriberBookingDraft(sub: BookableSubscriber) {
  const bookingType: 'installment' | 'new_booking' = (sub.enrolledCourseIds || []).length > 0 ? 'installment' : 'new_booking';
  return { ...createClientPaymentDraft({ currency: currencyForBranch(sub.branch), courseId: '' }), bookingType };
}

/**
 * A lead starts on the first course they were interested in. realCourseIds() drops imported free-text course names (`raw:` entries),
 * which are display-only and would otherwise be pre-filled as a courseId.
 */
export function leadBookingDraft(lead: BookableLead) {
  const defaultCourseId = realCourseIds(lead.interestedCourseIds)[0] || lead.enrolledCourseId || '';
  return createClientPaymentDraft({
    courseId: defaultCourseId,
    currency: currencyForBranch(lead.branch),
    branch: lead.branch || '',
    email: lead.email || '',
  });
}
