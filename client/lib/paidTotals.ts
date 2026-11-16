/**
 * «إجمالي المدفوع» in حسابي: the money that was really collected, per currency. A payment still waiting, one that failed and one refunded in full do not count
 * (the server sends them all with their status); a partial refund is a negative row of status 'paid' on the same list (api/lib/refunds.js), so adding the
 * collected rows gives the net.
 */
export interface PaidRow { amount: number; currency?: string; status?: 'pending' | 'paid' | 'failed' | 'refunded' | string | null }

export function paidTotals(history: readonly PaidRow[] | undefined): { EGP: number; SAR: number; USD: number } {
  const totals = { EGP: 0, SAR: 0, USD: 0 };
  for (const payment of history ?? []) {
    if (payment.status && payment.status !== 'paid') continue;
    const currency = (payment.currency || 'EGP') as keyof typeof totals;
    if (currency in totals) totals[currency] += Number(payment.amount) || 0;
  }
  return totals;
}
