'use strict';

/**
 * What was bought, for a row whose payment names no item: the desk writes the item first in the payment's note (admin/lib/extraPaymentEntries.ts: «الكارنيه | …»), so the
 * note's first part is it (18 Dec 2026 live test: 106 books and cards, some listed «—» with the item only in the note). Null when there is no note.
 */
const titleOfNote = note => String(note || '').split(' | ')[0].trim().slice(0, 120) || null;

module.exports = { titleOfNote };
