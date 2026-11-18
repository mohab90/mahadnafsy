// «قوائم انتظار الكورسات»: the words, the three actions a status allows, what the manual add needs, the line after a status change and the figures of the header.
// Pure, so each is tested (api/tests/courseWaitlistModelPinned.test.js).
export type WaitlistStatus = 'waiting' | 'notified' | 'enrolled' | 'cancelled';

export interface WaitlistEntry {
  id: string; subscriber_id: string | null; name: string | null; email: string | null; phone: string | null;
  position: number; status: WaitlistStatus; notified_at: string | null; client_code: string | null; created_at: string;
}
export type WaitlistReply = { waitlist: WaitlistEntry[]; enrolled: number; max_students: number | null; available_spots: number | null };

export const STATUS_LABELS: Record<WaitlistStatus, string> = {
  waiting: 'في الانتظار', notified: 'تم الإشعار', enrolled: 'مُسجَّل', cancelled: 'ملغى',
};
export const STATUS_COLORS: Record<WaitlistStatus, string> = {
  waiting: 'bg-amber-100 text-amber-800', notified: 'bg-blue-100 text-blue-800',
  enrolled: 'bg-emerald-100 text-emerald-800', cancelled: 'bg-gray-100 text-gray-500',
};
const own = (map: Record<string, string>, key: string, fallback: string) => (Object.prototype.hasOwnProperty.call(map, key) ? map[key] : fallback);
/** A status the screen has no word for (a newer server) reads as it is, never blank. */
export const statusLabel = (status: string): string => own(STATUS_LABELS, status, status);
export const statusColor = (status: string): string => own(STATUS_COLORS, status, 'bg-gray-100 text-gray-500');

/** What a row offers: notify while waiting or already notified, enrol and cancel unless already there. */
export const actionsFor = (status: string) => ({
  notify: status === 'waiting' || status === 'notified',
  enroll: status !== 'enrolled',
  cancel: status !== 'cancelled',
});

/** The reply of the server as the screen holds it: no list is an empty list, no number is zero or «no limit». */
export function readReply(data: Partial<WaitlistReply> | null | undefined) {
  return {
    entries: Array.isArray(data?.waitlist) ? data.waitlist : [],
    enrolled: data?.enrolled ?? 0,
    maxStudents: data?.max_students ?? null,
    availableSpots: data?.available_spots ?? null,
  };
}
export const waitingCount = (entries: Pick<WaitlistEntry, 'status'>[]): number => entries.filter(e => e.status === 'waiting').length;
export const enrolledText = (enrolled: number, maxStudents: number | null): string => `${enrolled}${maxStudents != null ? ` / ${maxStudents}` : ''}`;

export type AddDraft = { name: string; email: string; phone: string };
/** A name and at least one way to reach them; spaces are nothing. */
export function addRequest(draft: AddDraft): { error: string } | { payload: { name: string; email: string | null; phone: string | null } } {
  if (!draft.name.trim() || (!draft.email.trim() && !draft.phone.trim())) return { error: 'أدخل الاسم وبريد إلكتروني أو رقم هاتف' };
  return { payload: { name: draft.name.trim(), email: draft.email.trim() || null, phone: draft.phone.trim() || null } };
}

/**
 * The line after a status change. Only claim a notice was sent when the server says it queued something: an entry with a phone and no email is legitimate,
 * and this used to report success and mark them contacted with nothing sent.
 */
export function statusMessage(status: WaitlistStatus, alsoNotify: boolean, result: { notified?: boolean } | null | undefined): { type: 'success' | 'error'; text: string } {
  if (!alsoNotify) return { type: 'success', text: `تم تحديث الحالة إلى: ${statusLabel(status)}` };
  return result?.notified ? { type: 'success', text: 'تم إرسال إشعار توفر مقعد' } : { type: 'error', text: 'لا يوجد بريد إلكتروني لهذا الاسم — تواصل معه يدويًا' };
}
