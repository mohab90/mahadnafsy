/**
 * A link from a record, safe to put in an href: absolute http(s) only, or one of our own /uploads paths.
 * Some of these were typed by an anonymous visitor (the join-us form's «LinkedIn / الموقع») and opened by staff in one
 * click, and `javascript:` in an href is a script running in the session of whoever clicks it — a visitor on the site,
 * a member of staff in the panel. Anything else comes out undefined so the caller can leave the link out.
 * The site and the panel used to carry one copy each; this is the one both import.
 */
export function webLink(value: string | null | undefined): string | undefined {
  const raw = String(value ?? '').trim();
  if (/^https?:\/\/[^\s"'<>]+$/i.test(raw)) return raw;
  if (/^\/uploads\/[^\s"'<>]+$/.test(raw)) return raw;
  return undefined;
}
