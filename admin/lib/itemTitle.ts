// The name of what a client is on — a course or a diploma (a bundle) — from its id, in every screen. 3 Dec 2026, the owner: a diploma showed as «b-1774353052042»
// because the screens looked its id up among the courses only and fell back to the id. A bundle's id ('b-…' or 'bundle:b-…') is looked up among the bundles too,
// and the id itself is never shown: an item that is not in the catalogue reads «—» (or the name stored with the row, when there is one).
type Named = { id: string; title?: string; titleAr?: string };

let catalog: { courses: Named[]; bundles: Named[] } = { courses: [], bundles: [] };

/** Kept current by SiteDataContext, so a screen given only `courses` still names a diploma. */
export function setItemCatalog(courses: Named[], bundles: Named[]): void { catalog = { courses, bundles }; }

const looksLikeAnId = (text: string) => /^(bundle:)?[a-z]{1,4}[-_][0-9a-z]{6,}$/i.test(text.trim());

/** The course's or diploma's name for this id; `stored` (a name saved with the row) when the id is not in the catalogue — unless it is an id too. */
export function itemTitle(id?: string | null, stored?: string | null, courses: Named[] = catalog.courses, bundles: Named[] = catalog.bundles): string {
  const key = String(id || '').trim().replace(/^bundle:/, '');
  if (key) {
    const course = courses.find(item => item.id === key) || catalog.courses.find(item => item.id === key);
    if (course) return course.titleAr || course.title || '—';
    const bundle = bundles.find(item => item.id === key) || catalog.bundles.find(item => item.id === key);
    if (bundle) return bundle.titleAr || bundle.title || '—';
  }
  const kept = String(stored || '').trim();
  return kept && !looksLikeAnId(kept) ? kept : key || kept ? '—' : '';
}
