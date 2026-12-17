'use strict';

/**
 * What «مستنية مراجعة» means, once (4 Dec 2026, the owner: «صفحة واحدة لمراجعة الدفعات لكل الفروع، برقم واحد بيظهر في كل اللوحات»). The management board said 6,
 * the accounts summary 5 and the online board 4 at the same moment: each counted its own way (a zero-amount reconciliation stub, which nobody can confirm and no
 * review list shows, was counted by some and not by others) and none counted the site's orders or the new clients' requests the review tab lists.
 *
 * WAITING_PAYMENT_SQL is a desk payment waiting (alias given); waitingReview counts the three things the orders page's review tab lists, so the board's alert,
 * the accounts summary and the tab say the same number.
 */
const WAITING_PAYMENT_SQL = alias => `${alias}.status = 'pending' AND ${alias}.amount > 0 AND ${alias}.deleted_at IS NULL`;

/**
 * An order of the site's is written «pending» the moment the client opens the payment page (routes/lead-capture-crm.js checkout-intent), before
 * any money: a card that was declined, a Paymob page closed, a transfer chosen and never sent all stayed «pending» — and sat in «قيد المراجعة»
 * for the accounts to refuse by hand (17 Dec 2026, the owner: «ليه لو عميل بيدفع اونلاين ودخل الفيزا وفشلت او مكمل بيجي علي السيستم في دفعات
 * قيد المراجعة؟»). There is something to review only when the client sent something: a receipt (payment_proofs, waiting or accepted) or a
 * transaction reference. A card payment Paymob confirms is paid by its callback (lib/paymobFinalise.js) and a captured one it holds is a payment row.
 */
const ORDER_CLAIMS_MONEY_SQL = alias => `(COALESCE(${alias}.transaction_id, '') <> ''
  OR EXISTS (SELECT 1 FROM payment_proofs pq WHERE pq.order_id = ${alias}.id AND pq.tenant_id = ${alias}.tenant_id AND pq.status IN ('PENDING', 'APPROVED')))`;
/** An order an employee made (a dashboard order, a converted quote): it waits for review on its own, with or without a receipt. */
const ORDER_BY_STAFF_SQL = alias => `(${alias}.staff_id IS NOT NULL OR COALESCE(${alias}.staff_name, '') <> '' OR ${alias}.payment_method = 'MANUAL')`;
const WAITING_ORDER_SQL = alias => `${alias}.status = 'pending' AND ${alias}.deleted_at IS NULL AND COALESCE(${alias}.type, '') <> 'transfer' AND (${ORDER_CLAIMS_MONEY_SQL(alias)} OR ${ORDER_BY_STAFF_SQL(alias)})`;
/** An order the client opened on the site and paid nothing on (a payment page opened, a card refused): not on any desk. */
const UNFINISHED_CHECKOUT_SQL = alias => `(${alias}.status = 'pending' AND NOT ${ORDER_CLAIMS_MONEY_SQL(alias)} AND NOT ${ORDER_BY_STAFF_SQL(alias)})`;

async function waitingReview(db, { tenantId }) {
  const [[[payments]], [[orders]], [[requests]]] = await Promise.all([
    db.query(`SELECT COUNT(*) AS n FROM payments p WHERE p.tenant_id = ? AND ${WAITING_PAYMENT_SQL('p')}`, [tenantId]),
    db.query(`SELECT COUNT(*) AS n FROM orders o WHERE o.tenant_id = ? AND ${WAITING_ORDER_SQL('o')}`, [tenantId]),
    db.query("SELECT COUNT(*) AS n FROM subscriber_requests WHERE tenant_id = ? AND status = 'pending'", [tenantId]),
  ]);
  const counts = { payments: Number(payments?.n) || 0, orders: Number(orders?.n) || 0, requests: Number(requests?.n) || 0 };
  return { ...counts, total: counts.payments + counts.orders + counts.requests };
}

/** «6 مستنية مراجعة (4 دفعات · 1 طلب من الموقع · 1 عميل جديد)» — the parts named only when there is more than one kind. */
function waitingReviewText(counts) {
  const parts = [
    counts.payments && `${counts.payments} دفعة`,
    counts.orders && `${counts.orders} طلب من الموقع`,
    counts.requests && `${counts.requests} عميل جديد`,
  ].filter(Boolean);
  return `${counts.total.toLocaleString('en-US')} مستنية مراجعة${parts.length > 1 ? ` (${parts.join(' · ')})` : ''}`;
}

module.exports = { WAITING_PAYMENT_SQL, WAITING_ORDER_SQL, ORDER_CLAIMS_MONEY_SQL, ORDER_BY_STAFF_SQL, UNFINISHED_CHECKOUT_SQL, waitingReview, waitingReviewText };
