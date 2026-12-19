// The rules of «لوحة NPS» (رضا العملاء), apart from the screen. The counts come from the database over every client (GET /api/admin/nps-summary): finished = promoters
// (score 9-10), learning or paused = passives (7-8), refunded = detractors (0-6). It is an estimate from the subscription's state, not the clients' answers —
// «التقييمات» holds those (client_ratings); the screen says so, so 111 «analysed» here beside 0 ratings there reads as two scopes, not a contradiction.
export type NpsPeriod = 'month' | 'quarter' | 'year';
export interface Split { promoters: number; passives: number; detractors: number }
export interface NpsAnswer extends Split { courses: Array<Split & { courseId: string }>; trend: Array<Split & { month: string }> }

export const EMPTY_ANSWER: NpsAnswer = { promoters: 0, passives: 0, detractors: 0, courses: [], trend: [] };
/** The most course rows the breakdown draws (the answer itself has them all). */
export const BREAKDOWN_COURSES = 8;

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

/**
 * The words of a score — one list for the header's word and the benchmarks card: the header called 0 «مقبول» while the card under it said below 30
 * is «يحتاج تحسين» (live test, 17 Dec 2026). 70+ ممتاز, 50+ جيد جداً, 30+ جيد, below 30 يحتاج تحسين.
 */
export const NPS_BANDS: ReadonlyArray<{ min: number; range: string; label: string; color: string }> = [
  { min: 70, range: '> 70', label: 'ممتاز', color: 'text-green-700' },
  { min: 50, range: '50-70', label: 'جيد جداً', color: 'text-lime-700' },
  { min: 30, range: '30-50', label: 'جيد', color: 'text-yellow-700' },
  { min: -Infinity, range: '< 30', label: 'يحتاج تحسين', color: 'text-red-600' },
];
export const npsBand = (nps: number) => NPS_BANDS.find(band => nps >= band.min) ?? NPS_BANDS[NPS_BANDS.length - 1];

/** The colour and the word of a score (the word from NPS_BANDS). */
export const npsLook = (nps: number) => ({
  text: nps >= 50 ? 'text-green-600' : nps >= 20 ? 'text-yellow-600' : nps >= 0 ? 'text-orange-600' : 'text-red-600',
  gradient: nps >= 50 ? 'from-green-600 to-emerald-500' : nps >= 20 ? 'from-yellow-600 to-amber-500' : nps >= 0 ? 'from-orange-600 to-amber-500' : 'from-red-700 to-rose-600',
  label: npsBand(nps).label,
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

/**
 * The courses with the most subscribers in the answer (not the first eight of the catalogue, which left most of them out: «NPS حسب الكورس» summed to
 * 3 under 111 analysed, live test 17 Dec 2026), named from the catalogue, best score first. A course no longer in the catalogue keeps a row.
 */
export function courseBreakdown<C extends { id: string; title: string }>(courses: C[], answer: NpsAnswer) {
  const byId = new Map(courses.map(course => [course.id, course]));
  return answer.courses
    .map(found => {
      const course = byId.get(found.courseId) ?? ({ id: found.courseId, title: 'كورس مش في الكتالوج' } as C);
      return { course, nps: calcNPS(found.promoters, found.passives, found.detractors), count: countOf(found), promoters: found.promoters, detractors: found.detractors };
    })
    .filter(row => row.count > 0)
    .sort((x, y) => y.count - x.count)
    .slice(0, BREAKDOWN_COURSES)
    .sort((x, y) => y.nps - x.nps);
}
