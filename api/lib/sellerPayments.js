'use strict';

// Whose a payment is (10 Dec 2026, the owner, second ruling of the day: «اي حجز جديد يترفع باسم السيلز بتاعه حتي لو اللي رفعه فرع الدقي ... وأي قسط للعملاء ميظهرش
// للسيلز ... بيظهر لمسول التحصيل بتاعه ... في حاله انه عميل قديم وتدوير يحسب للي رفعه ... مينفعش يظهر الحجز الجديد عند مسئول التحصيل ولا حتي حجز التدوير مدام هو مش رفعه
// ... عملاء اونلاين بتروح تدفع في الدقي ... تحسب لمسئول التحصيل التابع لها»):
//   a NEW booking (the client's first item: nothing booked before on another item, no money from before the system) → the client's sales rep, whoever typed it
//                 (the Dokki desk too); a client with no rep → the one who recorded it.
//   a ROTATION    (a booking of a client who already booked another item) → the one who recorded it (a sales rep, a collection officer or the branch desk).
//   anything else (an instalment, a certificate, any other purchase) → the client's collection officer, whoever typed it (an online client paying at the Dokki desk:
//                 the money is in the Dokki box, the credit is the officer's); a client with none → the one who recorded it. Never a sales rep's.
// The month's bonus (lib/monthlyBonuses.js), the target card, «مدفوعاتي» and the leads strip all follow this one rule. The administration can give any payment to
// someone else (REASSIGN_BOOKING, lib/bonusAdjustments.js).

const { isSalesJob, isCollectionJob } = require('../constants/permissions');

/** SQL: the payment (alias `a`) is a booking — the first paid payment of its client on its course or track. */
const bookingSql = (a = 'p') => `(${a}.payment_type IN ('COURSE','BUNDLE') AND (${a}.course_id IS NOT NULL OR ${a}.bundle_id IS NOT NULL) AND ${a}.amount > 0
  AND NOT EXISTS (SELECT 1 FROM payments q WHERE q.tenant_id = ${a}.tenant_id AND q.subscriber_id = ${a}.subscriber_id AND q.status = 'paid' AND q.deleted_at IS NULL
    AND q.amount > 0 AND q.id <> ${a}.id AND q.payment_type IN ('COURSE','BUNDLE') AND (q.bundle_id <=> ${a}.bundle_id) AND (${a}.bundle_id IS NOT NULL OR q.course_id <=> ${a}.course_id)
    AND (q.date < ${a}.date OR (q.date = ${a}.date AND (q.created_at < ${a}.created_at OR (q.created_at = ${a}.created_at AND q.id < ${a}.id))))))`;

/** SQL: the payment is a booking, or the refund of one (a refund follows the payment it gives back). */
const bookingOrItsRefundSql = (a = 'p') => `(${bookingSql(a)} OR (${a}.refund_of_payment_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM payments r WHERE r.tenant_id = ${a}.tenant_id AND r.id = ${a}.refund_of_payment_id AND ${bookingSql('r')})))`;

/** SQL with two `?` (the seller's staff id twice), subscribers aliased `s`: the bookings a seller sees — the ones he recorded and his clients' — and their refunds. Never an instalment. */
const sellerOwnSql = (a = 'p') => `((${a}.staff_id = ? OR s.assigned_sales_id = ?) AND ${bookingOrItsRefundSql(a)})`;

/** SQL with two `?` (the officer's staff id twice), subscribers aliased `s`: what a collection officer sees — what she recorded, and her clients' payments that are not bookings. */
const collectorOwnSql = (a = 'p') => `(${a}.staff_id = ? OR (s.assigned_cs_id = ? AND NOT ${bookingOrItsRefundSql(a)}))`;

/** The sales rep a booking (lib/monthlyBonuses.js bookingsInRanges) belongs to. */
const salesOwnerOf = booking => (booking.isNew === false ? booking.recordedBy : (booking.salesRep || booking.recordedBy)) || null;

/** Whether a booking is the seller's own. */
const isSellersOwn = (booking, staffId) => Boolean(staffId) && salesOwnerOf(booking) === staffId;

module.exports = { isSalesJob, isCollectionJob, bookingSql, sellerOwnSql, collectorOwnSql, salesOwnerOf, isSellersOwn };
