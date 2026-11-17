'use strict';

// The picture a client attaches to a ticket from «حسابي ← الدعم» (16 Nov 2026 report, suggestion 16). One table of its own (migration 400) so the inbox's
// SELECT t.* never carries pictures; stored the way payment proofs are (lib/storedFiles.js): a bucket key when one is set up, else the data URL.

const { inspectProofImageDataUrl } = require('./uploadSafety');
const { storeProofImage, readProofImage, discardObject } = require('./storedFiles');
const { uuidv4 } = require('./id');

const MAX_BYTES = 3 * 1024 * 1024;

/** The picture checked, or a 400 error in words. Nothing sent is fine (null). */
function checkTicketImage(dataUrl) {
  if (!dataUrl) return null;
  try {
    inspectProofImageDataUrl(dataUrl, MAX_BYTES);
    return String(dataUrl);
  } catch {
    const error = new Error('الصورة لازم تكون JPG أو PNG أو WebP وأقل من 3 ميجا');
    error.statusCode = 400;
    error.code = 'TICKET_IMAGE_INVALID';
    throw error;
  }
}

/** Saves the picture on the ticket inside the caller's transaction; returns the bucket key written (to discard on rollback) or null. */
async function attachTicketImage(conn, { tenantId, ticketId, dataUrl }) {
  if (!dataUrl) return null;
  const id = uuidv4();
  const stored = await storeProofImage({ tenantId, proofId: `ticket-${id}`, dataUrl, db: conn });
  await conn.query('INSERT INTO ticket_attachments (id, tenant_id, ticket_id, content) VALUES (?, ?, ?, ?)', [id, tenantId, ticketId, stored.value]);
  return stored.key;
}

/** The ids of a ticket's pictures, for its detail. */
async function ticketAttachmentList(db, { tenantId, ticketId }) {
  const [rows] = await db.query('SELECT id, created_at FROM ticket_attachments WHERE tenant_id=? AND ticket_id=? ORDER BY created_at ASC', [tenantId, ticketId]);
  return rows.map(row => ({ id: row.id, created_at: row.created_at }));
}

/** One picture as a data URL, or null. */
async function ticketAttachmentImage(db, { tenantId, ticketId, attachmentId }) {
  const [[row]] = await db.query('SELECT content FROM ticket_attachments WHERE tenant_id=? AND ticket_id=? AND id=? LIMIT 1', [tenantId, ticketId, attachmentId]);
  return row ? readProofImage(row.content) : null;
}

module.exports = { checkTicketImage, attachTicketImage, ticketAttachmentList, ticketAttachmentImage, discardObject };
