/**
 * One conversion to EGP for the whole admin.
 *
 * There were three. `dashboardHelpers.ts` and `onlineClientsUtils.ts` each
 * declared a `paymentAmountInEGP` — same hardcoded 13 and 50, different
 * signatures — and `useOverviewDerived.ts` read the configured rate but fell
 * back to 50. The API converts through `exchange.sar_to_egp` /
 * `exchange.usd_to_egp` and falls back to 48, so the dashboard could show a
 * revenue figure the ledger disagreed with, and updating the rate in settings
 * moved some tiles and not others.
 *
 * 1 Dec 2026: the tenant's rates only (api/lib/paymentEgp.js), the same the server adds with. A foreign amount with
 * no rate set is not pounds: it adds nothing here, and the rates' screen says it has none.
 */

/** What the rates' screen starts from when none was ever written; nothing is converted with them. */
export const FX_FALLBACK: Record<string, number> = { EGP: 1, SAR: 13, USD: 48 };

type FxRates = Record<string, number>;

/** The tenant's configured rates; a currency with none is not in it. */
export function fxRates(content?: Record<string, string> | null): FxRates {
  const rates: FxRates = { EGP: 1 };
  for (const [currency, key] of [['SAR', 'exchange.sar_to_egp'], ['USD', 'exchange.usd_to_egp']] as const) {
    const parsed = parseFloat(String(content?.[key] ?? ''));
    if (parsed > 0) rates[currency] = parsed;
  }
  return rates;
}

// The rates of the institute signed in to, kept when its settings load (SiteDataContext): every total that names none converts with them.
let current: FxRates = { EGP: 1 };
export const keepRatesOf = (content?: Record<string, string> | null): void => { current = fxRates(content); };

/** Convert one amount to EGP; a currency with no rate adds nothing. */
export function toEgp(
  amount: number | string | null | undefined,
  currency?: string | null,
  rates: FxRates = current,
): number {
  const value = Number(amount) || 0;
  if (!currency || currency === 'EGP') return value;
  const rate = rates[currency];
  return rate > 0 ? value * rate : 0;
}

/**
 * Whether this payment is money the institute actually holds.
 *
 * payments.status is enum('pending','paid','failed','refunded'), and a refund
 * flips the SAME row to 'refunded' while keeping its positive amount — see
 * api/lib/refunds.js. A pending row is a receipt still waiting for approval in
 * PaymentReviewPanel. Neither has been collected.
 *
 * A missing status means 'paid': rows that predate the column carry none, and
 * the subscriber routes default it that way on the wire.
 *
 * This predicate was written out by hand in eight places and forgotten in five
 * more, which is how «تحصيل الشهر» came to include refunded money and a sales
 * commission came to be paid on it.
 */
export function isCollected(
  payment: { status?: string | null } | null | undefined,
): boolean {
  const status = payment?.status;
  return !status || status === 'paid';
}

/** The same, for the payment-shaped objects most callers already hold. */
export function paymentAmountInEGP(
  payment: { amount?: number | string | null; amountEgp?: number; currency?: string | null } | null | undefined,
  rates: FxRates = current,
): number {
  // A foreign payment: the pounds frozen on it when it was posted, else the tenant's rate.
  const foreign = payment?.currency && payment.currency !== 'EGP';
  return (foreign && payment?.amountEgp) || toEgp(payment?.amount, payment?.currency, rates);
}
