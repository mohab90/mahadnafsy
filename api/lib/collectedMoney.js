'use strict';

/**
 * The money in and back of a stretch of time — one reading for the cockpit, the period statement and the boxes (2 Dec 2026 live test: the cockpit read the
 * journal and showed a figure the boxes and the statement, both reading the payments register, did not).
 *
 * From the payments register: paid, not deleted, dated in [start, end) (UTC instants; callers pass Cairo-day bounds). A refund is its own negative paid row
 * there (lib/refunds.js), so:
 *   collected  the money in (rows >= 0), in EGP
 *   refunds    the money back (the negative rows, as a positive figure), in EGP
 *   net        collected − refunds: what the boxes hold from these days
 * The journal stays the books' own reading, shown beside it, never instead of it.
 */

const { paymentEgpSql } = require('./paymentEgp');

const num = value => Math.round((Number(value) || 0) * 100) / 100;

async function collectedMoney(db, { tenantId, start, end, branchId = null }) {
  const [[row]] = await db.query(
    `SELECT COALESCE(SUM(CASE WHEN p.amount >= 0 THEN ${paymentEgpSql('p')} ELSE 0 END),0) AS collected,
            SUM(p.amount >= 0) AS cnt, COUNT(DISTINCT CASE WHEN p.amount >= 0 THEN p.subscriber_id END) AS clients,
            COALESCE(-SUM(CASE WHEN p.amount < 0 THEN ${paymentEgpSql('p')} ELSE 0 END),0) AS refunds, SUM(p.amount < 0) AS refunds_cnt
       FROM payments p
      WHERE p.tenant_id=? AND p.date>=? AND p.date<? AND p.status='paid' AND p.deleted_at IS NULL${branchId ? ' AND p.branch_id=?' : ''}`,
    branchId ? [tenantId, start, end, branchId] : [tenantId, start, end]);
  const collected = num(row?.collected);
  const refunds = num(row?.refunds);
  return {
    collected, refunds, net: num(collected - refunds),
    payments: Number(row?.cnt) || 0, payingClients: Number(row?.clients) || 0, refundsCount: Number(row?.refunds_cnt) || 0,
  };
}

module.exports = { collectedMoney };
