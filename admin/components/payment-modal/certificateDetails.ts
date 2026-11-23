import { englishNameProblem } from '../../lib/bookingIdentity';

/**
 * What an additional certificate asked for by an employee must carry (23 Nov 2026, the owner): the client's name in English (Latin, two words at least) and the course's start and end
 * dates. The same words as the server's (api/lib/certificateRequestDetails.js), said before anything is sent; the server checks again.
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
  if (start > today) return 'تاريخ بداية الكورس مينفعش يكون بعد النهارده';
  if (end < start) return 'تاريخ نهاية الكورس لازم يكون بعد بدايته';
  const limit = new Date(`${today}T00:00:00Z`);
  limit.setUTCDate(limit.getUTCDate() + 366);
  if (end > limit.toISOString().slice(0, 10)) return 'تاريخ نهاية الكورس بعيد قوي — راجعه';
  return '';
}
