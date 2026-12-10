'use strict';

// Which payments are a seller's (10 Dec 2026, the owner: «ليه قسط العميل بيظهر في تارجيت السيلز ؟؟؟ السيلز بيظهر الدفعات اللى هو رفعها فقط فقط»): the ones the seller
// recorded himself (payments.staff_id). An instalment the collection desk took on his client, a booking the administration or the Dokki desk typed for his client: not his.
// The one rule for a sales job's «مدفوعاتي» (its list, its figures and its bookings), the target card (lib/myTarget.js) and the leads strip's collected money
// (routes/admin/stafflists.js). The month's bonus (lib/monthlyBonuses.js) still gives a booking to the client's rep first: that is money, and the owner decides it.

const { isSalesJob } = require('../constants/permissions');

/** The SQL condition, with one `?` for the seller's staff id: the payment was recorded by the seller. */
const sellerOwnSql = (alias = 'p') => `${alias}.staff_id = ?`;

/** Whether a payment (or a booking from lib/monthlyBonuses.js, whose recorder is `recordedBy`) is the seller's own. */
const isSellersOwn = (payment, staffId) => Boolean(staffId) && (payment.recordedBy ?? payment.staffId ?? payment.staff_id ?? null) === staffId;

module.exports = { isSalesJob, sellerOwnSql, isSellersOwn };
