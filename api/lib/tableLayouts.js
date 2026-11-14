'use strict';
/**
 * Column widths the management fixed for every table of the staff panel.
 *
 * «واي جدول في كل السيستم خليني اقدر اتحكم في مساحة الأعمدة ... واعتمد مقاسات معينة تتثبت عند الكل».
 * Stored as one tenant setting, section `table_layouts`: { [tableId]: { [columnKey]: widthPx } }.
 * The panel reads it on every screen, so what comes out of here is always a complete, bounded map
 * whatever was written before.
 */
const SECTION = 'table_layouts';
const MIN_WIDTH = 40;
const MAX_WIDTH = 800;
const MAX_COLUMNS = 60;
const MAX_TABLES = 200;
const MAX_KEY = 80;
const KEY_PATTERN = /^[\w؀-ۿ:.#-]+$/;

const validKey = key => typeof key === 'string' && key.length > 0 && key.length <= MAX_KEY && KEY_PATTERN.test(key);
const validWidth = width => Number.isInteger(width) && width >= MIN_WIDTH && width <= MAX_WIDTH;

/** One table's columns, or null when anything in it is not acceptable (a write is refused, never trimmed to fit). */
function parseColumns(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const entries = Object.entries(input);
  if (entries.length === 0 || entries.length > MAX_COLUMNS) return null;
  const columns = {};
  for (const [key, width] of entries) {
    if (!validKey(key) || !validWidth(width)) return null;
    columns[key] = width;
  }
  return columns;
}

/** What is stored, made safe to hand to a screen: junk entries are dropped, so a bad blob degrades to "no saved sizes". */
function sanitizeLayouts(stored) {
  const out = {};
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return out;
  for (const [tableId, columns] of Object.entries(stored)) {
    if (Object.keys(out).length >= MAX_TABLES) break;
    if (!validKey(tableId) || !columns || typeof columns !== 'object' || Array.isArray(columns)) continue;
    const clean = {};
    for (const [key, width] of Object.entries(columns).slice(0, MAX_COLUMNS)) {
      if (validKey(key) && validWidth(width)) clean[key] = width;
    }
    if (Object.keys(clean).length) out[tableId] = clean;
  }
  return out;
}

module.exports = { SECTION, MIN_WIDTH, MAX_WIDTH, MAX_COLUMNS, MAX_TABLES, MAX_KEY, validKey, parseColumns, sanitizeLayouts };
