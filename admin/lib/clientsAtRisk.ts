// «مؤشر عميل في خطر: تقييم واطي، وغاب محاضرتين، وعليه فلوس» — two of the three
// (api/lib/clientsAtRisk.js holds the same rule for the customer-service list).
// «Missed» is against the lectures the round has HELD (the weeks marked «اشتغلت»), never more: one client's count carried from an earlier round
// read «غاب 5 من 6» for everyone else at the round's first lecture (live test, 17 Dec 2026).
const MISSED_LECTURES = 2;
export const LOW_RATING = 5;

export function riskOf({ latestRating = null, sessions = 0, attended = 0, owed = 0 }: {
  latestRating?: number | null; sessions?: number; attended?: number; owed?: number;
}): { atRisk: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (latestRating != null && latestRating < LOW_RATING) reasons.push(`تقييمه ${latestRating}/10`);
  const held = Math.max(0, Math.floor(Number(sessions) || 0));
  const missed = held - Math.min(Math.max(0, Number(attended) || 0), held);
  if (missed >= MISSED_LECTURES) reasons.push(`غاب ${missed} محاضرات`);
  if (Number(owed) > 0) reasons.push(`عليه ${Math.round(owed).toLocaleString('ar-EG-u-nu-latn')} ج.م`);
  return { atRisk: reasons.length >= 2, reasons };
}
