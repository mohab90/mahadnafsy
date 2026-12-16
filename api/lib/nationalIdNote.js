'use strict';

// The client's national ID lives in its own field (subscribers.national_id) and nowhere else (plan item 2.11, 14 Dec 2026). The payment dialog
// used to add «ر.ق: <number>» to the payment's note, so the number printed on receipts and went out with every export of payments. A note is
// read through here: the ID part comes out of it, and the payment route keeps the number on the client instead.

const ID_PART = /^\s*ر\s*\.?\s*ق\s*[:：]\s*(.*?)\s*$/;

/** { note, nationalId }: the note without its «ر.ق: …» parts (null when nothing else is left), and the first number they carried. */
function takeIdOutOfNote(value) {
  if (value == null) return { note: value ?? null, nationalId: null };
  let nationalId = null;
  const kept = [];
  for (const part of String(value).split('|')) {
    const id = part.match(ID_PART);
    if (id) { if (!nationalId && id[1]) nationalId = id[1].replace(/[\s-]/g, ''); continue; }
    if (part.trim()) kept.push(part.trim());
  }
  return { note: kept.length ? kept.join(' | ') : null, nationalId: nationalId || null };
}

module.exports = { takeIdOutOfNote };
