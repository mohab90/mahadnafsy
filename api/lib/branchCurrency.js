'use strict';

// 1 Dec 2026, the owner: «الدقي مينفعش يكون عنده عملة غير الجنيه». A payment, a price, a booking or a plan of the Dokki branch in another currency is refused as it is entered.
// What is already recorded is not touched (tools/dokki-foreign-currency-count.cjs lists it), and money a card already paid is never refused.
const { normalizeBranch } = require('./branches');

const isPoundsOnly = branch => normalizeBranch(branch, null) === 'DAQQI';

function assertBranchCurrency(branch, currency) {
  if (!isPoundsOnly(branch) || String(currency || 'EGP').toUpperCase() === 'EGP') return;
  throw Object.assign(new Error('فرع الدقي بالجنيه المصري بس — غيّر العملة لجنيه وسجّل تاني.'), { status: 400, statusCode: 400, code: 'DOKKI_POUNDS_ONLY' });
}

module.exports = { assertBranchCurrency, isPoundsOnly };
