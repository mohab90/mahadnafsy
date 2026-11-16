'use strict';

// CSV downloads that are the whole table, not the first N rows: the rows are read a page at a time (keyset, so a page costs the same however deep it is) and written
// to the response as they come. The three exports that were here read 10,000 / 10,000 / 20,000 rows and ended the file there without saying so.
//
// An error half-way cannot change the status that was already sent, so the response is destroyed: the browser's download fails instead of ending a short file
// as if it were whole (the screens show «تعذر التصدير» and make no file).

const logger = require('./logger');

const BOM = '﻿';
const PAGE = 2000;

// RFC 4180, as shared/csv.ts: quote a field with a comma, a quote, a line break or edge spaces. A leading = + - @ is read by Excel as a formula, so it is marked with a quote.
function csvField(value) {
  let text = value === null || value === undefined ? '' : (value instanceof Date ? value.toISOString() : String(value));
  if (/^[=+\-@]/.test(text) && !/^[+-]?[0-9][0-9.,]*$/.test(text)) text = `'${text}`;
  if (!/[",\n\r]/.test(text) && text.trim() === text) return text;
  return `"${text.replace(/"/g, '""')}"`;
}

const line = cells => cells.map(csvField).join(',');

/**
 * `columns`: [{ label, value: row => … }]. `fetchPage(cursor, size)`: the next rows after `cursor` (the last row of the page before; null for the first), at most `size`.
 * Resolves with the number of rows written.
 */
async function streamCsv(res, { filename, columns, fetchPage, size = PAGE }) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${String(filename).replace(/[^A-Za-z0-9._-]/g, '_')}"`);
  res.setHeader('Cache-Control', 'no-store');
  let written = 0;
  try {
    res.write(`${BOM}${line(columns.map(column => column.label))}\r\n`);
    let cursor = null;
    for (;;) {
      const rows = await fetchPage(cursor, size);
      if (!rows.length) break;
      res.write(`${rows.map(row => line(columns.map(column => column.value(row)))).join('\r\n')}\r\n`);
      written += rows.length;
      cursor = rows[rows.length - 1];
      if (rows.length < size) break;
    }
    res.end();
  } catch (error) {
    logger.error('[csv export]', error.message);
    res.destroy(error);
  }
  return written;
}

module.exports = { streamCsv, csvField, BOM };
