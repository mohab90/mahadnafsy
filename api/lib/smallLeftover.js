'use strict';

// A small leftover is not a balance (13 Dec 2026, the owner, decision 6): «مينفعش أصلا يكون له رصيد بيكون باقي حاجات بسيطه من فرق تحويلات يعني اي فرق اقل من
// ٢٠٠ جنيه مينحسبش رصيد». Money a client paid above an item's price that is under 200 EGP — or what that is worth in the item's currency at the institute's
// rates (lib/paymentEgp.js tenantRates) — is a transfer's difference: the client's page and the desk never show it as their credit (lib/clientItems.js).
// A course the client already holds is bought again with «إعادة» at 50% off (lib/courseRetake.js).

const { egpOf } = require('./paymentEgp');

const SMALL_LEFTOVER_EGP = 200;

/** Is this much above a price only a leftover? A currency with no rate cannot be judged, so it is not called small. */
function isSmallLeftover(amount, currency = 'EGP', rates = { EGP: 1 }) {
  if (!(Number(amount) > 0)) return true;
  const egp = egpOf(amount, currency, { EGP: 1, ...(rates || {}) });
  return egp != null && egp < SMALL_LEFTOVER_EGP;
}

module.exports = { SMALL_LEFTOVER_EGP, isSmallLeftover };
