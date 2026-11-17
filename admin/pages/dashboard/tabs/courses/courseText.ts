import { sanitizeRichHtml } from '../../../../../shared/ui/sanitizeHtml';

/** The course form's text rules: the Latin slug of an Arabic title, plain text out of the rich editor, the Word-paste clean-up (they were inline in the 845-line CoursesTab). */
export const slugify = (text: string): string => {
  const arabicToLatin: Record<string, string> = { '\u0623':'a','\u0625':'a','\u0622':'a','\u0627':'a','\u0628':'b','\u062a':'t','\u062b':'th','\u062c':'j','\u062d':'h','\u062e':'kh','\u062f':'d','\u0630':'z','\u0631':'r','\u0632':'z','\u0633':'s','\u0634':'sh','\u0635':'s','\u0636':'d','\u0637':'t','\u0638':'z','\u0639':'a','\u063a':'g','\u0641':'f','\u0642':'q','\u0643':'k','\u0644':'l','\u0645':'m','\u0646':'n','\u0647':'h','\u0648':'w','\u064a':'y','\u0649':'a','\u0629':'a','\u0621':'a' };
  return text.split('').map(c => arabicToLatin[c] ?? c).join('').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
};

// Use DOM to reliably extract plain text (handles spans, encoded entities, br tags, etc.)
export const stripHtmlTags = (html: string): string => {
  try {
    const el = document.createElement('div');
    el.innerHTML = sanitizeRichHtml(html);
    return (el.textContent ?? el.innerText ?? '').replace(/\s+/g, ' ').trim();
  } catch {
    return html.replace(/<[^>]*>/g, '').trim();
  }
};
export const cleanWordHtml = (html: string) =>
  html
    .replace(/\s+style="[^"]*"/gi, '')
    .replace(/\s+lang="[^"]*"/gi, '')
    .replace(/\s+dir="[^"]*"/gi, '')
    .replace(/\s+class="[^"]*mso[^"]*"/gi, '')
    .replace(/<span[^>]*>/gi, '')
    .replace(/<\/span>/gi, '');
