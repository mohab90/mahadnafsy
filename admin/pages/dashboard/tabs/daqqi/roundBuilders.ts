import { isCoursePayment } from '../../../../lib/agreedPrice';
import type { DaqqiRound, PaymentHistoryEntry, SubscriberItem } from '../../../../types';
import type { DaqqiDraftType } from './daqqiScheduleUtils';

/**
 * What a client has paid in pounds towards a course. A refunded payment keeps its row and its positive amount, and a pending one is a receipt nobody has approved yet:
 * counting either as collected told reception «متبقي 0» for a client who has paid nothing. `courseId` narrows it to one course (a payment with no course counts for any).
 */
export function paidTowardsCourse(paymentHistory: PaymentHistoryEntry[] | undefined, courseId?: string): number {
  return (paymentHistory || []).reduce((sum, p) => (
    p.currency === 'EGP' && (!p.status || p.status === 'paid') && isCoursePayment(p) && (!courseId || !p.courseId || p.courseId === courseId) ? sum + Number(p.amount) : sum
  ), 0);
}

type Named = { id: string; name: string };
type Room = { name: string };

/** A round as the form describes it, before the server gives it a code. */
export function buildNewRound(draft: DaqqiDraftType, instructors: Named[], staff: Named[], rooms: Room[]): DaqqiRound {
  const instructor = instructors.find(t => t.id === draft.instructorId);
  const reception = staff.find(s => s.id === draft.receptionId);
  const room = rooms.find(r => r.name === draft.roomId);
  return {
    id: `daqqi-${Date.now()}`, code: '', // Server assigns code from DB to avoid UNIQUE KEY conflict
    courseId: draft.courseId, instructorId: draft.instructorId,
    instructorName: instructor?.name || '', receptionId: draft.receptionId,
    receptionName: reception?.name || '', dayOfWeek: draft.dayOfWeek,
    startDate: draft.startDate, timeSlot: draft.timeSlot,
    room: draft.roomId.trim() || undefined,
    roomId: draft.roomId.trim() || undefined, roomName: room?.name || draft.roomId.trim() || undefined,
    status: 'new', attendees: [],
    createdAt: new Date().toISOString(),
  };
}

/** The new attendees of a round that has just been made: each with what they have paid. */
export function attendeesOf(subscribers: SubscriberItem[]) {
  return subscribers.map(s => ({ subscriberId: s.id, name: s.name, phone: s.phone, bookedAt: s.createdAt, amountPaid: paidTowardsCourse(s.paymentHistory) }));
}

/** The round with the edit form's fields applied. */
export function applyEditDraft(round: DaqqiRound, draft: DaqqiDraftType, instructors: Named[], staff: Named[], rooms: Room[]): DaqqiRound {
  const instructor = instructors.find(t => t.id === draft.instructorId);
  const reception = staff.find(s => s.id === draft.receptionId);
  const room = rooms.find(r => r.name === draft.roomId);
  return {
    ...round,
    courseId: draft.courseId,
    instructorId: draft.instructorId,
    instructorName: instructor?.name || '',
    receptionId: draft.receptionId,
    receptionName: reception?.name || '',
    dayOfWeek: draft.dayOfWeek,
    startDate: draft.startDate,
    timeSlot: draft.timeSlot,
    // Empty string, not undefined, so clearing the hall actually clears it —
    // the API reads '' as "no room", while a dropped key would leave the old
    // one in place and the round would keep holding a hall nobody chose.
    room: draft.roomId.trim(),
    roomId: draft.roomId.trim() || undefined,
    roomName: room?.name || draft.roomId.trim() || undefined,
  };
}
