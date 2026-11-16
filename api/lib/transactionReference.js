'use strict';

// A payment's reference number, as it is worth storing.
//
// «الرقم المرجعي 0 متسجل قبل كده مينفعش يتسجل كده تاني … 0 دا يعني لا شيء، ينفع يتسجل تاني» (19 Oct 2026). payments.transaction_id is
// unique across the institute, so the second payment typed with «0» (what a desk writes when there is no operation number)
// was refused as «already used». A reference made only of zeros or dashes — or the words that mean «none» — names no
// transaction, so it is stored as no reference at all, and any number of payments may carry it.

const { canonicalChannel, CASH_BOX } = require('./paymentChannels');

const NOTHING = /^[\s0٠\-_.،,/\\]*$/;
const NONE_WORDS = new Set(['لا يوجد', 'لايوجد', 'لا', 'مفيش', 'بدون', 'n/a', 'na', 'none', 'null', 'undefined', 'no']);

/** The reference trimmed to what fits the column, or null when it says nothing. */
function cleanReference(value, max = 191) {
  const text = String(value ?? '').trim();
  if (!text || NOTHING.test(text) || NONE_WORDS.has(text.toLowerCase())) return null;
  return text.slice(0, max);
}

/** The number as it is compared (what payments.transaction_key holds): no spaces, dashes or line breaks, lower case — the rule an incoming transfer's number follows too. */
function referenceKey(value) {
  const cleaned = cleanReference(value);
  if (!cleaned) return null;
  return cleaned.replace(/[\s-]+/g, '').toLowerCase() || null;
}

/**
 * Does a payment taken by this method have to carry its operation number? A transfer, a wallet (Vodafone Cash, Orange, WE, Etisalat…) or InstaPay does: the number is
 * what stops one transfer being recorded twice. Cash is counted, a card or an online payment has its own provider reference, and no method yet is not known.
 */
function referenceRequiredFor(method) {
  const text = String(method ?? '').trim();
  if (!text) return false;
  const channel = canonicalChannel(text);
  if (channel === CASH_BOX || channel === 'غير محدد') return false;
  return !['أونلاين', 'بطاقة بنكية'].includes(channel);
}

const REFERENCE_REQUIRED = Object.freeze({
  status: 400,
  body: { error: 'اكتب رقم العملية — من غيره مش هنقدر نتأكد إن التحويل وصل ولا نمنع تسجيله مرتين.', code: 'TRANSACTION_REFERENCE_REQUIRED' },
});

const dayOf = value => {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? String(value).slice(0, 10) : date.toISOString().slice(0, 10);
};

// A number belongs to a LIVE payment: not voided (deleted_at), not failed, not refunded. A wrong entry that was voided, or an attempt that failed, must not stop the right one being entered.
const LIVE_SQL = "p.deleted_at IS NULL AND p.status NOT IN ('failed', 'refunded')";

/** The live payment of this institute that already carries the number (other than `excludePaymentId`), or null. */
async function findReferenceOwner(db, { tenantId, reference, excludePaymentId = null }) {
  const key = referenceKey(reference);
  if (!key) return null;
  const [rows] = await db.query(
    `SELECT p.id, p.date, p.amount, p.currency, p.status, s.name AS client_name, s.client_code
       FROM payments p LEFT JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id = p.tenant_id
      WHERE p.tenant_id = ? AND p.transaction_key = ? AND p.id <> ? AND ${LIVE_SQL}
      ORDER BY p.date, p.created_at LIMIT 1`, [tenantId, key, excludePaymentId || '']);
  return rows[0] || null;
}

function referenceInUseMessage(reference, owner) {
  const shown = String(reference).trim();
  if (!owner) return `رقم العملية «${shown}» متسجل قبل كده على دفعة تانية. غيّر الرقم.`;
  const when = dayOf(owner.date);
  return `رقم العملية «${shown}» متسجل قبل كده على دفعة ${Math.round(Number(owner.amount) || 0)} ${owner.currency || 'EGP'}`
    + `${owner.client_name ? ` باسم ${owner.client_name}` : ''}${when ? ` بتاريخ ${when}` : ''}.` + ' رقم التحويل بيتسجل مرة واحدة بس — غيّر الرقم.';
}

/** Refuses (409, code TRANSACTION_REFERENCE_IN_USE) a number another payment of the institute already carries. Zeros, dashes and «none» words are no number. */
async function assertReferenceFree(db, { tenantId, reference, excludePaymentId = null }) {
  const owner = await findReferenceOwner(db, { tenantId, reference, excludePaymentId });
  if (!owner) {
    // The column is unique to the letter, so a dead payment (voided, failed, refunded) still holding the number would block the insert: it gives the number up, kept in its note.
    const key = referenceKey(reference);
    if (key) {
      await db.query(
        `UPDATE payments p SET p.note = LEFT(CONCAT_WS(' | ', NULLIF(p.note, ''), CONCAT('رقم العملية القديم: ', p.transaction_id, ' (اتشال لأنها دفعة ملغية)')), 2000), p.transaction_id = NULL
          WHERE p.tenant_id = ? AND p.transaction_key = ? AND p.id <> ? AND NOT (${LIVE_SQL})`, [tenantId, key, excludePaymentId || '']);
    }
    return;
  }
  const error = new Error(referenceInUseMessage(reference, owner));
  error.statusCode = 409;
  error.code = 'TRANSACTION_REFERENCE_IN_USE';
  error.existing = { paymentId: owner.id, clientName: owner.client_name || null, date: dayOf(owner.date), amount: Number(owner.amount) || 0, currency: owner.currency || 'EGP' };
  throw error;
}

module.exports = { REFERENCE_REQUIRED, referenceRequiredFor, cleanReference, referenceKey, findReferenceOwner, referenceInUseMessage, assertReferenceFree };
