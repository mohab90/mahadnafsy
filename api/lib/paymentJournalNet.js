'use strict';

// What a payment still holds in the books: every entry it posted (ref_type 'payment', one per confirmation) net of every entry that took one back
// (payment_unconfirm, payment_void, and the old payment_reversal), account by account (9 Dec 2026).
//
// Taking a payment back mirrored every 'payment' entry it ever had. A payment confirmed, sent back to review, and confirmed again has two of them,
// so the second «فك الربط» reversed both — and after the third confirmation the payment read paid while its revenue and its cash were zero
// (pay-1794600725843, 500 EGP, 24 Nov 2026: the 500 that made account 4100 lower than the paid payments). A reversal now takes back what is still there, once.

const TAKEN_BACK_BY = ['payment', 'payment_unconfirm', 'payment_void', 'payment_reversal'];
const round2 = n => Math.round((Number(n) || 0) * 100) / 100;

/**
 * The payment's net posted lines, as { account_code, account_name, debit, credit } with one side zero, plus the branch and day of its latest posting.
 * An empty list means nothing of it is left in the books.
 */
async function netPaymentLines(conn, tenantId, paymentId) {
  const [rows] = await conn.query(
    `SELECT jel.account_code, MAX(jel.account_name) AS account_name, SUM(jel.debit) - SUM(jel.credit) AS net
       FROM journal_entries je JOIN journal_entry_lines jel ON jel.entry_id = je.id
      WHERE je.tenant_id=? AND je.ref_id=? AND je.ref_type IN (?)
      GROUP BY jel.account_code`, [tenantId, paymentId, TAKEN_BACK_BY]);
  const [[latest]] = await conn.query(
    `SELECT je.branch, je.branch_id, DATE_FORMAT(je.entry_date, '%Y-%m-%d') AS entry_date
       FROM journal_entries je WHERE je.tenant_id=? AND je.ref_id=? AND je.ref_type='payment'
      ORDER BY je.created_at DESC, je.entry_date DESC LIMIT 1`, [tenantId, paymentId]);
  const lines = rows
    .map(row => ({ account_code: row.account_code, account_name: row.account_name, net: round2(row.net) }))
    .filter(row => row.net !== 0)
    .map(({ net, ...row }) => ({ ...row, debit: net > 0 ? net : 0, credit: net < 0 ? -net : 0 }));
  return { lines, branch: latest?.branch || null, branchId: latest?.branch_id || null, entryDate: latest?.entry_date || null };
}

/** The lines that take back what the payment still holds: its net lines, debit and credit swapped. */
const mirrorOf = lines => lines.map(line => ({ account_code: line.account_code, account_name: line.account_name, debit: line.credit, credit: line.debit }));

module.exports = { netPaymentLines, mirrorOf, TAKEN_BACK_BY };
