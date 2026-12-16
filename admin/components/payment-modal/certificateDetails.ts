import { englishNameProblem } from '../../lib/bookingIdentity';
import { cairoDaysAhead } from '../../../shared/cairoDate';

/**
 * What an additional certificate asked for by an employee must carry (23 Nov 2026, the owner): the client's name in English (Latin, two words at least) and the course's start and end
 * dates. The same words as the server's (api/lib/certificateRequestDetails.js), said before anything is sent; the server checks again. A course that has not
 * started yet is accepted (13 Dec 2026, the owner): the certificate waits for the start before it goes to the authority.
 */
export function certificateDetailsProblem(input: { nameEn?: string; startDate?: string; endDate?: string }, today: string): string {
  const name = (input.nameEn || '').trim();
  if (!name) return 'اكتب اسم العميل بالإنجليزي (اسمين على الأقل)';
  const english = englishNameProblem(name);
  if (english) return english;
  const start = (input.startDate || '').trim();
  const end = (input.endDate || '').trim();
  if (!start) return 'اكتب تاريخ بداية الكورس';
  if (!end) return 'اكتب تاريخ نهاية الكورس';
  if (end < start) return 'تاريخ نهاية الكورس لازم يكون بعد بدايته';
  if (end > cairoDaysAhead(366, `${today}T12:00:00Z`)) return 'تاريخ نهاية الكورس بعيد قوي — راجعه';
  return '';
}

/**
 * What a payment for a NEW certificate request sends besides its type: the English name and the course's two dates the desk typed (26 Nov 2026: the
 * dialog asked for the dates and every save path dropped them, so the server refused «اكتب تاريخ بداية الكورس» after the rep had typed them). Empty
 * values are left out; the server checks what is required.
 */
export function certificateRequestFields(draft: { nameEn?: string; courseStartDate?: string; courseEndDate?: string }): {
  nameEn?: string; courseStartDate?: string; courseEndDate?: string;
} {
  return {
    ...(draft.nameEn?.trim() ? { nameEn: draft.nameEn.trim() } : {}),
    ...(draft.courseStartDate ? { courseStartDate: draft.courseStartDate } : {}),
    ...(draft.courseEndDate ? { courseEndDate: draft.courseEndDate } : {}),
  };
}

/** Whether the dialog's added rows hold a certificate to be paid (a new request: its course is the one chosen above). */
export const hasExtraCertificate = (draft: { extraItems?: Array<{ type: string; certType?: string; amount?: string | number }> }): boolean =>
  (draft.extraItems || []).some(item => item.type === 'certificate' && !!item.certType && Number(item.amount) > 0);

/** An added certificate row: a new request for the course (or track, «bundle:<id>») chosen above, with the dialog's name and dates. */
export function extraCertificateFields(draft: { courseId?: string; nameEn?: string; courseStartDate?: string; courseEndDate?: string }): {
  courseId?: string; bundleId?: string; nameEn?: string; courseStartDate?: string; courseEndDate?: string;
} {
  const target = draft.courseId || '';
  const course = !target ? {} : target.startsWith('bundle:') ? { bundleId: target.slice('bundle:'.length) } : { courseId: target };
  return { ...course, ...certificateRequestFields(draft) };
}
