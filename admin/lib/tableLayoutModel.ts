/**
 * The rules behind «مقاسات الأعمدة»: how a table and its columns are named, what a width may be, and how a drag becomes one.
 * Pure, so it can be tested without a browser; lib/tableLayoutsDom.ts draws it on the tables. The server keeps the same bounds
 * (api/lib/tableLayouts.js): a name or a width it would refuse is never produced here.
 */
export const MIN_COLUMN_WIDTH = 40;
export const MAX_COLUMN_WIDTH = 800;
export const MAX_COLUMNS = 60;
const MAX_KEY = 80;

export type ColumnWidths = Record<string, number>;
export type TableLayouts = Record<string, ColumnWidths>;

/** A width the server accepts: a whole number of pixels, not a sliver and not a screen. */
export function clampWidth(value: number): number {
  if (!Number.isFinite(value)) return MIN_COLUMN_WIDTH;
  return Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, Math.round(value)));
}

/** Text turned into a key made only of the characters the server accepts; whatever else it holds becomes one underscore. */
export function safeKey(text: string): string {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[^\w؀-ۿ:.#-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
}

/** One key per column, from the header texts: the text itself, the position for a column with no text (an icon, a checkbox), a repeat marked with its position. */
export function columnKeys(labels: string[]): string[] {
  const used = new Set<string>();
  return labels.map((label, index) => {
    let key = safeKey(label) || String(index);
    if (used.has(key)) key = `${key.slice(0, 50)}#${index}`;
    used.add(key);
    return key;
  });
}

/** The table's name in the saved layouts: the one its screen gave it (data-table-id), else the tab and its place among the tab's tables. */
export function tableIdFor(explicit: string | null | undefined, tabKey: string, index: number): string {
  const given = safeKey(explicit || '');
  if (given) return given.slice(0, MAX_KEY);
  return `${safeKey(tabKey) || 'tab'}:${index}`.slice(0, MAX_KEY);
}

/** The saved width of every column in order, null where the table has no saved width for it; null overall when nothing matches. */
export function widthsFor(keys: string[], saved: ColumnWidths | null | undefined): (number | null)[] | null {
  if (!saved) return null;
  const widths = keys.map(key => (Object.prototype.hasOwnProperty.call(saved, key) ? clampWidth(saved[key]) : null));
  return widths.some(width => width !== null) ? widths : null;
}

/** The column's new width while its edge is dragged from startX to x. Its end edge is the left one in a right-to-left table. */
export function draggedWidth(startWidth: number, startX: number, x: number, rtl: boolean): number {
  return clampWidth(startWidth + (rtl ? startX - x : x - startX));
}

/** What the draft saves: every column by its key. */
export function columnsOf(keys: string[], widths: number[]): ColumnWidths {
  const out: ColumnWidths = {};
  keys.forEach((key, index) => { out[key] = clampWidth(widths[index]); });
  return out;
}

/** What the API returned, made safe to draw from: anything that is not a table of whole-number widths is dropped. */
export function readLayouts(raw: unknown): TableLayouts {
  const out: TableLayouts = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [id, columns] of Object.entries(raw as Record<string, unknown>)) {
    if (!columns || typeof columns !== 'object' || Array.isArray(columns)) continue;
    const clean: ColumnWidths = {};
    for (const [key, width] of Object.entries(columns as Record<string, unknown>).slice(0, MAX_COLUMNS)) {
      if (typeof width === 'number' && Number.isInteger(width) && width >= MIN_COLUMN_WIDTH && width <= MAX_COLUMN_WIDTH) clean[key] = width;
    }
    if (Object.keys(clean).length) out[id] = clean;
  }
  return out;
}
