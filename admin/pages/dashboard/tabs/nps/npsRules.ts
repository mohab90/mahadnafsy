// The rules of «لوحة NPS» (رضا العملاء), apart from the screen. The counts come from the database over every client (GET /api/admin/nps-summary): finished = promoters
// (score 9-10), learning or paused = passives (7-8), refunded = detractors (0-6).
export type NpsPeriod = 'month' | 'quarter' | 'year';
export interface Split { promoters: number; passives: number; detractors: number }
export interface NpsAnswer extends Split { courses: Array<Split & { courseId: string }>; trend: Array<Split & { month: string }> }

export const EMPTY_ANSWER: NpsAnswer = { promoters: 0, passives: 0, detractors: 0, courses: [], trend: [] };
/** The most course rows the breakdown draws, and the courses the picker offers (the answer itself has them all). */
export const BREAKDOWN_COURSES = 8;
export const PICKER_COURSES = 20;

export const npsQuery = (period: NpsPeriod, courseId: string): string => {
  const query = new URLSearchParams({ period });
  if (courseId !== 'all') query.set('courseId', courseId);
  return query.toString();
};

/** (promoters − detractors) as a percent of everyone, rounded; nobody is 0. */
export function calcNPS(promoters: number, passives: number, detractors: number): number {
  const total = promoters + passives + detractors;
  if (total === 0) return 0;
  return Math.round(((promoters - detractors) / total) * 100);
}

export const countOf = (split: Split) => split.promoters + split.passives + split.detractors;
export const percentOf = (value: number, total: number) => (total > 0 ? Math.round((value / total) * 100) : 0);

/** The colour and the word of a score: 70+ ممتاز, 50+ جيد جداً, 30+ جيد, 0+ مقبول, below that يحتاج تحسين. */
export const npsLook = (nps: number) => ({
  text: nps >= 50 ? 'text-green-600' : nps >= 20 ? 'text-yellow-600' : nps >= 0 ? 'text-orange-600' : 'text-red-600',
  gradient: nps >= 50 ? 'from-green-600 to-emerald-500' : nps >= 20 ? 'from-yellow-600 to-amber-500' : nps >= 0 ? 'from-orange-600 to-amber-500' : 'from-red-700 to-rose-600',
  label: nps >= 70 ? 'ممتاز' : nps >= 50 ? 'جيد جداً' : nps >= 30 ? 'جيد' : nps >= 0 ? 'مقبول' : 'يحتاج تحسين',
});
/** The hex of a course's bar. */
export const barColor = (nps: number) => (nps >= 50 ? '#22c55e' : nps >= 20 ? '#eab308' : nps >= 0 ? '#f97316' : '#ef4444');
/** Where the arrow stands on the −100…100 scale, as a percent kept off the two ends. */
export const scalePosition = (nps: number) => Math.min(Math.max((nps + 100) / 2, 2), 98);
/** The width of a course's bar on the same scale. */
export const barWidth = (nps: number) => Math.min(Math.max((nps + 100) / 2, 0), 100);

/** The 0–5 satisfaction: promoters count 5, passives 3.5, detractors 1.5, to one decimal; nobody is 0. */
export const satisfactionScore = (split: Split): number => {
  const total = countOf(split);
  return total > 0 ? +((split.promoters * 5 + split.passives * 3.5 + split.detractors * 1.5) / total).toFixed(1) : 0;
};

/** The months of the trend as «m/yy» with their score and count. */
export const trendBars = (answer: NpsAnswer) => answer.trend.map(row => ({
  label: `${Number(row.month.slice(5))}/${row.month.slice(2, 4)}`, nps: calcNPS(row.promoters, row.passives, row.detractors), count: countOf(row),
}));
/** The bar height of a month relative to the largest score of the six. */
export const barHeight = (nps: number, max: number) => Math.max((Math.abs(nps) / max) * 100, 4);

/** The first courses of the catalogue that have answers, best score first. */
export function courseBreakdown<C extends { id: string }>(courses: C[], answer: NpsAnswer) {
  return courses.slice(0, BREAKDOWN_COURSES).map(course => {
    const found = answer.courses.find(row => row.courseId === course.id);
    const promoters = found?.promoters ?? 0; const passives = found?.passives ?? 0; const detractors = found?.detractors ?? 0;
    return { course, nps: calcNPS(promoters, passives, detractors), count: promoters + passives + detractors, promoters, detractors };
  }).filter(row => row.count > 0).sort((x, y) => y.nps - x.nps);
}
