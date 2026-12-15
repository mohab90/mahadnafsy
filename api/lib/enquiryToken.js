'use strict';
// The token a visitor holds for the question he sent from «استفسر الآن» (POST /api/public/enquiry): the ticket id and a signature made with the server's secret.
// It proves only that this browser opened that one enquiry, and grants reading and replying to it — and, after the form, the assistant knowing who is asking
// (routes/customer-assistant.js). Nothing is stored for it, so it needs no column.
const { createHash } = require('crypto');

const { linkSigningSecret: enquirySecret } = require('./linkSigningSecret');

const signEnquiry = ticketId => {
  const sig = createHash('sha256').update(`${ticketId}.${enquirySecret()}`).digest('hex').slice(0, 32);
  return `${Buffer.from(String(ticketId)).toString('base64url')}.${sig}`;
};

const readEnquiryToken = token => {
  const [encoded, sig] = String(token || '').split('.');
  if (!encoded || !sig) return null;
  let ticketId;
  try { ticketId = Buffer.from(encoded, 'base64url').toString('utf8'); } catch { return null; }
  // The id is public once issued and the secret never varies per request, but the check must be exact.
  return signEnquiry(ticketId).split('.')[1] === sig ? ticketId : null;
};

// How long the link keeps working once the enquiry is closed (QA 56: it never ended). While the conversation is open it always works; a
// reply within these days still reaches the institute and opens it again. The token itself is unchanged, so links already sent keep working.
const ENQUIRY_LINK_DAYS_AFTER_CLOSE = 30;
/** SQL over a support_tickets row named `t`: the enquiry its link may still open. */
const ENQUIRY_LINK_ALIVE_SQL = `t.source_type='public_enquiry' AND (t.status NOT IN ('resolved','closed')
  OR COALESCE(t.resolved_at, t.updated_at, t.created_at) > NOW() - INTERVAL ${ENQUIRY_LINK_DAYS_AFTER_CLOSE} DAY)`;

const PHONE_LINE = /\n*—\s*رقم الهاتف:\s*(\S+)\s*$/;

/** What the visitor wrote in the form, from the ticket the token names: his name, his question, his number. Null when the token is not valid or the ticket is gone. */
async function loadEnquiry(db, tenantId, token) {
  const ticketId = readEnquiryToken(token);
  if (!ticketId) return null;
  const [[ticket]] = await db.query(
    `SELECT t.id, t.subscriber_name, t.body, t.category FROM support_tickets t
      WHERE t.id=? AND t.tenant_id=? AND ${ENQUIRY_LINK_ALIVE_SQL} AND t.deleted_at IS NULL LIMIT 1`,
    [ticketId, tenantId]);
  if (!ticket) return null;
  const body = String(ticket.body || '');
  return {
    ticketId: ticket.id,
    name: String(ticket.subscriber_name || '').trim(),
    phone: body.match(PHONE_LINE)?.[1] || '',
    question: body.replace(PHONE_LINE, '').trim(),
    category: ticket.category,
  };
}

module.exports = { signEnquiry, readEnquiryToken, loadEnquiry, ENQUIRY_LINK_ALIVE_SQL, ENQUIRY_LINK_DAYS_AFTER_CLOSE };
