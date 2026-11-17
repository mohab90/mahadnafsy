/**
 * What the booking page (/enroll) offers: the tracks, then the single courses, each once by its id.
 * A catalogue can hold one id twice (a course from the list and again from a second source), and the dropdown printed it twice (17 Nov 2026, staging).
 */
type Money = { EGP: number; SAR: number; USD: number };
type Priced = { id: string; price?: Money | null };

const priced = (item: Priced) => !!item.price && (item.price.EGP > 0 || item.price.SAR > 0 || item.price.USD > 0);

function once<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.filter(item => !seen.has(item.id) && !!seen.add(item.id));
}

/** The courses and tracks that have a price, each once; the first of a repeated id is kept. */
export function enrollmentChoices<C extends Priced, B extends Priced>(courses: C[], bundles: B[]): { courses: C[]; bundles: B[] } {
  return { courses: once(courses.filter(priced)), bundles: once(bundles.filter(priced)) };
}
