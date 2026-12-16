'use strict';

// A name as it is meant: without the invisible characters a paste brings along (plan item 2.3, 14 Dec 2026). Direction marks
// (RLM/LRM and the embedding/isolate controls), zero-width spaces and joiners, the byte-order mark and the soft hyphen print as
// nothing, but they made «Ahmed‎ Ali» fail as «not English letters» and a stored name differ from the same name typed clean. A
// no-break space is a space. Every name check reads its text through here (lib/bookingIdentity.js, lib/certificateEnglish.js,
// lib/clientEnglishName.js; admin/lib/bookingIdentity.ts mirrors it).

const HIDDEN_MARKS = /[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;

/** The text with the hidden marks dropped, no-break spaces as spaces, and the spaces squeezed. */
function cleanNameText(value) {
  return String(value ?? '').replace(HIDDEN_MARKS, '').replace(/[\u00A0\u202F]/g, ' ').replace(/\s+/g, ' ').trim();
}

module.exports = { HIDDEN_MARKS, cleanNameText };
