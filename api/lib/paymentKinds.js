'use strict';
// What a payment is, in one word, for every list that prints it or filters by it (10 Dec 2026, the owner: «اي دفعه تكتب تحتها قسط او حجز او تدوير او غيره ...
// في فلتر الانواع اقدر افلتر كورس جديد ولا تدوير ولا شهاده جديدة ولا قسط شهاده ولا كارنيه ولا الكل»). The booking rule is lib/sellerPayments.js's (the first paid payment
// of a client on an item) and new-or-rotation is lib/monthlyBonuses.js's (no other item of the client booked on an earlier day, no money from before the system on another).
//   new                     a new booking — the client's first item
//   rotation                a booking of a client who already holds another item («تدوير»)
//   instalment              any later payment on a course or a track
//   certificate             the first payment on a certificate
//   certificate_instalment  a later payment on the same certificate
//   card                    the card («كارنيه»)
//   refund                  money given back
//   other                   a book, a consultation, anything else
const { bookingSql } = require('./sellerPayments');
const { sqlCairoWall } = require('./dates');

const KINDS = Object.freeze(['new', 'rotation', 'instalment', 'certificate', 'certificate_instalment', 'card', 'refund', 'other']);
const KIND_LABELS = Object.freeze({
  new: 'حجز جديد', rotation: 'تدوير', instalment: 'قسط', certificate: 'شهادة جديدة', certificate_instalment: 'قسط شهادة', card: 'كارنيه', refund: 'استرداد', other: 'أخرى',
});

const day = column => `DATE(${sqlCairoWall(column)})`;
const itemKey = a => `IF(${a}.bundle_id IS NOT NULL, CONCAT('bundle:', ${a}.bundle_id), ${a}.course_id)`;

/** SQL: a booking (bookingSql) of a client who already holds another item. */
const rotationSql = (a = 'p') => `(EXISTS (SELECT 1 FROM payments o WHERE o.tenant_id = ${a}.tenant_id AND o.subscriber_id = ${a}.subscriber_id AND o.status = 'paid'
    AND o.deleted_at IS NULL AND o.amount > 0 AND o.payment_type IN ('COURSE','BUNDLE') AND (o.course_id IS NOT NULL OR o.bundle_id IS NOT NULL)
    AND NOT (o.bundle_id <=> ${a}.bundle_id AND (${a}.bundle_id IS NOT NULL OR o.course_id <=> ${a}.course_id))
    AND o.date < ${a}.date AND ${day('o.date')} < ${day(`${a}.date`)})
  OR EXISTS (SELECT 1 FROM client_item_money m WHERE m.tenant_id = ${a}.tenant_id AND m.subscriber_id = ${a}.subscriber_id AND m.prior_paid > 0
    AND m.item_key <> ${itemKey(a)} AND m.item_key NOT LIKE 'cert:%'))`;

/** SQL: an earlier paid payment on the same certificate (its request, or — before requests — the client's same certificate type). */
const laterCertificateSql = (a = 'p') => `EXISTS (SELECT 1 FROM payments c WHERE c.tenant_id = ${a}.tenant_id AND c.subscriber_id = ${a}.subscriber_id AND c.status = 'paid'
    AND c.deleted_at IS NULL AND c.amount > 0 AND c.id <> ${a}.id AND c.payment_type = 'CERTIFICATE'
    AND (IF(${a}.certificate_request_id IS NOT NULL, c.certificate_request_id = ${a}.certificate_request_id, c.certificate_request_id IS NULL AND c.cert_type <=> ${a}.cert_type))
    AND (c.date < ${a}.date OR (c.date = ${a}.date AND (c.created_at < ${a}.created_at OR (c.created_at = ${a}.created_at AND c.id < ${a}.id)))))`;

/** SQL: the payment's kind (one of KINDS). */
const kindSql = (a = 'p') => `(CASE
  WHEN ${a}.amount < 0 OR ${a}.refund_of_payment_id IS NOT NULL THEN 'refund'
  WHEN ${a}.payment_type = 'CARNEH' THEN 'card'
  WHEN ${a}.payment_type = 'CERTIFICATE' THEN IF(${laterCertificateSql(a)}, 'certificate_instalment', 'certificate')
  WHEN ${bookingSql(a)} THEN IF(${rotationSql(a)}, 'rotation', 'new')
  WHEN ${a}.payment_type IN ('COURSE','BUNDLE') THEN 'instalment'
  ELSE 'other' END)`;

/** The kind asked for in a query string, or null. */
const kindOf = value => (KINDS.includes(String(value || '')) ? String(value) : null);

module.exports = { KINDS, KIND_LABELS, kindSql, kindOf };

/**
 * For a page of payments (by id; an order is asked by its transaction id, the payment it produced), what each is and whose it counts for (lib/sellerPayments.js: a new
 * booking the client's sales rep's, else the recorder's; a rotation the recorder's; anything else the client's collection officer's, else the recorder's), after the
 * administration's reassignment (REASSIGN_BOOKING, lib/bonusAdjustments.js). @returns Map(key → { kind, ownerId, ownerName, reassigned })
 */
async function kindsAndOwners(db, { tenantId, ids = [], transactionIds = [] }) {
  const out = new Map();
  const keys = [...new Set([...ids, ...transactionIds].filter(Boolean).map(String))];
  if (!keys.length) return out;
  const [rows] = await db.query(
    `SELECT p.id, p.transaction_id, p.staff_id, s.assigned_sales_id, s.assigned_cs_id, ${kindSql('p')} AS kind
       FROM payments p LEFT JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id = p.tenant_id
      WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND (p.id IN (?) OR p.transaction_id IN (?))`, [tenantId, keys, keys]);
  const [moved] = rows.length
    ? await db.query("SELECT payment_id, to_staff_id FROM bonus_adjustments WHERE tenant_id = ? AND kind = 'REASSIGN_BOOKING' AND revoked_at IS NULL AND payment_id IN (?) ORDER BY created_at",
      [tenantId, rows.map(row => row.id)])
    : [[]];
  const movedTo = new Map(moved.map(row => [String(row.payment_id), row.to_staff_id]));
  const ruled = row => (row.kind === 'new' ? row.assigned_sales_id || row.staff_id : row.kind === 'rotation' ? row.staff_id : row.assigned_cs_id || row.staff_id) || null;
  const ownerIds = [...new Set(rows.map(row => movedTo.get(String(row.id)) || ruled(row)).filter(Boolean))];
  const [names] = ownerIds.length ? await db.query('SELECT id, name FROM staff WHERE tenant_id = ? AND id IN (?)', [tenantId, ownerIds]) : [[]];
  const nameOf = new Map(names.map(row => [row.id, row.name]));
  for (const row of rows) {
    const reassigned = movedTo.has(String(row.id));
    const ownerId = reassigned ? movedTo.get(String(row.id)) : ruled(row);
    const value = { kind: row.kind, ownerId, ownerName: ownerId ? nameOf.get(ownerId) || null : null, reassigned };
    out.set(String(row.id), value);
    if (row.transaction_id && !out.has(String(row.transaction_id))) out.set(String(row.transaction_id), value);
  }
  return out;
}

module.exports.kindsAndOwners = kindsAndOwners;
