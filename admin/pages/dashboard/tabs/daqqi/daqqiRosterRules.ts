// The Dokki schedule's decisions about people and money, apart from the screen that asks the questions: whether a new round may start, what a placement («تسكين») must
// be asked before it is made, whether a transfer is possible, and the words after a payment or a new client. Pure, so each is tested (api/tests/daqqiRosterRulesPinned.test.js).
import type { DaqqiRound } from '../../../../types';

type Seated = { subscriberId: string };
type RoundLike = { id: string; code: string; courseId: string; status: string; attendees: Seated[] };

/** A round needs its course, its instructor, its reception and its first day before the clients are chosen. */
export const createRoundBlocker = (draft: { courseId?: string; instructorId?: string; receptionId?: string; startDate?: string }): string | null =>
  (!draft.courseId || !draft.instructorId || !draft.receptionId || !draft.startDate ? 'الرجاء تعبئة جميع الحقول المطلوبة.' : null);

export type Placement =
  | { stop: string; tone: 'error' | 'info' }
  | { stop?: undefined; questions: string[] };

/**
 * What placing a client in a round says before it writes anything. Nothing chosen, or no such client or round, is an error; a client already in the round is told so (it used to
 * do nothing at all, which read as a broken button). Otherwise the questions to ask, in order: a finished round first, then a second open round for the same course — a client
 * placed silently in two rounds of one course was the other half of «تسكين بيعمل مشاكل». The desk stops at the first «no».
 */
export function placementPlan(
  subscriberId: string | null, targetRoundId: string, subscriber: { id: string; name: string } | undefined, rounds: RoundLike[],
): Placement {
  if (!subscriberId || !targetRoundId) return { stop: 'اختر العميل والروند أولاً.', tone: 'error' };
  const round = rounds.find(r => r.id === targetRoundId);
  if (!subscriber || !round) return { stop: 'تعذر العثور على العميل أو الروند.', tone: 'error' };
  if (round.attendees.find(a => a.subscriberId === subscriberId)) return { stop: `${subscriber.name} مُسكَّن بالفعل في روند ${round.code}.`, tone: 'info' };
  const questions: string[] = [];
  if (round.status === 'finished') questions.push(`روند ${round.code} منتهي. تسكين ${subscriber.name} فيه؟`);
  const otherRound = rounds.find(r => r.id !== round.id && r.courseId === round.courseId && r.status !== 'finished' && r.attendees.some(a => a.subscriberId === subscriberId));
  if (otherRound) questions.push(`${subscriber.name} مُسكَّن بالفعل في روند ${otherRound.code} لنفس الكورس. تسكينه في روند إضافي (${round.code})؟`);
  return { questions };
}

/** A transfer needs the two rounds and the client in the first one; anything else changes nothing and says nothing. */
export const canTransfer = (rounds: Array<{ id: string; attendees: Seated[] }>, subscriberId: string, fromRoundId: string, toRoundId: string): boolean => {
  const from = rounds.find(r => r.id === fromRoundId);
  const to = rounds.find(r => r.id === toRoundId);
  return Boolean(from && to && from.attendees.some(a => a.subscriberId === subscriberId));
};

/** The line after a desk payment: «sent for review» when the server held any part of it, else «recorded and confirmed». */
export const paymentOutcome = (waitingForReview: boolean): { type: 'info' | 'success'; text: string } =>
  (waitingForReview
    ? { type: 'info', text: 'تم إرسال الدفعة للمراجعة ✓ — بانتظار تأكيد المحاسب أو خدمة العملاء' }
    : { type: 'success', text: 'تم تسجيل الدفعة واتأكدت على طول.' });

/** The line after adding a client at the desk: with its payment held for review, paid, or only added — and what the housing said, if anything. */
export function newClientOutcome(result: { approvalRequired?: boolean; paid?: boolean }, housing: { warning?: boolean; text: string }): { type: 'info' | 'success'; text: string } {
  const base = result.approvalRequired
    ? 'تم إضافة العميل وإرسال الدفعة للمراجعة ✓ — بانتظار موافقة المدير'
    : result.paid ? 'تم إضافة العميل وتسجيل الدفعة بنجاح.' : 'تم إضافة العميل بنجاح.';
  return { type: result.approvalRequired || housing.warning ? 'info' : 'success', text: base + housing.text };
}

/** The round with its first day moved; every other field is as it was. */
export const withStartDate = (round: DaqqiRound, startDate: string): DaqqiRound => ({ ...round, startDate });
