import { RATING_QUESTIONS, satisfactionOf, type RatingScores } from '../../../../lib/clientRatings';

// The rules of «التقييمات» (8 Oct 2026), apart from the screen: what a rating row is, how the shown ones are filtered, and the averages drawn from them.
export type RatingRow = {
  id: string; subscriberId: string; subscriberName: string; phone: string; clientCode: string | null;
  roundId: string | null; roundCode: string | null; branch: string | null; courseTitle: string | null;
  instructorName: string | null; scores: RatingScores; average: number; note: string | null; by: string | null; at: string;
};
export type RatingFilters = { query: string; mood: string; round: string; lecturer: string };

/** The server sends the newest this-many ratings of the period; past that the averages are of those, and the screen says so. */
export const RATINGS_SERVER_CAP = 2000;
export const MOODS = ['راضي', 'متوسط', 'مستاء'] as const;
export const NO_LECTURER = 'من غير محاضر';

/** The mean to one decimal; nothing to average is 0. */
export const mean = (values: number[]) => (values.length ? Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10 : 0);
export const MOOD_CLS: Record<string, string> = { 'راضي': satisfactionOf(10).cls, 'متوسط': satisfactionOf(5).cls, 'مستاء': satisfactionOf(0).cls };
export const scoreCls = (value: number) => (value >= 8 ? 'text-emerald-700' : value >= 5 ? 'text-amber-700' : 'text-rose-700');

/** The query the list is asked with: the period only (the rest is filtered on what came). */
export const ratingsQuery = (from: string, to: string): string => {
  const params = new URLSearchParams();
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  return params.toString() ? `?${params}` : '';
};

/** The ratings that pass the mood, round and lecturer picks and the text search (name, phone, code, course, note, round). */
export const filterRatings = (rows: RatingRow[], filters: RatingFilters): RatingRow[] => {
  const q = filters.query.trim().toLowerCase();
  return rows.filter(row => {
    if (filters.mood && satisfactionOf(row.average).label !== filters.mood) return false;
    if (filters.round && row.roundCode !== filters.round) return false;
    if (filters.lecturer && row.instructorName !== filters.lecturer) return false;
    if (!q) return true;
    return [row.subscriberName, row.phone, row.clientCode, row.courseTitle, row.note, row.roundCode].some(value => String(value || '').toLowerCase().includes(q));
  });
};

/** The overall mean, the mean of each question, how many in each mood, and the lecturers best first (a rating with no lecturer is one group). */
export const summarize = (shown: RatingRow[]) => ({
  average: mean(shown.map(row => row.average)),
  byQuestion: RATING_QUESTIONS.map(({ key, label }) => ({ label, value: mean(shown.map(row => row.scores[key])) })),
  moods: MOODS.map(label => ({ label, count: shown.filter(row => satisfactionOf(row.average).label === label).length })),
  lecturers: Object.entries(shown.reduce<Record<string, number[]>>((acc, row) => {
    (acc[row.instructorName || NO_LECTURER] ||= []).push(row.scores.instructor);
    return acc;
  }, {})).map(([name, values]) => ({ name, value: mean(values), count: values.length })).sort((a, b) => b.value - a.value),
});

/** The rounds and the lecturers the pickers offer: those of the ratings that came, sorted, once each. */
export const filterOptions = (rows: RatingRow[]) => ({
  rounds: [...new Set(rows.map(row => row.roundCode).filter(Boolean) as string[])].sort(),
  lecturers: [...new Set(rows.map(row => row.instructorName).filter(Boolean) as string[])].sort(),
});
