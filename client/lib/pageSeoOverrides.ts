import { useSyncExternalStore } from 'react';

// The search title and description the owner writes for a fixed page in «المحتوى ← إعدادات محتوى متفرقة» (9 Dec 2026 report, item 4). Empty keeps the
// page's own. The same list is read by the prerenderer (api/lib/seoPages.js PAGE_SEO_IDS — api/tests/pageSeoIsEditable.test.js compares them).
export const PAGE_SEO_IDS: Record<string, string> = {
  '/': 'home', '/courses': 'courses', '/bundles': 'bundles', '/consultations': 'consultations', '/instructors': 'instructors', '/about': 'about',
  '/contact': 'contact', '/faq': 'faq', '/certificate': 'certificate', '/community': 'community', '/community/events': 'community_events',
  '/institute-gallery': 'institute_gallery', '/join': 'join', '/join-us': 'join_us',
};

let content: Record<string, string> = {};
const listeners = new Set<() => void>();

export function setPageSeoContent(next: Record<string, string>) {
  content = next;
  listeners.forEach(listener => listener());
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function usePageSeoOverride(path: string): { title: string; description: string } {
  const id = PAGE_SEO_IDS[path];
  const title = useSyncExternalStore(subscribe, () => (id ? String(content[`seo.${id}.title`] || '').trim() : ''), () => '');
  const description = useSyncExternalStore(subscribe, () => (id ? String(content[`seo.${id}.description`] || '').trim() : ''), () => '');
  return { title, description };
}
