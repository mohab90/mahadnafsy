'use strict';

/**
 * What a payment is worth in pounds — the one conversion (1 Dec 2026, the owner; the sales, the hubs, the registers and Dokki each had their own, and Dokki's read a riyal as a pound):
 *   the pound value frozen on the payment when it was posted (amount_egp), else a pound payment's own amount, else the tenant's rate (الإعدادات ← أسعار الصرف).
 * A foreign amount with no rate has no pound value: NULL, so no sum counts it as pounds, and `unconvertedSql` counts it for the screen to say so. What a commission, a bonus or a
 * target is worked out from is not read through here (their base is their own).
 */

// The rate on the tenant's settings. The collation is named on the payment's side: a database holds text columns in more than one (lib/itemMoney.js).
const rateSql = alias => `(SELECT NULLIF(CASE ${alias}.currency WHEN 'SAR' THEN CAST(JSON_VALUE(fx.config_json, '$."exchange.sar_to_egp"') AS DECIMAL(18,8))
    WHEN 'USD' THEN CAST(JSON_VALUE(fx.config_json, '$."exchange.usd_to_egp"') AS DECIMAL(18,8)) END, 0)
    FROM tenant_settings fx WHERE fx.tenant_id = ${alias}.tenant_id COLLATE utf8mb4_unicode_ci AND fx.section = 'content')`;

/** SQL: the pounds of the payment under `alias`; NULL when it cannot be told. */
const paymentEgpSql = (alias = 'p') => `COALESCE(${alias}.amount_egp, CASE WHEN COALESCE(${alias}.currency, 'EGP') = 'EGP' THEN ${alias}.amount ELSE ROUND(${alias}.amount * ${rateSql(alias)}, 2) END)`;

/** SQL: the pounds of a row with no frozen pound value (a site order): a pound amount as it is, else at the tenant's rate; NULL with no rate. */
const amountEgpSql = (alias = 'o') => `CASE WHEN COALESCE(${alias}.currency, 'EGP') = 'EGP' THEN ${alias}.amount ELSE ROUND(${alias}.amount * ${rateSql(alias)}, 2) END`;

/** SQL condition: a payment with no pound value, to be shown as not converted. */
const unconvertedSql = (alias = 'p') => `(${paymentEgpSql(alias)} IS NULL)`;

/** The tenant's rates for amounts that are not payments (what a client owes): { EGP: 1, SAR?, USD? } — a currency with no rate set is not in it. */
async function tenantRates(tenantId, db) {
  const { getTenantSetting } = require('./tenantSettings');
  const content = await getTenantSetting('content', { tenantId, fallback: {}, ...(db ? { db } : {}) }).catch(() => ({}));
  const rates = { EGP: 1 };
  for (const [currency, key] of [['SAR', 'exchange.sar_to_egp'], ['USD', 'exchange.usd_to_egp']]) if (Number(content?.[key]) > 0) rates[currency] = Number(content[key]);
  return rates;
}

/** Pounds, or null when the currency has no rate. */
function egpOf(amount, currency, rates) {
  const rate = rates[String(currency || 'EGP').toUpperCase()];
  return rate > 0 ? (Number(amount) || 0) * rate : null;
}

module.exports = { amountEgpSql, egpOf, paymentEgpSql, tenantRates, unconvertedSql };
